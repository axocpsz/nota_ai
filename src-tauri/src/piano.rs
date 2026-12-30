use tauri::{AppHandle, ipc::Response};

use crate::storage::with_storage;

#[tauri::command]
pub async fn piano_available(app: AppHandle) -> Result<bool, String> {
    with_storage(app, |storage| storage.piano_available()).await
}

#[tauri::command]
pub async fn read_piano(app: AppHandle) -> Result<Response, String> {
    with_storage(app, |storage| storage.read_piano())
        .await
        .map(Response::new)
}
