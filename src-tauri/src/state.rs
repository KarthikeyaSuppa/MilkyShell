use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarReminder {
    pub id: String,
    pub date_iso: String,
    pub time: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteCategory {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub is_system: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StickyNote {
    pub id: String,
    pub category_id: String,
    pub title: String,
    pub content: String,
    pub color: String,
    pub is_pinned: bool,
    pub is_popped_out: bool,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub z_index: i32,
    pub updated_at: u64,
    #[serde(default)]
    pub images: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockAppItem {
    pub id: String,
    pub name: String,
    pub target: String,
    #[serde(default)]
    pub icon_data_url: Option<String>,
    #[serde(default)]
    pub fallback_icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpShortcutItem {
    pub id: String,
    pub title: String,
    pub url: String,
    #[serde(default)]
    pub accent_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub fn default_note_categories() -> Vec<NoteCategory> {
    vec![
        NoteCategory {
            id: "pinned".to_string(),
            name: "Pinned".to_string(),
            is_system: true,
        },
        NoteCategory {
            id: "work".to_string(),
            name: "Work".to_string(),
            is_system: false,
        },
        NoteCategory {
            id: "ideas".to_string(),
            name: "Ideas".to_string(),
            is_system: false,
        },
    ]
}

pub fn default_notes() -> Vec<StickyNote> {
    vec![
        StickyNote {
            id: "note-welcome".to_string(),
            category_id: "work".to_string(),
            title: "MilkyShell Focus".to_string(),
            content:
                "Pin a note to keep it always visible in Focus Mode, or click + in the corner to pop out floating draggable cards."
                    .to_string(),
            color: "lime".to_string(),
            is_pinned: true,
            is_popped_out: false,
            x: 160.0,
            y: 120.0,
            width: 280.0,
            height: 220.0,
            z_index: 1,
            updated_at: 1_764_420_000_000,
            images: Vec::new(),
        },
        StickyNote {
            id: "note-ideas".to_string(),
            category_id: "ideas".to_string(),
            title: "Workspace Shortcuts".to_string(),
            content:
                "• Pin your daily .exe apps in the bottom dock\n• Add custom web shortcuts on the left\n• Swap top & bottom-right modular widgets"
                    .to_string(),
            color: "lavender".to_string(),
            is_pinned: false,
            is_popped_out: false,
            x: 470.0,
            y: 120.0,
            width: 280.0,
            height: 220.0,
            z_index: 2,
            updated_at: 1_764_420_000_000,
            images: Vec::new(),
        },
    ]
}

pub fn default_notes_view_mode() -> String {
    "sections".to_string()
}

pub fn default_always_on_note_id() -> Option<String> {
    Some("note-welcome".to_string())
}

/// Primary Pinned Applications rendered in the Bottom Floating Pill Dock.
pub fn default_pinned_apps() -> Vec<DockAppItem> {
    vec![
        DockAppItem {
            id: "pin-explorer".to_string(),
            name: "File Explorer".to_string(),
            target: "explorer.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("folder".to_string()),
        },
        DockAppItem {
            id: "pin-terminal".to_string(),
            name: "Terminal".to_string(),
            target: "wt.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("terminal".to_string()),
        },
        DockAppItem {
            id: "pin-notepad".to_string(),
            name: "Notepad".to_string(),
            target: "notepad.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("notepad".to_string()),
        },
        DockAppItem {
            id: "pin-edge".to_string(),
            name: "Microsoft Edge".to_string(),
            target: "msedge.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("browser".to_string()),
        },
    ]
}

/// Distinct quick utilities in the Far-Left Vertical Dock (no duplication with bottom dock).
pub fn default_left_dock_apps() -> Vec<DockAppItem> {
    vec![
        DockAppItem {
            id: "left-calc".to_string(),
            name: "Calculator".to_string(),
            target: "calc.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("calculator".to_string()),
        },
        DockAppItem {
            id: "left-taskmgr".to_string(),
            name: "Task Manager".to_string(),
            target: "taskmgr.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("activity".to_string()),
        },
        DockAppItem {
            id: "left-snip".to_string(),
            name: "Snipping Tool".to_string(),
            target: "ms-screenclip:".to_string(),
            icon_data_url: None,
            fallback_icon: Some("scissors".to_string()),
        },
        DockAppItem {
            id: "left-settings".to_string(),
            name: "Settings".to_string(),
            target: "ms-settings:".to_string(),
            icon_data_url: None,
            fallback_icon: Some("settings".to_string()),
        },
    ]
}

pub fn default_top_slot_mode() -> String {
    "quick-folders".to_string()
}

pub fn default_mini_dock_apps() -> Vec<DockAppItem> {
    vec![
        DockAppItem {
            id: "mini-paint".to_string(),
            name: "Paint".to_string(),
            target: "mspaint.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("palette".to_string()),
        },
        DockAppItem {
            id: "mini-control".to_string(),
            name: "Control Panel".to_string(),
            target: "control.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("sliders".to_string()),
        },
    ]
}

pub fn default_http_shortcuts() -> Vec<HttpShortcutItem> {
    vec![
        HttpShortcutItem {
            id: "web-github".to_string(),
            title: "GitHub".to_string(),
            url: "https://github.com".to_string(),
            accent_color: Some("#8b5cf6".to_string()),
        },
        HttpShortcutItem {
            id: "web-youtube".to_string(),
            title: "YouTube".to_string(),
            url: "https://www.youtube.com".to_string(),
            accent_color: Some("#ef4444".to_string()),
        },
        HttpShortcutItem {
            id: "web-tauri".to_string(),
            title: "Tauri Docs".to_string(),
            url: "https://v2.tauri.app".to_string(),
            accent_color: Some("#38bdf8".to_string()),
        },
    ]
}

pub fn default_bottom_right_slot_mode() -> String {
    "wallpaper".to_string()
}

pub fn default_global_widget_opacity() -> u8 {
    100
}

pub fn default_bottom_right_apps() -> Vec<DockAppItem> {
    vec![
        DockAppItem {
            id: "br-cmd".to_string(),
            name: "Command Prompt".to_string(),
            target: "cmd.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("terminal".to_string()),
        },
        DockAppItem {
            id: "br-resmon".to_string(),
            name: "Resource Monitor".to_string(),
            target: "resmon.exe".to_string(),
            icon_data_url: None,
            fallback_icon: Some("activity".to_string()),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellState {
    pub wallpaper_mode: String,
    pub wallpaper_preset: String,
    pub custom_wallpaper_path: Option<String>,
    #[serde(default)]
    pub reminders: Vec<CalendarReminder>,
    #[serde(default = "default_note_categories")]
    pub note_categories: Vec<NoteCategory>,
    #[serde(default = "default_notes")]
    pub notes: Vec<StickyNote>,
    #[serde(default = "default_notes_view_mode")]
    pub notes_view_mode: String,
    #[serde(default = "default_always_on_note_id")]
    pub always_on_note_id: Option<String>,
    #[serde(default = "default_pinned_apps")]
    pub pinned_apps: Vec<DockAppItem>,
    #[serde(default = "default_left_dock_apps")]
    pub left_dock_apps: Vec<DockAppItem>,
    #[serde(default = "default_top_slot_mode")]
    pub top_slot_mode: String,
    #[serde(default = "default_mini_dock_apps")]
    pub mini_dock_apps: Vec<DockAppItem>,
    #[serde(default = "default_http_shortcuts")]
    pub http_shortcuts: Vec<HttpShortcutItem>,
    #[serde(default = "default_bottom_right_slot_mode")]
    pub bottom_right_slot_mode: String,
    #[serde(default = "default_bottom_right_apps")]
    pub bottom_right_apps: Vec<DockAppItem>,
    #[serde(default = "default_global_widget_opacity")]
    pub global_widget_opacity: u8,
    #[serde(default)]
    pub widget_opacities: HashMap<String, u8>,
}

impl Default for ShellState {
    fn default() -> Self {
        Self {
            wallpaper_mode: "preset".to_string(),
            wallpaper_preset: "sonoma-prism".to_string(),
            custom_wallpaper_path: None,
            reminders: vec![CalendarReminder {
                id: "rem-1".to_string(),
                date_iso: crate::system::current_local_date_iso(),
                time: "20:30".to_string(),
                title: "Customize docks & shortcuts".to_string(),
            }],
            note_categories: default_note_categories(),
            notes: default_notes(),
            notes_view_mode: default_notes_view_mode(),
            always_on_note_id: default_always_on_note_id(),
            pinned_apps: default_pinned_apps(),
            left_dock_apps: default_left_dock_apps(),
            top_slot_mode: default_top_slot_mode(),
            mini_dock_apps: default_mini_dock_apps(),
            http_shortcuts: default_http_shortcuts(),
            bottom_right_slot_mode: default_bottom_right_slot_mode(),
            bottom_right_apps: default_bottom_right_apps(),
            global_widget_opacity: default_global_widget_opacity(),
            widget_opacities: HashMap::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upgrades_legacy_state_json_with_defaults() {
        let legacy = r#"{
            "wallpaperMode": "preset",
            "wallpaperPreset": "sonoma-prism",
            "customWallpaperPath": null
        }"#;
        let parsed: ShellState = serde_json::from_str(legacy).expect("legacy json should parse");
        assert_eq!(parsed.wallpaper_preset, "sonoma-prism");
        assert!(!parsed.pinned_apps.is_empty());
        assert!(!parsed.left_dock_apps.is_empty());
        assert_eq!(parsed.top_slot_mode, "quick-folders");
        assert_eq!(parsed.global_widget_opacity, 100);
        assert!(parsed.widget_opacities.is_empty());
    }

    #[test]
    fn left_dock_and_bottom_dock_do_not_overlap_by_default() {
        let state = ShellState::default();
        let bottom_targets: Vec<String> = state
            .pinned_apps
            .iter()
            .map(|a| a.target.to_lowercase())
            .collect();
        for app in &state.left_dock_apps {
            assert!(
                !bottom_targets.contains(&app.target.to_lowercase()),
                "Duplicate default app {} found across docks",
                app.target
            );
        }
    }
}
