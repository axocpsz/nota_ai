use std::io;

use nota_storage::{Kind, Roots, Storage, StorageInfo};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

pub(crate) fn disk_error(error: io::Error) -> String {
    use io::ErrorKind;
    match error.kind() {
        ErrorKind::PermissionDenied => "Доступ к папке запрещён".to_owned(),
        ErrorKind::NotFound => "Не удалось найти выбранный диск или папку".to_owned(),
        ErrorKind::StorageFull => "Недостаточно места на диске".to_owned(),
        _ => format!("Ошибка хранилища Nota. {error}"),
    }
}

pub(crate) async fn with_storage<T: Send + 'static>(
    app: AppHandle,
    task: impl FnOnce(&mut Storage) -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = app.path();
        let roots = Roots {
            config: path.app_config_dir().map_err(io::Error::other)?,
            local_data: path.app_local_data_dir().map_err(io::Error::other)?,
            cache: path.app_cache_dir().map_err(io::Error::other)?,
        };
        task(&mut Storage::open(roots)?)
    })
    .await
    .map_err(|_| "Операция хранилища прервана".to_owned())?
    .map_err(disk_error)
}

#[tauri::command]
pub async fn storage_info(app: AppHandle) -> Result<StorageInfo, String> {
    with_storage(app, |storage| storage.info()).await
}

#[tauri::command]
pub async fn choose_storage(
    app: AppHandle,
    window: WebviewWindow,
    kind: Kind,
) -> Result<StorageInfo, String> {
    // No disk lock while waiting for the user. No path supplied by the WebView.
    let folder = tauri::async_runtime::spawn_blocking(move || {
        window
            .dialog()
            .file()
            .set_parent(&window)
            .set_title(format!(
                "Выберите расположение папки Nota/{}",
                kind.folder()
            ))
            .blocking_pick_folder()
    })
    .await
    .map_err(|_| "Не удалось открыть окно выбора папки".to_owned())?;
    with_storage(app, move |storage| {
        if let Some(selected) = folder {
            storage.choose(kind, selected.into_path().map_err(io::Error::other)?)?;
        }
        storage.info()
    })
    .await
}

#[tauri::command]
pub async fn clear_cache(app: AppHandle) -> Result<StorageInfo, String> {
    with_storage(app, |storage| {
        storage.clear_cache()?;
        storage.info()
    })
    .await
}

#[tauri::command]
pub async fn read_cache(app: AppHandle, key: String) -> Result<Option<String>, String> {
    with_storage(app, move |storage| storage.read_cache(&key)).await
}

#[tauri::command]
pub async fn write_cache(app: AppHandle, key: String, value: String) -> Result<(), String> {
    with_storage(app, move |storage| storage.write_cache(&key, &value)).await
}
