//! Bounded, transactional saves. Keep the existing file intact until a complete
//! transfer arrives, including the final disk flush and a second scope check.

use std::collections::HashMap;
use std::fs;
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

use tempfile::{Builder, NamedTempFile};
use uuid::Uuid;

use super::{assert_absolute, directory_exists, file_exists, invalid};

pub const MAX_CHUNK: usize = 4 * 1024 * 1024;
const MAX_PENDING: usize = 4;
const MAX_IDLE: Duration = Duration::from_secs(300);
const FORMATS: &[&str] = &[
    "nota", "mid", "midi", "musicxml", "xml", "mxl", "txt", "json", "wav", "flac", "pdf",
];

#[derive(PartialEq)]
struct PreviousFile(u64, Option<SystemTime>);

fn previous_file(path: &Path) -> io::Result<Option<PreviousFile>> {
    if !file_exists(path)? {
        return Ok(None);
    }
    let metadata = fs::symlink_metadata(path)?;
    Ok(Some(PreviousFile(metadata.len(), metadata.modified().ok())))
}

fn check_destination(path: &Path, allowed: impl Fn(&Path) -> bool) -> io::Result<()> {
    assert_absolute(path)?;
    if !allowed(path) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "Сначала выберите файл через диалог сохранения",
        ));
    }
    let valid_name = path
        .file_name()
        .and_then(|s| s.to_str())
        .is_some_and(|s| !s.contains([':', '*', '?', '<', '>', '|', '"']));
    let supported = path
        .extension()
        .and_then(|s| s.to_str())
        .is_some_and(|ext| {
            FORMATS
                .iter()
                .any(|allowed| ext.eq_ignore_ascii_case(allowed))
        });
    if !valid_name || !supported {
        return Err(invalid("Неподдерживаемое имя или расширение файла"));
    }
    if !directory_exists(path.parent().expect("file name checked"))? {
        return Err(invalid("Папка для сохранения недоступна"));
    }
    Ok(())
}

struct Pending {
    destination: PathBuf,
    previous: Option<PreviousFile>,
    temp: NamedTempFile,
    remaining: u64,
    modified: Instant,
}

impl Pending {
    fn append(&mut self, data: &[u8]) -> io::Result<()> {
        if data.is_empty() || data.len() > MAX_CHUNK || data.len() as u64 > self.remaining {
            return Err(invalid("Неверный размер переданного блока"));
        }
        self.temp.write_all(data)?;
        self.remaining -= data.len() as u64;
        self.modified = Instant::now();
        Ok(())
    }

