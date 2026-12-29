use std::io;
use std::path::PathBuf;
use std::sync::Mutex;

use nota_storage::saves::{MAX_CHUNK, Saves};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

use crate::storage::disk_error;

async fn transfer<T: Send + 'static>(
    app: AppHandle,
    action: impl FnOnce(&mut Saves) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Mutex<Saves>>();
        let mut saves = state
            .lock()
            .map_err(|_| io::Error::other("Запись недоступна"))?;
        action(&mut saves)
    })
    .await
    .map_err(|_| "Операция сохранения прервана".to_owned())?
    .map_err(disk_error)
}

#[tauri::command]
pub async fn read_project_chunk(
    app: AppHandle,
    path: PathBuf,
    offset: u64,
    size: u64,
    modified: Option<u64>,
) -> Result<Response, String> {
    let scope = app.fs_scope();
    tauri::async_runtime::spawn_blocking(move || {
        nota_storage::saves::read_project_chunk(&path, offset, size, modified, |p| {
            scope.is_allowed(p)
        })
    })
    .await
    .map_err(|_| "Чтение проекта прервано".to_owned())?
    .map(Response::new)
    .map_err(disk_error)
}

#[tauri::command]
pub async fn begin_project_save(
    app: AppHandle,
    path: PathBuf,
    size: u64,
) -> Result<String, String> {
    let scope = app.fs_scope();
    transfer(app, move |saves| {
        saves.begin(path, size, |p| scope.is_allowed(p))
    })
    .await
}

#[tauri::command]
pub async fn write_project_chunk(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let token = request
        .headers()
        .get("token")
        .and_then(|v| v.to_str().ok())
        .filter(|s| s.len() == 32)
        .ok_or("Не указан номер операции сохранения")?
        .to_owned();
    let bytes = binary_chunk(&request)?;
    transfer(app, move |saves| saves.append(&token, &bytes)).await
}

#[tauri::command]
pub async fn finish_project_save(app: AppHandle, token: String) -> Result<(), String> {
    let scope = app.fs_scope();
    transfer(app, move |saves| {
        saves.finish(&token, |p| scope.is_allowed(p))
    })
    .await
}

#[tauri::command]
pub async fn abort_project_save(app: AppHandle, token: String) -> Result<(), String> {
    transfer(app, move |saves| {
        saves.abort(&token);
        Ok(())
    })
    .await
}

pub(crate) fn binary_chunk(request: &Request<'_>) -> Result<Vec<u8>, String> {
    // Tauri normally delivers a binary body. Keep compatibility with JSON fallback.
    let bytes = match request.body() {
        InvokeBody::Raw(data) if data.len() <= MAX_CHUNK => data.clone(),
        InvokeBody::Json(data) => data
            .as_array()
            .filter(|bytes| bytes.len() <= MAX_CHUNK)
            .ok_or("Некорректный блок записи")?
            .iter()
            .map(|v| {
                v.as_u64()
                    .and_then(|n| u8::try_from(n).ok())
                    .ok_or("Недопустимый байт")
            })
            .collect::<Result<Vec<_>, _>>()?,
        _ => return Err("Не удалось получить блок записи".to_owned()),
    };
    Ok(bytes)
}
