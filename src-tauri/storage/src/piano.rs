//! The WebView may request one known ONNX file. It cannot supply a path,
//! expected length or digest. The exact buffer verified here is sent over IPC.

use std::fs::File;
use std::io::{self, Read};

use sha2::{Digest, Sha256};

use super::{Kind, Storage, file_exists, invalid, is_link};

pub(super) const NAME: &str = "piano_transcription.onnx";
pub(super) const SIZE: u64 = 154_214_202;
pub(super) const SHA256: &str = "0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e";

impl Storage {
    fn open_piano(&self) -> io::Result<Option<File>> {
        let Some(directory) = self.directory(Kind::Models) else {
            return Ok(None);
        };
        if !directory.exists()? {
            return Ok(None);
        }
        let path = directory.path.join(NAME);
        if !file_exists(&path)? {
            return Ok(None);
        }
        let mut options = File::options();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            // Do not follow a reparse point substituted between checking the
            // path and opening it. Keep writers out while verifying this handle.
            const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
            const FILE_SHARE_READ: u32 = 1;
            options
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .share_mode(FILE_SHARE_READ);
        }
        let file = options.open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() || is_link(&metadata) {
            return Err(invalid("Модель фортепиано должна быть обычным файлом"));
        }
        Ok(Some(file))
    }

    /// This inexpensive installation check deliberately does not imply integrity.
    pub fn piano_available(&self) -> io::Result<bool> {
        match self.open_piano()? {
            Some(file) => Ok(file.metadata()?.len() == SIZE),
            None => Ok(false),
        }
    }

    pub fn read_piano(&self) -> io::Result<Vec<u8>> {
        let file = self.open_piano()?.ok_or_else(|| {
            invalid("Установите piano_transcription.onnx в выбранную папку моделей")
        })?;
        if file.metadata()?.len() != SIZE {
            return Err(invalid(
                "Неверный размер модели фортепиано. Установите её заново",
            ));
        }
        // Bound memory even if an external program grows the file during I/O.
        let mut bytes = Vec::new();
        bytes
            .try_reserve_exact(SIZE as usize + 1)
            .map_err(|_| invalid("Недостаточно памяти для модели фортепиано"))?;
        file.take(SIZE + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 != SIZE || hex::encode(Sha256::digest(&bytes)) != SHA256 {
            return Err(invalid(
                "Не совпадает SHA-256 модели фортепиано. Установите её заново",
            ));
        }
        Ok(bytes)
    }
}
