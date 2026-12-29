//! Optional, user-installed local separation worker. Only fixed operations on a
//! fixed sibling executable are allowed. No CLI, URLs or file paths cross from JS.
mod protocol;
mod workspace;

use std::fs::File;
use std::io::{self, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;

use super::{Kind, Storage, directory_exists, file_exists, invalid};
use workspace::Workspace;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Action {
    List,
    Download,
    Verify,
    Delete,
    Separate,
}

impl Action {
    fn argument(self) -> &'static str {
        match self {
            Self::List => "list",
            Self::Download => "download",
            Self::Verify => "verify",
            Self::Delete => "delete",
            Self::Separate => "separate",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize)]
enum Model {
    #[serde(rename = "htdemucs")]
    Four,
    #[serde(rename = "htdemucs_6s")]
    Six,
}

impl Model {
    fn argument(self) -> &'static str {
        match self {
            Self::Four => "htdemucs",
            Self::Six => "htdemucs_6s",
        }
    }

    fn sources(self) -> &'static [&'static str] {
        match self {
            Self::Four => &["drums", "bass", "other", "vocals"],
            Self::Six => &["drums", "bass", "other", "vocals", "guitar", "piano"],
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    action: Action,
    model: Option<Model>,
    device: String,
    profile: String,
    ram_mb: u32,
    vram_mb: u32,
}

impl Request {
    fn command(&self, exe: &Path, models: &Path) -> io::Result<Command> {
        if self.action != Action::List && self.model.is_none() {
            return Err(invalid("Не выбрана модель разделения"));
        }
        if !matches!(self.device.as_str(), "auto" | "cpu" | "cuda")
            || !matches!(self.profile.as_str(), "economy" | "balanced" | "quality")
            || (self.action == Action::Separate && self.ram_mb < 2048)
        {
            return Err(invalid("Недопустимые параметры модуля разделения"));
        }
        let mut command = Command::new(exe);
        command
            .current_dir(exe.parent().expect("installed executable"))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .arg("--action")
            .arg(self.action.argument())
            .arg("--models-dir")
            .arg(models);
        if let Some(model) = self.model {
            command.arg("--model").arg(model.argument());
        }
        if self.action == Action::Separate {
            command
                .arg("--device")
                .arg(&self.device)
                .arg("--profile")
                .arg(&self.profile)
                .arg("--ram-mb")
                .arg(self.ram_mb.to_string())
                .arg("--vram-mb")
                .arg(self.vram_mb.to_string());
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        Ok(command)
    }
}

pub(super) struct ModelLock(File);

impl Drop for ModelLock {
    fn drop(&mut self) {
        // On Unix a concurrent fork can retain an open file description until
        // exec. Closing only our descriptor would leave the next try_lock busy.
        let _ = self.0.unlock();
    }
}

/// Keep model updates serialized across app instances without holding the
/// general preferences lock throughout a potentially long separation.
pub struct ModelLease {
    folder: PathBuf,
    _lock: ModelLock,
}

impl Storage {
    pub(super) fn lock_models(&self) -> io::Result<ModelLock> {
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.roots.config.join("models.lock"))?;
        lock.try_lock().map_err(|error| match error {
            std::fs::TryLockError::WouldBlock => {
                invalid("Папка моделей занята. Завершите текущую операцию")
            }
            std::fs::TryLockError::Error(e) => e,
        })?;
        Ok(ModelLock(lock))
    }

    pub fn engine_models(&self) -> io::Result<ModelLease> {
        let directory = self
            .directory(Kind::Models)
            .ok_or_else(|| invalid("Сначала выберите папку для моделей"))?;
        let lock = self.lock_models()?;
        directory.ensure()?;
        Ok(ModelLease {
            folder: directory.path,
            _lock: lock,
        })
    }
}

fn sibling(app_exe: &Path) -> io::Result<PathBuf> {
    let dir = app_exe
        .parent()
        .ok_or_else(|| invalid("Не найден каталог Nota"))?
        .join("nota-engine");
    let exe = dir.join("nota-engine.exe");
    if !directory_exists(&dir)? || !file_exists(&exe)? {
        return Err(invalid(
            "Установите папку nota-engine рядом с приложением Nota",
        ));
    }
    Ok(exe)
}

struct Running {
    child: Child,
    cancelled: bool,
}

impl Drop for Running {
    fn drop(&mut self) {
        if !matches!(self.child.try_wait(), Ok(Some(_))) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[derive(Default)]
struct State {
    running: Option<Running>,
    work: Option<Workspace>,
}

impl State {
    fn idle(&self) -> io::Result<()> {
        if self.running.is_some() {
            return Err(invalid("Модуль разделения уже выполняет операцию"));
        }
        Ok(())
    }

    fn work(&mut self) -> io::Result<&mut Workspace> {
        self.work
            .as_mut()
            .ok_or_else(|| invalid("Сначала подготовьте WAV для разделения"))
    }
}

#[derive(Default)]
pub struct Engine {
    state: Mutex<State>,
    idle: Condvar,
}

const EXIT_TIMEOUT: Duration = Duration::from_secs(8);

impl Engine {
    pub fn available() -> bool {
        std::env::current_exe()
            .and_then(|path| sibling(&path))
            .is_ok()
    }

    fn lock(&self) -> io::Result<MutexGuard<'_, State>> {
        self.state
            .lock()
            .map_err(|_| invalid("Модуль разделения недоступен"))
    }

    pub fn prepare(&self, storage: &Storage, size: u64) -> io::Result<()> {
        let mut state = self.lock()?;
        state.idle()?;
        let directory = storage.directory(Kind::Cache).expect("default cache");
        directory.ensure()?;
        state.work = Some(Workspace::create(&directory.path, size)?);
        Ok(())
    }

    pub fn append(&self, data: &[u8]) -> io::Result<()> {
        let mut state = self.lock()?;
        state.idle()?;
        if let Err(error) = state.work()?.append(data) {
            state.work = None;
            return Err(error);
        }
        Ok(())
    }

    pub fn read(&self, name: &str, offset: u64) -> io::Result<Vec<u8>> {
        let mut state = self.lock()?;
        state.idle()?;
        state.work()?.read(name, offset)
    }

    pub fn run(
        &self,
        request: Request,
        models: ModelLease,
        progress: impl Fn(Value) -> io::Result<()>,
    ) -> io::Result<Value> {
        self.run_at(&std::env::current_exe()?, request, models, progress)
    }

    fn run_at(
        &self,
        app_exe: &Path,
        request: Request,
        models: ModelLease,
        progress: impl Fn(Value) -> io::Result<()>,
    ) -> io::Result<Value> {
        let mut command = request.command(&sibling(app_exe)?, &models.folder)?;
        let stdout = {
            let mut state = self.lock()?;
            state.idle()?;
            if request.action == Action::Separate {
                let (input, output) = state.work()?.prepare_paths()?;
                command
                    .arg("--input")
                    .arg(input)
                    .arg("--output")
                    .arg(output);
            }
            let mut child = command.spawn()?;
            let stdout = child.stdout.take().expect("piped stdout");
            state.running = Some(Running {
                child,
                cancelled: false,
            });
            stdout
        };
        // No state lock while waiting for JSON Lines. A second blocking task
        // can kill the child even when model loading has not reported progress.
        let message = protocol::receive(BufReader::new(stdout), progress);
        let mut state = self.lock()?;
        let start = Instant::now();
        let exit = loop {
            let running = state.running.as_mut().expect("running worker");
            if message.is_err() || start.elapsed() >= EXIT_TIMEOUT {
                let _ = running.child.kill();
            }
            match running.child.try_wait() {
                Ok(Some(status)) => break Ok(status),
                Err(e) => break Err(e),
                Ok(None) => {}
            }
            state = self
                .idle
                .wait_timeout(state, Duration::from_millis(20))
                .map_err(|_| invalid("Ошибка ожидания модуля"))?
                .0;
        };
        let cancelled = state.running.take().expect("running worker").cancelled;
        // A caller returning from clear() may immediately start another worker.
        drop(models);
        self.idle.notify_all();
        if cancelled {
            state.work = None;
            return Err(invalid("Операция отменена"));
        }
        let complete = (|| {
            let mut result = message?;
            if !exit?.success() {
                return Err(invalid("Модуль разделения завершился с ошибкой"));
            }
            if request.action == Action::Separate {
                state
                    .work()?
                    .accept(request.model.expect("validated model"), &mut result)?;
            } else if !result["models"].is_array() {
                return Err(invalid("Модуль не передал каталог моделей"));
            }
            Ok(result)
        })();
        if complete.is_err() && request.action == Action::Separate {
            state.work = None;
        }
        complete
    }

    pub fn cancel(&self) -> io::Result<()> {
        let mut state = self.lock()?;
        if let Some(process) = &mut state.running {
            process.cancelled = true;
            if process.child.try_wait()?.is_none() {
                process.child.kill()?;
            }
            self.idle.notify_all();
        } else {
            state.work = None;
        }
        Ok(())
    }

    pub fn clear(&self) -> io::Result<()> {
        self.cancel()?;
        let guard = self.lock()?;
        let (mut state, _) = self
            .idle
            .wait_timeout_while(guard, EXIT_TIMEOUT, |state| state.running.is_some())
            .map_err(|_| invalid("Ошибка ожидания остановки модуля"))?;
        state.idle()?;
        state.work = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests;
