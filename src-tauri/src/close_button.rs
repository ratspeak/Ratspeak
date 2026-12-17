//! What the main window's close button does on Windows: ask, keep running in
//! the tray, or quit. Kept in this app's own preferences so it works with no
//! Ratspeak Core running; the tray's Quit always quits.

use std::path::Path;

use ratspeak_shell::ShellError;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::preferences;

const KEY: &str = "close_button_action";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CloseButtonAction {
    Ask,
    Tray,
    Quit,
}

impl CloseButtonAction {
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "ask" => Some(Self::Ask),
            "tray" => Some(Self::Tray),
            "quit" => Some(Self::Quit),
            _ => None,
        }
    }

    pub fn as_setting(self) -> &'static str {
        match self {
            Self::Ask => "ask",
            Self::Tray => "tray",
            Self::Quit => "quit",
        }
    }
}

fn stored_at(path: Option<&Path>) -> CloseButtonAction {
    path.map(preferences::read_at)
        .and_then(|preferences| preferences[KEY].as_str().and_then(CloseButtonAction::parse))
        .unwrap_or(CloseButtonAction::Ask)
}

fn remember_at(path: &Path, action: CloseButtonAction) -> std::io::Result<()> {
    preferences::set_at(path, KEY, json!(action.as_setting()))
}

pub fn stored(app: &AppHandle) -> CloseButtonAction {
    stored_at(preferences::path(app).as_deref())
}

pub fn remember(app: &AppHandle, action: CloseButtonAction) -> Result<(), String> {
    let path = preferences::path(app).ok_or("No folder for this app's preferences")?;
    remember_at(&path, action).map_err(|error| error.to_string())
}

fn reply(action: CloseButtonAction) -> Value {
    json!({ "close_button_action": action.as_setting() })
}

#[tauri::command]
pub async fn close_button_action(app: AppHandle) -> Result<Value, ShellError> {
    Ok(reply(stored(&app)))
}

#[tauri::command]
pub async fn set_close_button_action(app: AppHandle, mode: String) -> Result<Value, ShellError> {
    let action = CloseButtonAction::parse(&mode)
        .ok_or_else(|| ShellError::bad_request("close button action must be ask, tray, or quit"))?;
    remember(&app, action).map_err(|error| {
        ShellError::internal(format!("Could not save the close button: {error}"))
    })?;
    Ok(reply(action))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn close_button_action_defaults_to_ask_and_round_trips() {
        let dir =
            std::env::temp_dir().join(format!("ratspeak-close-button-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("nested").join(preferences::file_name());
        assert_eq!(stored_at(None), CloseButtonAction::Ask);
        assert_eq!(stored_at(Some(&path)), CloseButtonAction::Ask);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, br#"{"close_button_action":"garbage","other":1}"#).unwrap();
        assert_eq!(stored_at(Some(&path)), CloseButtonAction::Ask);
        assert_eq!(
            CloseButtonAction::parse(" TRAY "),
            Some(CloseButtonAction::Tray)
        );
        assert_eq!(CloseButtonAction::parse("exit"), None);
        for action in [
            CloseButtonAction::Ask,
            CloseButtonAction::Tray,
            CloseButtonAction::Quit,
        ] {
            remember_at(&path, action).unwrap();
            assert_eq!(stored_at(Some(&path)), action);
        }
        // Other preferences in the file survive.
        assert_eq!(preferences::read_at(&path)["other"], 1);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
