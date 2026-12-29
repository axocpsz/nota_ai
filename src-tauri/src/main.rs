#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

mod engine;
mod saves;
mod storage;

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
