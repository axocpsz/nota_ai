use std::collections::BTreeMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde_json::Value;
use tempfile::{Builder, TempDir};

use super::{Model, directory_exists, file_exists, invalid};
use crate::saves::MAX_CHUNK;

pub(super) struct Workspace {
    input: Option<File>,
    remaining: u64,
    stems: BTreeMap<String, File>,
    // Drop handles before removing the directory, particularly on Windows.
    dir: TempDir,
}

impl Workspace {
    pub(super) fn create(cache: &Path, size: u64) -> io::Result<Self> {
        if !(46..=u64::from(u32::MAX) + 8).contains(&size) {
            return Err(invalid("Некорректный размер WAV для разделения"));
        }
        if fs4::available_space(cache)? < size {
            return Err(invalid("Недостаточно места в папке кэша для входного WAV"));
        }
        let dir = Builder::new().prefix("nota-engine-").tempdir_in(cache)?;
        let file = File::options()
            .read(true)
            .write(true)
            .create_new(true)
            .open(dir.path().join("input.wav"))?;
        Ok(Self {
            input: Some(file),
            remaining: size,
            stems: BTreeMap::new(),
            dir,
        })
    }

    pub(super) fn append(&mut self, data: &[u8]) -> io::Result<()> {
        if data.is_empty() || data.len() > MAX_CHUNK || data.len() as u64 > self.remaining {
            return Err(invalid("Недопустимый размер блока WAV"));
        }
        self.input
            .as_mut()
            .ok_or_else(|| invalid("Запись WAV уже закрыта"))?
            .write_all(data)?;
        self.remaining -= data.len() as u64;
        Ok(())
    }

    pub(super) fn prepare_paths(&mut self) -> io::Result<(PathBuf, PathBuf)> {
        if self.remaining != 0 {
            return Err(invalid("Входной WAV передан не полностью"));
        }
        let mut input = self
            .input
            .take()
            .ok_or_else(|| invalid("Подготовьте новый WAV"))?;
        input.flush()?;
        check_wav(&mut input, false)?;
        Ok((
            self.dir.path().join("input.wav"),
            self.dir.path().join("stems"),
        ))
    }

    pub(super) fn accept(&mut self, model: Model, result: &mut Value) -> io::Result<()> {
        let dir = self.dir.path().join("stems");
        if !directory_exists(self.dir.path())? || !directory_exists(&dir)? {
            return Err(invalid("Не найдена папка результата разделения"));
        }
        let entries = result
            .get_mut("stems")
            .and_then(Value::as_array_mut)
            .ok_or_else(|| invalid("Модуль не передал список дорожек"))?;
        let sources = model.sources();
        if entries.len() != sources.len() {
            return Err(invalid("Модуль вернул неполный набор дорожек"));
        }
        let mut files = BTreeMap::new();
        for entry in entries {
            let name = entry
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| sources.contains(s) && !files.contains_key(*s))
                .ok_or_else(|| invalid("Неизвестная или повторная дорожка"))?;
            // Never use a path from stdout or the webview to read data.
            let expected = dir.join(format!("{name}.wav"));
            if !file_exists(&expected)? {
                return Err(invalid("Модуль не записал одну из дорожек"));
            }
            let mut file = File::open(&expected)?;
            check_wav(&mut file, true)?;
            files.insert(name.to_owned(), file);
            entry["path"] = Value::String(expected.to_string_lossy().into_owned());
        }
        self.stems = files;
        Ok(())
    }

    pub(super) fn read(&mut self, name: &str, offset: u64) -> io::Result<Vec<u8>> {
        let file = self
            .stems
            .get_mut(name)
            .ok_or_else(|| invalid("Дорожка недоступна"))?;
        let length = file
            .metadata()?
            .len()
            .saturating_sub(offset)
            .min(MAX_CHUNK as u64);
        if length == 0 {
            return Ok(vec![]);
        }
        file.seek(SeekFrom::Start(offset))?;
        let mut data = vec![0; length as usize];
        file.read_exact(&mut data)?;
        Ok(data)
    }
}

fn check_wav(file: &mut File, output: bool) -> io::Result<()> {
    file.rewind()?;
    let mut header = [0_u8; 44];
    file.read_exact(&mut header)?;
    let size = file.metadata()?.len();
    let raw = |at| u32::from_le_bytes(header[at..at + 4].try_into().expect("RIFF field"));
    if &header[..4] != b"RIFF"
        || &header[8..12] != b"WAVE"
        || u64::from(raw(4)) + 8 != size
        || size <= 44
    {
        return Err(invalid("Ожидался полный файл WAV"));
    }
    // Output from Python's wave writer is canonical stereo PCM16 at 44.1 kHz.
    if output
        && (&header[12..16] != b"fmt "
            || raw(16) != 16
            || raw(20) != 0x0002_0001
            || raw(24) != 44_100
            || raw(32) != 0x0010_0004
            || &header[36..40] != b"data"
            || !raw(40).is_multiple_of(4)
            || u64::from(raw(40)) + 44 != size)
    {
        return Err(invalid("Некорректный формат WAV дорожки"));
    }
    Ok(())
}
