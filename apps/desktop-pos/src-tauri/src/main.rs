// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

/// Bills and KOTs are printed by the ALIYAM Print Helper, the same program the website uses.
/// It installs itself for this Windows user and exits at once if it is already running.
fn start_print_helper(app: &tauri::App) {
    if let Ok(dir) = app.path().resource_dir() {
        let _ = std::process::Command::new(dir.join("AliyamPrintHelper.exe"))
            .arg("--quiet")
            .spawn();
    }
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            start_print_helper(app);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ALIYAM POS");
}
