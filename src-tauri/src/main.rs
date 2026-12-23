// Windows-Hülle für CoachD: zeigt den Web-Code aus ../web in einem eigenen Fenster.
// Dazu: .drill-/.plan-Dateien per Doppelklick öffnen. Läuft CoachD schon, übernimmt
// das offene Fenster die Datei (nur eine CoachD-Instanz).

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod auto_backup;

use std::sync::Mutex;
use tauri::{Emitter, Manager, State};

/// Per Doppelklick geöffnete Dateien, die die App noch nicht abgeholt hat.
struct OpenFiles(Mutex<Vec<String>>);

fn is_exchange_file(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".drill") || lower.ends_with(".plan")
}

/// Aus den Startargumenten (erstes = Programm) die Austausch-Dateien heraussuchen.
fn exchange_files<I: IntoIterator<Item = String>>(args: I) -> Vec<String> {
    args.into_iter().skip(1).filter(|a| is_exchange_file(a)).collect()
}

#[tauri::command]
fn take_open_files(state: State<'_, OpenFiles>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

#[tauri::command]
fn read_open_file(path: String) -> Result<Vec<u8>, String> {
    if !is_exchange_file(&path) {
        return Err("Nur .drill- und .plan-Dateien".into());
    }
    std::fs::read(&path).map_err(|e| e.to_string())
}

/// Merkmal dieses PCs für die Lizenz (Windows: MachineGuid aus der Registry).
/// Die App macht daraus per SHA-256 die Rechner-ID; der Wert selbst wird nicht gespeichert.
#[tauri::command]
fn machine_id() -> Result<String, String> {
    machine_uid::get().map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let files = exchange_files(args);
            if !files.is_empty() {
                app.state::<OpenFiles>().0.lock().unwrap().extend(files);
                let _ = app.emit("open-files", ());
            }
        }))
        .manage(OpenFiles(Mutex::new(exchange_files(std::env::args()))))
        .invoke_handler(tauri::generate_handler![
            take_open_files,
            read_open_file,
            machine_id,
            auto_backup::auto_backup_folder,
            auto_backup::auto_backup_list,
            auto_backup::auto_backup_read,
            auto_backup::auto_backup_write
        ])
        .run(tauri::generate_context!())
        .expect("CoachD konnte nicht gestartet werden");
}