    fn finish(mut self, allowed: impl Fn(&Path) -> bool) -> io::Result<()> {
        if self.remaining != 0 {
            return Err(invalid("Файл передан не полностью"));
        }
        self.temp.as_file().sync_all()?;
        if self
            .destination
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("nota"))
        {
            self.temp.as_file_mut().rewind()?;
            let mut prefix = [0; 9];
            self.temp.as_file_mut().read_exact(&mut prefix)?;
            let length = u32::from_le_bytes(prefix[5..].try_into().expect("four length bytes"));
            if &prefix[..5] != b"NOTA1"
                || !(2..=128 * 1024 * 1024).contains(&length)
                || 9 + u64::from(length) > self.temp.as_file().metadata()?.len()
            {
                return Err(invalid("Некорректный заголовок проекта Nota"));
            }
        }
        check_destination(&self.destination, allowed)?;
        if previous_file(&self.destination)? != self.previous {
            return Err(invalid(
                "Файл изменился в другой программе. Сохраните копию",
            ));
        }
        if self.previous.is_some() {
            self.temp.persist(&self.destination)?;
        } else {
            self.temp.persist_noclobber(&self.destination)?;
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct Saves {
    pending: HashMap<String, Pending>,
}

impl Saves {
    pub fn begin(
        &mut self,
        path: PathBuf,
        size: u64,
        allowed: impl Fn(&Path) -> bool,
    ) -> io::Result<String> {
        check_destination(&path, allowed)?;
        self.pending
            .retain(|_, save| save.modified.elapsed() < MAX_IDLE);
        if self.pending.len() >= MAX_PENDING || self.pending.values().any(|p| p.destination == path)
        {
            return Err(invalid("Дождитесь окончания текущего сохранения"));
        }
        let parent = path.parent().expect("file name checked");
        if size == 0 {
            return Err(invalid("Нельзя записать пустой файл"));
        }
        if fs4::available_space(parent)? < size {
            return Err(invalid("Недостаточно места для сохранения"));
        }
        let previous = previous_file(&path)?;
        let temp = Builder::new()
            .prefix(".nota-save-")
            .suffix(".tmp")
            .tempfile_in(parent)?;
        let token = Uuid::new_v4().simple().to_string();
        self.pending.insert(
            token.clone(),
            Pending {
                destination: path,
                previous,
                temp,
                remaining: size,
                modified: Instant::now(),
            },
        );
        Ok(token)
    }

    pub fn append(&mut self, token: &str, data: &[u8]) -> io::Result<()> {
        let session = self.pending.get_mut(token).ok_or_else(unknown_transfer)?;
        if let Err(error) = session.append(data) {
            self.abort(token);
            return Err(error);
        }
        Ok(())
    }

    pub fn finish(&mut self, token: &str, allowed: impl Fn(&Path) -> bool) -> io::Result<()> {
        let session = self.pending.remove(token).ok_or_else(unknown_transfer)?;
        session.finish(allowed)
    }

    pub fn abort(&mut self, token: &str) {
        self.pending.remove(token);
    }
}

fn unknown_transfer() -> io::Error {
    invalid("Сохранение уже закрыто или прервано")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    const VALID: &[u8] = b"NOTA1\x02\0\0\0{}";

    #[test]
    fn splits_large_project_across_chunks_and_commits_atomically() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("Мой проект.nota");
        fs::write(&path, b"prior").unwrap();
        let mut saves = Saves::default();
        let size = (VALID.len() + MAX_CHUNK) as u64;
        let token = saves.begin(path.clone(), size, |p| p == path).unwrap();
        assert!(saves.begin(path.clone(), size, |_| true).is_err());
        saves.append(&token, &VALID[..3]).unwrap();
        saves.append(&token, &VALID[3..]).unwrap();
        saves.append(&token, &vec![0; MAX_CHUNK]).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"prior");
        saves.finish(&token, |p| p == path).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().len(), size);
        assert!(fs::read(path).unwrap().starts_with(VALID));
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn refuses_out_of_scope_and_unsupported_paths() {
        let dir = tempdir().unwrap();
        let mut saves = Saves::default();
        for name in [
            "unsafe.exe",
            "data.foo:x.txt",
            "no-extension",
            "../audio.wav",
        ] {
            assert!(saves.begin(dir.path().join(name), 1, |_| true).is_err());
        }
        let path = dir.path().join("track.mid");
        assert!(saves.begin(path.clone(), 1, |_| false).is_err());
        let token = saves.begin(path.clone(), 1, |_| true).unwrap();
        saves.append(&token, b"0").unwrap();
        assert!(saves.finish(&token, |_| false).is_err());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn abort_and_transfer_errors_leave_the_original_untouched() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("track.nota");
        fs::write(&path, b"prior").unwrap();
        let mut saves = Saves::default();
        {
            let token = saves.begin(path.clone(), 9, |_| true).unwrap();
            saves.append(&token, b"abc").unwrap();
            saves.abort(&token);
            assert!(saves.append(&token, b"abc").is_err());
        }
        let incomplete = saves.begin(path.clone(), 9, |_| true).unwrap();
        saves.append(&incomplete, b"a").unwrap();
        assert!(saves.finish(&incomplete, |_| true).is_err());
        let corrupt = saves.begin(path.clone(), 9, |_| true).unwrap();
        saves.append(&corrupt, b"corrupted").unwrap();
        assert!(saves.finish(&corrupt, |_| true).is_err());
        let overflow = saves.begin(path.clone(), 1, |_| true).unwrap();
        assert!(saves.append(&overflow, b"xx").is_err());
        assert_eq!(fs::read(path).unwrap(), b"prior");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn detects_unexpected_external_replacement_and_supports_new_exports() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("табулатура.TXT");
        let mut saves = Saves::default();
        let first = saves.begin(path.clone(), 3, |_| true).unwrap();
        saves.append(&first, b"tab").unwrap();
        saves.finish(&first, |_| true).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"tab");
        let second = saves.begin(path.clone(), 3, |_| true).unwrap();
        saves.append(&second, b"new").unwrap();
        fs::write(&path, b"external").unwrap();
        assert!(saves.finish(&second, |_| true).is_err());
        assert_eq!(fs::read(path).unwrap(), b"external");
    }
}
