//! This app's own preferences, in `preferences.json` in its data folder: the
//! choices that must hold while no Ratspeak Core is running.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const PREFERENCES: &str = "preferences.json";

pub fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(PREFERENCES))
}

pub fn read_at(path: &Path) -> Value {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

/// Sets one key and keeps the others.
pub fn set_at(path: &Path, key: &str, value: Value) -> std::io::Result<()> {
    let mut preferences = read_at(path);
    preferences[key] = value;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, preferences.to_string())
}

pub fn get(app: &AppHandle, key: &str) -> Value {
    path(app)
        .map(|path| read_at(&path)[key].clone())
        .unwrap_or(Value::Null)
}

pub fn set(app: &AppHandle, key: &str, value: Value) -> Result<(), String> {
    let path = path(app).ok_or("No folder for this app's preferences")?;
    set_at(&path, key, value).map_err(|error| error.to_string())
}

#[cfg(test)]
pub(crate) fn file_name() -> &'static str {
    PREFERENCES
}
