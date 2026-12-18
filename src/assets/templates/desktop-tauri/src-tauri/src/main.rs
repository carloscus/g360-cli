#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

fn main() {
  tauri::Builder::default()
    .setup(|app| {
      let window = app.get_window("main").expect("no se encontro la ventana principal");
      Ok(())
    })
    .run(tauri::generate_context!());
}
