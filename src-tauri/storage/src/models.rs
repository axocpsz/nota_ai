use std::fs::File;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tempfile::NamedTempFile;

use super::{Directory, file_exists, invalid, piano, valid_digest};

pub(super) fn managed_file(path: &Path) -> bool {
    file_digest(path).is_some()
        || path
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_prefix("nota-model-"))
            .and_then(|s| s.strip_suffix(".part"))
            .is_some_and(valid_digest)
}

pub(super) fn file_digest(path: &Path) -> Option<&str> {
    let name = path.file_name()?.to_str()?;
    if name == piano::NAME {
        return Some(piano::SHA256);
    }
    let (digest, extension) = name.strip_prefix("nota-model-")?.rsplit_once('.')?;
    if matches!(extension, "onnx" | "bin" | "th" | "pt" | "safetensors") && valid_digest(digest) {
        Some(digest)
    } else {
        None
    }
}

fn verify(path: &Path, digest: &str) -> io::Result<()> {
    let mut file = File::open(path)?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    let actual = hex::encode(hash.finalize());
    if !digest.eq_ignore_ascii_case(&actual) {
        return Err(invalid(
            "Контрольная сумма модели не совпадает. Перенос отменён",
        ));
    }
    Ok(())
}

/// Idempotent across interrupted transfers. Never replace an unrelated file.
/// A changed drive letter, casing or alias can still refer to the same directory.
pub(super) fn copy_verified(from: &Directory, to: &Directory) -> io::Result<Vec<PathBuf>> {
    let mut copies = vec![];
    if !from.exists()? || same_file::is_same_file(&from.path, &to.path)? {
        return Ok(copies);
    }
    from.visit(|source, bytes| {
        let Some(digest) = file_digest(source) else {
            return Ok(());
        };
        let name = source.file_name().expect("directory entry");
        if name == piano::NAME && bytes != piano::SIZE {
            return Err(invalid(
                "Неверный размер модели фортепиано. Перенос отменён",
            ));
        }
        let destination = to.path.join(name);
        if file_exists(&destination)? {
            verify(source, digest)?;
            verify(&destination, digest)?;
        } else {
            if fs4::available_space(&to.path)? < bytes {
                return Err(invalid("На выбранном диске недостаточно места"));
            }
            let mut temp = NamedTempFile::new_in(&to.path)?;
            io::copy(&mut File::open(source)?, &mut temp)?;
            temp.as_file().sync_all()?;
            verify(temp.path(), digest)?;
            temp.persist_noclobber(destination)?;
        }
        copies.push(source.to_path_buf());
        Ok(())
    })?;
    Ok(copies)
}
