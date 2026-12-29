use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;

use tempfile::NamedTempFile;

use super::{Directory, Kind, Storage, file_exists, invalid, valid_digest};

const HEADER: &[u8] = b"NOTA-CACHE/1\n";
const MAX_JSON_BYTES: usize = 64 * 1024 * 1024;

fn filename(key: &str) -> io::Result<String> {
    if !valid_digest(key) {
        return Err(invalid("Некорректный ключ кэша"));
    }
    Ok(format!("nota-cache-{}.bin", key.to_ascii_lowercase()))
}

pub(super) fn is_entry(path: &Path) -> io::Result<bool> {
    let key = path
        .file_name()
        .and_then(|s| s.to_str())
        .and_then(|s| s.strip_prefix("nota-cache-"))
        .and_then(|s| s.strip_suffix(".bin"));
    if !key.is_some_and(valid_digest) {
        return Ok(false);
    }
    let mut tag = [0; HEADER.len()];
    let mut file = File::open(path)?;
    match file.read_exact(&mut tag) {
        Ok(()) => Ok(HEADER == tag),
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Ok(false),
        Err(e) => Err(e),
    }
}

fn valid_json(text: &str) -> bool {
    serde_json::from_str::<serde::de::IgnoredAny>(text).is_ok()
}

impl Storage {
    fn cache(&self) -> Directory {
        self.directory(Kind::Cache)
            .expect("default cache directory")
    }

    pub fn clear_cache(&self) -> io::Result<()> {
        self.cache().visit(|path, _| {
            if is_entry(path)? {
                fs::remove_file(path)?;
            }
            Ok(())
        })
    }

    pub fn read_cache(&self, key: &str) -> io::Result<Option<String>> {
        let dir = self.cache();
        let path = dir.path.join(filename(key)?);
        if !dir.exists()? || !file_exists(&path)? {
            return Ok(None);
        }
        let mut file = File::open(path)?;
        if file.metadata()?.len() > (MAX_JSON_BYTES + HEADER.len()) as u64 {
            return Ok(None);
        }
        let mut data = vec![];
        (&mut file)
            .take((MAX_JSON_BYTES + HEADER.len() + 1) as u64)
            .read_to_end(&mut data)?;
        if !data.starts_with(HEADER) || data.len() > MAX_JSON_BYTES + HEADER.len() {
            return Ok(None);
        }
        data.drain(..HEADER.len());
        Ok(String::from_utf8(data).ok().filter(|s| valid_json(s)))
    }

    pub fn write_cache(&self, key: &str, value: &str) -> io::Result<()> {
        let dir = self.cache();
        let path = dir.path.join(filename(key)?);
        if value.len() > MAX_JSON_BYTES || !valid_json(value) {
            return Err(invalid("Ожидался JSON размером не более 64 МиБ"));
        }
        dir.ensure()?;
        if file_exists(&path)? && !is_entry(&path)? {
            return Err(invalid("Конфликт имён файлов кэша"));
        }
        let mut temp = NamedTempFile::new_in(&dir.path)?;
        temp.write_all(HEADER)?;
        temp.write_all(value.as_bytes())?;
        temp.as_file().sync_all()?;
        temp.persist(path)?;
        Ok(())
    }
}
