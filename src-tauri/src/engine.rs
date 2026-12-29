use std::io;

use nota_storage::engine::{Engine, Request as EngineRequest};
use serde_json::Value;
use tauri::ipc::{Channel, InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

use crate::saves::binary_chunk;
use crate::storage::with_storage;

async fn worker<T: Send + 'static>(
    app: AppHandle,
    task: impl FnOnce(&Engine) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || task(&app.state::<Engine>()))
        .await
        .map_err(|_| "Операция модуля прервана".to_owned())?
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn engine_available() -> bool {
    Engine::available()
}

#[tauri::command]
pub async fn engine_prepare(app: AppHandle, size: u64) -> Result<(), String> {
    with_storage(app.clone(), move |storage| {
        app.state::<Engine>().prepare(storage, size)
    })
    .await
}

#[tauri::command]
pub async fn engine_append(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let data = binary_chunk(&request)?;
    worker(app, move |engine| engine.append(&data)).await
}

#[tauri::command]
pub async fn engine_run(
    app: AppHandle,
    request: Request<'_>,
    progress: Channel<Value>,
) -> Result<Value, String> {
    let InvokeBody::Json(body) = request.body() else {
        return Err("Не переданы настройки модуля".to_owned());
    };
    let options: EngineRequest = serde_json::from_value(body.clone())
        .map_err(|_| "Некорректные настройки модуля".to_owned())?;
    let lease = with_storage(app.clone(), |storage| storage.engine_models()).await?;
    worker(app, move |engine| {
        engine.run(options, lease, |event| {
            progress.send(event).map_err(io::Error::other)
        })
    })
    .await
}

#[tauri::command]
pub async fn engine_read(app: AppHandle, name: String, offset: u64) -> Result<Response, String> {
    worker(app, move |engine| engine.read(&name, offset))
        .await
        .map(Response::new)
}

#[tauri::command]
pub async fn engine_cancel(app: AppHandle) -> Result<(), String> {
    worker(app, Engine::cancel).await
}

#[tauri::command]
pub async fn engine_clear(app: AppHandle) -> Result<(), String> {
    worker(app, Engine::clear).await
}
