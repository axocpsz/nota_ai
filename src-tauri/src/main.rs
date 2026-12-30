#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

mod engine;
mod piano;
mod saves;
mod storage;

// Accept only the specific public reference pages shipped with the editor.
#[tauri::command]
fn open_model_reference(url: &str) -> Result<(), String> {
    let links: Vec<serde_json::Value> =
        serde_json::from_str(include_str!("../../src/components/modelReferences.json"))
            .map_err(|e| e.to_string())?;
    if !url.starts_with("https://") || !links.iter().any(|entry| entry["url"].as_str() == Some(url))
    {
        return Err("Неизвестный адрес".into());
    }
    #[cfg(target_os = "windows")]
    {
        let root = std::env::var_os("SystemRoot").ok_or("Не найдена папка Windows")?;
        std::process::Command::new(std::path::PathBuf::from(root).join("explorer.exe"))
            .arg(url)
            .spawn()
            .map(|_| ())
            .map_err(|e| e.to_string())
    }
    #[cfg(not(target_os = "windows"))]
    Err("Откройте ссылку в браузере".into())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(std::sync::Mutex::new(nota_storage::saves::Saves::default()))
        .manage(nota_storage::engine::Engine::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                let _ = window.state::<nota_storage::engine::Engine>().clear();
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_model_reference,
            piano::piano_available,
            piano::read_piano,
            engine::engine_available,
            engine::engine_prepare,
            engine::engine_append,
            engine::engine_run,
            engine::engine_read,
            engine::engine_cancel,
            engine::engine_clear,
            saves::read_project_chunk,
            saves::begin_project_save,
            saves::write_project_chunk,
            saves::finish_project_save,
            saves::abort_project_save,
            storage::storage_info,
            storage::choose_storage,
            storage::clear_cache,
            storage::read_cache,
            storage::write_cache,
        ])
        .run(tauri::generate_context!())
        .expect("Ошибка запуска Nota");
}
