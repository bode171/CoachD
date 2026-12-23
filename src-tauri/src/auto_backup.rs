//! Automatische Sicherung: Dateien in Dokumente\CoachD-Sicherungen (außerhalb der App-Daten,
//! damit sie eine Deinstallation überstehen). Inhalt und Zeitpunkt bestimmt web/js/auto-backup.js.

use std::{fs, path::PathBuf, time::SystemTime};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Manager,
};

const PREFIX: &str = "CoachD-Auto ";
const SUFFIX: &str = ".coachd";
/// So viele Tages-Dateien je Datenbank bleiben erhalten.
const KEEP: usize = 30;

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(documents.join("CoachD-Sicherungen"))
}

/// Nur „CoachD-Auto JJJJ-MM-TT kennung.coachd“ – nie ein Pfad.
fn is_valid_name(name: &str) -> bool {
    name.starts_with(PREFIX)
        && name.ends_with(SUFFIX)
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '-' | '.'))
}

/// Sicherungen mit Änderungszeit, neueste zuerst.
fn backups(app: &AppHandle) -> Result<Vec<(String, SystemTime)>, String> {
    let dir = folder(app)?;
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let mut files: Vec<(String, SystemTime)> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let modified = entry.metadata().ok()?.modified().ok()?;
            is_valid_name(&name).then_some((name, modified))
        })
        .collect();
    files.sort_by(|a, b| b.1.cmp(&a.1));
    Ok(files)
}

#[tauri::command]
pub fn auto_backup_folder(app: AppHandle) -> Result<String, String> {
    Ok(folder(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn auto_backup_list(app: AppHandle) -> Result<Vec<String>, String> {
    Ok(backups(&app)?.into_iter().map(|(name, _)| name).collect())
}

#[tauri::command]
pub fn auto_backup_read(app: AppHandle, name: String) -> Result<Response, String> {
    if !is_valid_name(&name) {
        return Err("Ungültiger Dateiname".into());
    }
    let bytes = fs::read(folder(&app)?.join(name)).map_err(|e| e.to_string())?;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn auto_backup_write(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.replace("%20", " "))
        .filter(|n| is_valid_name(n))
        .ok_or("Ungültiger Dateiname")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Keine Daten".into());
    };
    let dir = folder(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Erst daneben schreiben, dann umbenennen: ein Absturz hinterlässt nie eine halbe Sicherung
    let temp = dir.join(format!("{name}.tmp"));
    fs::write(&temp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&temp, dir.join(&name)).map_err(|e| e.to_string())?;

    // Aufräumen nur innerhalb derselben Datenbank (gleiche Kennung am Namensende)
    let key = name.rsplit(' ').next().unwrap_or_default().to_string();
    for (old, _) in backups(&app)?.into_iter().filter(|(n, _)| n.ends_with(&key)).skip(KEEP) {
        let _ = fs::remove_file(dir.join(old));
    }
    Ok(())
}
