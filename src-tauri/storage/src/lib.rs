//! Storage preferences and isolated application data, independent of the GUI.
//! All file operations use paths derived from trusted platform directories or from
//! a native folder picker. IPC callers provide a category and a digest, never paths.

mod cache;
pub mod engine;
mod models;
mod piano;
pub mod saves;

use std::fs::{self, File, Metadata};
use std::io::{self, Error, ErrorKind, Read, Write};
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;

const CONFIG_NAME: &str = "storage-v1.json";
const MAX_CONFIG_BYTES: u64 = 256 * 1024;

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Projects,
    Models,
    Cache,
}

impl Kind {
    pub fn folder(self) -> &'static str {
        match self {
            Kind::Projects => "Projects",
            Kind::Models => "Models",
            Kind::Cache => "Cache",
        }
    }
}

#[derive(Clone, Debug)]
pub struct Roots {
    pub config: PathBuf,
    pub local_data: PathBuf,
    pub cache: PathBuf,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Preferences {
    projects: Option<PathBuf>,
    models: Option<PathBuf>,
    cache: Option<PathBuf>,
}

impl Preferences {
    fn directory(&self, roots: &Roots, kind: Kind) -> Option<Directory> {
        let custom = match kind {
            Kind::Projects => self.projects.as_ref(),
            Kind::Models => self.models.as_ref(),
            Kind::Cache => self.cache.as_ref(),
        };
        let parent = match (custom, kind) {
            (Some(selected), _) => selected.join("Nota"),
            (None, Kind::Projects) => roots.local_data.clone(),
            (None, Kind::Models) => return None,
            (None, Kind::Cache) => roots.cache.clone(),
        };
        Some(Directory {
            path: parent.join(kind.folder()),
            parent,
            selected: custom.cloned(),
        })
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationInfo {
    pub path: Option<PathBuf>,
    pub used_bytes: u64,
    pub free_bytes: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct StorageInfo {
    pub models: LocationInfo,
    pub projects: LocationInfo,
    pub cache: LocationInfo,
}

struct Directory {
    path: PathBuf,
    parent: PathBuf,
    selected: Option<PathBuf>,
}

fn invalid(message: &'static str) -> Error {
    Error::new(ErrorKind::InvalidData, message)
}

fn valid_digest(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_link(meta: &Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Directory junctions and other reparse points can redirect file access.
        const REPARSE_POINT: u32 = 0x400;
        meta.file_attributes() & REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    meta.is_symlink()
}

fn directory_exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !is_link(&meta) => Ok(true),
        Ok(_) => Err(invalid("Ожидался каталог без переадресации")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn file_exists(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && !is_link(&meta) => Ok(true),
        Ok(_) => Err(invalid("Ожидался обычный файл без переадресации")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e),
    }
}

fn assert_absolute(path: &Path) -> io::Result<()> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(invalid("Выберите абсолютный путь к папке"));
    }
    Ok(())
}

impl Directory {
    fn exists(&self) -> io::Result<bool> {
        if let Some(selected) = &self.selected {
            assert_absolute(selected)?;
            if !directory_exists(selected)? {
                return Ok(false);
            }
        }
        Ok(directory_exists(&self.parent)? && directory_exists(&self.path)?)
    }

    fn ensure(&self) -> io::Result<()> {
        if let Some(selected) = &self.selected {
            assert_absolute(selected)?;
            if !directory_exists(selected)? {
                return Err(invalid("Выбранный диск или каталог недоступен"));
            }
            if !directory_exists(&self.parent)? {
                fs::create_dir(&self.parent)?;
            }
        } else {
            fs::create_dir_all(&self.parent)?;
        }
        if !directory_exists(&self.parent)? {
            return Err(invalid("Папка приложения недоступна"));
        }
        if !directory_exists(&self.path)? {
            fs::create_dir(&self.path)?;
        }
        Ok(())
    }

    /// Only immediate, regular files. Never recursively traverse the user's disk.
    fn visit(&self, mut visit: impl FnMut(&Path, u64) -> io::Result<()>) -> io::Result<()> {
        if self.exists()? {
            for entry in fs::read_dir(&self.path)? {
                let entry = entry?;
                let meta = entry.metadata()?;
                if meta.is_file() && !is_link(&meta) {
                    visit(&entry.path(), meta.len())?;
                }
            }
        }
        Ok(())
    }

    fn info(&self, kind: Kind) -> io::Result<LocationInfo> {
        let mut used_bytes = 0_u64;
        self.visit(|path, len| {
            let owned = match kind {
                Kind::Projects => path
                    .extension()
                    .is_some_and(|s| s.eq_ignore_ascii_case("nota")),
                Kind::Models => models::managed_file(path),
                Kind::Cache => cache::is_entry(path)?,
            };
            if owned {
                used_bytes = used_bytes.saturating_add(len);
            }
            Ok(())
        })?;
        let root = self.selected.as_ref().unwrap_or(&self.parent);
        Ok(LocationInfo {
            path: Some(self.path.clone()),
            used_bytes,
            free_bytes: fs4::available_space(root).ok(),
        })
    }
}

/// Keep the advisory lock alive across a whole operation, including a model move.
/// The caller uses a blocking thread and drops the handle before returning to JS.
pub struct Storage {
    roots: Roots,
    settings: Preferences,
    _lock: File,
}

impl Storage {
    pub fn open(roots: Roots) -> io::Result<Self> {
        fs::create_dir_all(&roots.config)?;
        let lock = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(roots.config.join("storage.lock"))?;
        lock.lock()?;
        let path = roots.config.join(CONFIG_NAME);
        let settings = if file_exists(&path)? {
            let mut bytes = vec![];
            File::open(path)?
                .take(MAX_CONFIG_BYTES + 1)
                .read_to_end(&mut bytes)?;
            if bytes.len() as u64 > MAX_CONFIG_BYTES {
                return Err(invalid("Превышен допустимый размер настроек"));
            }
            serde_json::from_slice(&bytes)
                .map_err(|_| invalid("Не удалось прочитать настройки диска"))?
        } else {
            Preferences::default()
        };
        Ok(Self {
            roots,
            settings,
            _lock: lock,
        })
    }

    fn directory(&self, kind: Kind) -> Option<Directory> {
        self.settings.directory(&self.roots, kind)
    }

    pub fn info(&self) -> io::Result<StorageInfo> {
        let location = |kind| match self.directory(kind) {
            Some(dir) => {
                if dir.selected.is_none() {
                    dir.ensure()?;
                }
                dir.info(kind)
            }
            None => Ok(LocationInfo {
                path: None,
                used_bytes: 0,
                free_bytes: None,
            }),
        };
        Ok(StorageInfo {
            projects: location(Kind::Projects)?,
            models: location(Kind::Models)?,
            cache: location(Kind::Cache)?,
        })
    }

    pub fn choose(&mut self, kind: Kind, selected: PathBuf) -> io::Result<()> {
        // An external worker can read, download or delete model files. Do not
        // change its directory until the process has terminated.
        let _model_guard = if matches!(kind, Kind::Models) {
            Some(self.lock_models()?)
        } else {
            None
        };
        let mut next = self.settings.clone();
        let destination = match kind {
            Kind::Projects => &mut next.projects,
            Kind::Cache => &mut next.cache,
            Kind::Models => &mut next.models,
        };
        *destination = Some(selected);
        let new_dir = next
            .directory(&self.roots, kind)
            .expect("selected directory");
        new_dir.ensure()?;
        let mut moved = vec![];
        if matches!(kind, Kind::Models)
            && let Some(previous) = self.directory(kind)
        {
            moved = models::copy_verified(&previous, &new_dir)?;
        }

        let bytes = serde_json::to_vec(&next)?;
        if bytes.len() as u64 > MAX_CONFIG_BYTES {
            return Err(invalid("Слишком длинный путь"));
        }
        let mut temp = NamedTempFile::new_in(&self.roots.config)?;
        temp.write_all(&bytes)?;
        temp.as_file().sync_all()?;
        temp.persist(self.roots.config.join(CONFIG_NAME))?;
        self.settings = next;
        // Never delete originals until every copy and the new preferences are durable.
        for path in moved {
            fs::remove_file(path).map_err(|_| {
                invalid("Папка изменена. Не удалось удалить одну из старых копий модели")
            })?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
