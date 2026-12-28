#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod saves;
mod storage;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(std::sync::Mutex::new(nota_storage::saves::Saves::default()))
        .invoke_handler(tauri::generate_handler![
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
