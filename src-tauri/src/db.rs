use crate::assistant::{AssistantConfig, AssistantStore, ChatMessageEntry, ToolCallAuditEntry};
use crate::state::{
    default_always_on_note_id, default_bottom_right_apps, default_bottom_right_slot_mode,
    default_global_widget_opacity, default_http_shortcuts, default_left_dock_apps,
    default_mini_dock_apps, default_note_categories, default_notes, default_notes_view_mode,
    default_pinned_apps, default_top_slot_mode, CalendarReminder, DockAppItem, HttpShortcutItem,
    NoteCategory, ShellState, StickyNote,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicI64, Ordering},
    Mutex, OnceLock,
};
use std::time::{SystemTime, UNIX_EPOCH};

const CRASH_WINDOW_MS: i64 = 15_000;
const CRASH_THRESHOLD: u32 = 2;
const MAX_WIDGET_CODE_VERSIONS: usize = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrashBootStatus {
    pub boot_id: i64,
    pub safe_layout_mode: bool,
    pub recent_crash_count: u32,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetLayoutEntry {
    pub widget_id: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub visible: bool,
    pub slot_zone: String,
    pub extra_json: serde_json::Value,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceDockSite {
    pub id: String,
    pub title: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceDockWorkspace {
    pub id: String,
    pub sort_order: i32,
    pub name: String,
    pub sites: Vec<SpaceDockSite>,
    pub focus_minutes: u32,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetCodeVersion {
    pub widget_id: String,
    pub version: i32,
    pub html_code: String,
    pub prompt: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomWidgetRecord {
    pub id: String,
    pub sort_order: i32,
    pub title: String,
    pub allow_internet: bool,
    pub active_version: i32,
    pub is_enabled: bool,
    pub slot_span: u8, // 1 = single 1x smartwatch slot, 2 = full 2x double slot
    pub updated_at: i64,
    pub html_code: String,
    pub versions: Vec<WidgetCodeVersion>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ShellPrefsBlob {
    wallpaper_mode: String,
    wallpaper_preset: String,
    custom_wallpaper_path: Option<String>,
    notes_view_mode: String,
    always_on_note_id: Option<String>,
    top_slot_mode: String,
    bottom_right_slot_mode: String,
    global_widget_opacity: u8,
    widget_opacities: HashMap<String, u8>,
}

impl Default for ShellPrefsBlob {
    fn default() -> Self {
        let def = ShellState::default();
        Self {
            wallpaper_mode: def.wallpaper_mode,
            wallpaper_preset: def.wallpaper_preset,
            custom_wallpaper_path: def.custom_wallpaper_path,
            notes_view_mode: def.notes_view_mode,
            always_on_note_id: def.always_on_note_id,
            top_slot_mode: def.top_slot_mode,
            bottom_right_slot_mode: def.bottom_right_slot_mode,
            global_widget_opacity: def.global_widget_opacity,
            widget_opacities: def.widget_opacities,
        }
    }
}

static DB_CONN: OnceLock<Mutex<Option<Connection>>> = OnceLock::new();
static CURRENT_BOOT_ID: AtomicI64 = AtomicI64::new(0);
static SAFE_LAYOUT_ACTIVE: AtomicBool = AtomicBool::new(false);
static RECENT_CRASH_COUNT: OnceLock<Mutex<u32>> = OnceLock::new();

fn db_mutex() -> &'static Mutex<Option<Connection>> {
    DB_CONN.get_or_init(|| Mutex::new(None))
}

fn crash_count_store() -> &'static Mutex<u32> {
    RECENT_CRASH_COUNT.get_or_init(|| Mutex::new(0))
}

pub fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn app_data_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .ok_or_else(|| "Unable to resolve APPDATA directory".to_string())?;
    let dir = base.join("com.karthikeya.milkyshell");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating AppData dir: {e}"))?;
    }
    Ok(dir)
}

pub fn custom_widgets_dir() -> Result<PathBuf, String> {
    let dir = app_data_dir()?.join("custom_widgets");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating custom_widgets dir: {e}"))?;
    }
    Ok(dir)
}

pub fn db_file_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("milkyshell.db"))
}

pub fn layout_json_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("layout.json"))
}

#[allow(dead_code)]
pub fn is_safe_layout_mode() -> bool {
    SAFE_LAYOUT_ACTIVE.load(Ordering::SeqCst)
}

pub fn set_safe_layout_mode(enabled: bool) {
    SAFE_LAYOUT_ACTIVE.store(enabled, Ordering::SeqCst);
}

pub fn apply_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA busy_timeout = 3000;

        CREATE TABLE IF NOT EXISTS kv_meta (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS note_categories (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            is_system INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS notes (
            id TEXT PRIMARY KEY,
            category_id TEXT NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            color TEXT NOT NULL,
            is_pinned INTEGER NOT NULL DEFAULT 0,
            is_popped_out INTEGER NOT NULL DEFAULT 0,
            x REAL NOT NULL,
            y REAL NOT NULL,
            width REAL NOT NULL,
            height REAL NOT NULL,
            z_index INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            images_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts
        USING fts5(note_id UNINDEXED, title, content, content='notes', content_rowid='rowid');

        CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
            INSERT INTO notes_fts(rowid, note_id, title, content)
            VALUES (new.rowid, new.id, new.title, new.content);
        END;

        CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
            INSERT INTO notes_fts(notes_fts, rowid, note_id, title, content)
            VALUES ('delete', old.rowid, old.id, old.title, old.content);
        END;

        CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
            INSERT INTO notes_fts(notes_fts, rowid, note_id, title, content)
            VALUES ('delete', old.rowid, old.id, old.title, old.content);
            INSERT INTO notes_fts(rowid, note_id, title, content)
            VALUES (new.rowid, new.id, new.title, new.content);
        END;

        CREATE TABLE IF NOT EXISTS reminders (
            id TEXT PRIMARY KEY,
            date_iso TEXT NOT NULL,
            time TEXT NOT NULL,
            title TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dock_items (
            id TEXT PRIMARY KEY,
            zone TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            name TEXT NOT NULL,
            target TEXT NOT NULL,
            icon_data_url TEXT,
            fallback_icon TEXT
        );

        CREATE TABLE IF NOT EXISTS http_shortcuts (
            id TEXT PRIMARY KEY,
            sort_order INTEGER NOT NULL DEFAULT 0,
            title TEXT NOT NULL,
            url TEXT NOT NULL,
            accent_color TEXT
        );

        CREATE TABLE IF NOT EXISTS widget_layouts (
            widget_id TEXT PRIMARY KEY,
            x REAL NOT NULL,
            y REAL NOT NULL,
            width REAL NOT NULL,
            height REAL NOT NULL,
            visible INTEGER NOT NULL DEFAULT 1,
            slot_zone TEXT NOT NULL,
            extra_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            timestamp_ms INTEGER NOT NULL,
            model_used TEXT NOT NULL,
            tool_calls_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY,
            timestamp_ms INTEGER NOT NULL,
            turn_id TEXT NOT NULL,
            tool_name TEXT NOT NULL,
            arguments_json TEXT NOT NULL,
            risk_tier TEXT NOT NULL,
            verdict TEXT NOT NULL,
            summary TEXT NOT NULL,
            duration_ms INTEGER NOT NULL,
            source TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS boot_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            started_at_ms INTEGER NOT NULL,
            clean_exit INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS space_docks (
            id TEXT PRIMARY KEY,
            sort_order INTEGER NOT NULL DEFAULT 0,
            name TEXT NOT NULL,
            sites_json TEXT NOT NULL,
            focus_minutes INTEGER NOT NULL DEFAULT 25,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS custom_widgets (
            id TEXT PRIMARY KEY,
            sort_order INTEGER NOT NULL DEFAULT 0,
            title TEXT NOT NULL,
            allow_internet INTEGER NOT NULL DEFAULT 0,
            active_version INTEGER NOT NULL DEFAULT 1,
            is_enabled INTEGER NOT NULL DEFAULT 1,
            slot_span INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS widget_versions (
            widget_id TEXT NOT NULL,
            version INTEGER NOT NULL,
            html_code TEXT NOT NULL,
            prompt TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (widget_id, version)
        );

        CREATE TABLE IF NOT EXISTS widget_storage (
            widget_id TEXT NOT NULL,
            key TEXT NOT NULL,
            value_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (widget_id, key)
        );
        ",
    )
    .map_err(|e| format!("Failed initializing SQLite WAL schema: {e}"))?;

    // Migrate existing pre-v3.1 `notes` table cleanly to support image attachments
    let has_images_col: bool = conn
        .prepare("PRAGMA table_info(notes)")
        .and_then(|mut s| {
            let mut rows = s.query([])?;
            let mut found = false;
            while let Ok(Some(row)) = rows.next() {
                if row.get::<_, String>(1).map(|c| c == "images_json").unwrap_or(false) {
                    found = true;
                    break;
                }
            }
            Ok(found)
        })
        .unwrap_or(false);
    if !has_images_col {
        let _ = conn.execute(
            "ALTER TABLE notes ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );
    }
    Ok(())
}

pub fn with_conn<T, F>(op: F) -> Result<T, String>
where
    F: FnOnce(&mut Connection) -> Result<T, String>,
{
    let mut guard = db_mutex()
        .lock()
        .map_err(|e| format!("DB mutex poisoned: {e}"))?;
    if guard.is_none() {
        let path = db_file_path()?;
        let conn = Connection::open(&path)
            .map_err(|e| format!("Failed opening SQLite DB at {}: {e}", path.display()))?;
        apply_schema(&conn)?;
        *guard = Some(conn);
        let conn_ref = guard.as_mut().expect("connection initialized");
        migrate_legacy_files_on_conn(conn_ref, &app_data_dir()?)?;
        seed_defaults_if_empty(conn_ref)?;
    }
    let conn = guard.as_mut().expect("connection present");
    op(conn)
}

fn default_widget_layouts() -> Vec<WidgetLayoutEntry> {
    let now = now_epoch_ms();
    vec![
        WidgetLayoutEntry {
            widget_id: "left-dock".to_string(),
            x: 18.0,
            y: 37.0,
            width: 74.0,
            height: 700.0,
            visible: true,
            slot_zone: "left-rail".to_string(),
            extra_json: serde_json::json!({}),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "top-modular".to_string(),
            x: 108.0,
            y: 37.0,
            width: 280.0,
            height: 92.0,
            visible: true,
            slot_zone: "left-column".to_string(),
            extra_json: serde_json::json!({ "mode": "quick-folders" }),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "web-shortcuts".to_string(),
            x: 108.0,
            y: 140.0,
            width: 280.0,
            height: 190.0,
            visible: true,
            slot_zone: "left-column".to_string(),
            extra_json: serde_json::json!({}),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "assistant".to_string(),
            x: 108.0,
            y: 341.0,
            width: 280.0,
            height: 320.0,
            visible: true,
            slot_zone: "left-column".to_string(),
            extra_json: serde_json::json!({}),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "sticky-notes".to_string(),
            x: 404.0,
            y: 37.0,
            width: 600.0,
            height: 624.0,
            visible: true,
            slot_zone: "center-column".to_string(),
            extra_json: serde_json::json!({}),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "calendar".to_string(),
            x: 1020.0,
            y: 37.0,
            width: 320.0,
            height: 290.0,
            visible: true,
            slot_zone: "right-column".to_string(),
            extra_json: serde_json::json!({}),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "bottom-right".to_string(),
            x: 1020.0,
            y: 339.0,
            width: 320.0,
            height: 185.0,
            visible: true,
            slot_zone: "right-column".to_string(),
            extra_json: serde_json::json!({ "mode": "wallpaper" }),
            updated_at: now,
        },
        WidgetLayoutEntry {
            widget_id: "smartwatch-dock".to_string(),
            x: 1020.0,
            y: 536.0,
            width: 320.0,
            height: 210.0,
            visible: true,
            slot_zone: "right-column".to_string(),
            extra_json: serde_json::json!({ "span": 1 }),
            updated_at: now,
        },
    ]
}

pub fn default_space_docks() -> Vec<SpaceDockWorkspace> {
    let now = now_epoch_ms();
    vec![
        SpaceDockWorkspace {
            id: "space-dev".to_string(),
            sort_order: 0,
            name: "Dev & Research".to_string(),
            sites: vec![
                SpaceDockSite {
                    id: "sd-1".to_string(),
                    title: "GitHub".to_string(),
                    url: "https://github.com".to_string(),
                },
                SpaceDockSite {
                    id: "sd-2".to_string(),
                    title: "Tauri Docs".to_string(),
                    url: "https://v2.tauri.app".to_string(),
                },
                SpaceDockSite {
                    id: "sd-3".to_string(),
                    title: "Rust Std".to_string(),
                    url: "https://doc.rust-lang.org/std/".to_string(),
                },
            ],
            focus_minutes: 25,
            updated_at: now,
        },
        SpaceDockWorkspace {
            id: "space-daily".to_string(),
            sort_order: 1,
            name: "Daily Flow".to_string(),
            sites: vec![
                SpaceDockSite {
                    id: "sd-4".to_string(),
                    title: "Mail".to_string(),
                    url: "https://mail.google.com".to_string(),
                },
                SpaceDockSite {
                    id: "sd-5".to_string(),
                    title: "Calendar".to_string(),
                    url: "https://calendar.google.com".to_string(),
                },
            ],
            focus_minutes: 15,
            updated_at: now,
        },
    ]
}

fn write_shell_state_on_conn(conn: &mut Connection, state: &ShellState) -> Result<(), String> {
    let now = now_epoch_ms();
    let prefs = ShellPrefsBlob {
        wallpaper_mode: state.wallpaper_mode.clone(),
        wallpaper_preset: state.wallpaper_preset.clone(),
        custom_wallpaper_path: state.custom_wallpaper_path.clone(),
        notes_view_mode: state.notes_view_mode.clone(),
        always_on_note_id: state.always_on_note_id.clone(),
        top_slot_mode: state.top_slot_mode.clone(),
        bottom_right_slot_mode: state.bottom_right_slot_mode.clone(),
        global_widget_opacity: state.global_widget_opacity,
        widget_opacities: state.widget_opacities.clone(),
    };
    let prefs_json =
        serde_json::to_string(&prefs).map_err(|e| format!("Failed encoding shell prefs: {e}"))?;

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed starting shell state tx: {e}"))?;

    tx.execute(
        "INSERT INTO kv_meta(key, value_json, updated_at) VALUES('shell_prefs', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![prefs_json, now],
    )
    .map_err(|e| format!("Failed saving shell_prefs: {e}"))?;

    tx.execute("DELETE FROM note_categories", [])
        .map_err(|e| format!("Failed clearing note_categories: {e}"))?;
    for (idx, cat) in state.note_categories.iter().enumerate() {
        tx.execute(
            "INSERT INTO note_categories(id, name, is_system, sort_order) VALUES(?, ?, ?, ?)",
            params![cat.id, cat.name, i32::from(cat.is_system), idx as i32],
        )
        .map_err(|e| format!("Failed inserting note_category: {e}"))?;
    }

    tx.execute("DELETE FROM notes", [])
        .map_err(|e| format!("Failed clearing notes: {e}"))?;
    for n in &state.notes {
        let imgs_json = serde_json::to_string(&n.images).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO notes(id, category_id, title, content, color, is_pinned, is_popped_out, x, y, width, height, z_index, updated_at, images_json)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                n.id,
                n.category_id,
                n.title,
                n.content,
                n.color,
                i32::from(n.is_pinned),
                i32::from(n.is_popped_out),
                n.x,
                n.y,
                n.width,
                n.height,
                n.z_index,
                n.updated_at as i64,
                imgs_json
            ],
        )
        .map_err(|e| format!("Failed inserting note: {e}"))?;
    }

    tx.execute("DELETE FROM reminders", [])
        .map_err(|e| format!("Failed clearing reminders: {e}"))?;
    for r in &state.reminders {
        tx.execute(
            "INSERT INTO reminders(id, date_iso, time, title) VALUES(?, ?, ?, ?)",
            params![r.id, r.date_iso, r.time, r.title],
        )
        .map_err(|e| format!("Failed inserting reminder: {e}"))?;
    }

    tx.execute("DELETE FROM dock_items", [])
        .map_err(|e| format!("Failed clearing dock_items: {e}"))?;
    let insert_dock = |zone: &str, items: &[DockAppItem]| -> Result<(), String> {
        for (idx, item) in items.iter().enumerate() {
            tx.execute(
                "INSERT INTO dock_items(id, zone, sort_order, name, target, icon_data_url, fallback_icon)
                 VALUES(?, ?, ?, ?, ?, ?, ?)",
                params![
                    item.id,
                    zone,
                    idx as i32,
                    item.name,
                    item.target,
                    item.icon_data_url,
                    item.fallback_icon
                ],
            )
            .map_err(|e| format!("Failed inserting dock item: {e}"))?;
        }
        Ok(())
    };
    insert_dock("pinned", &state.pinned_apps)?;
    insert_dock("leftDock", &state.left_dock_apps)?;
    insert_dock("miniDock", &state.mini_dock_apps)?;
    insert_dock("bottomRightApps", &state.bottom_right_apps)?;

    tx.execute("DELETE FROM http_shortcuts", [])
        .map_err(|e| format!("Failed clearing http_shortcuts: {e}"))?;
    for (idx, s) in state.http_shortcuts.iter().enumerate() {
        tx.execute(
            "INSERT INTO http_shortcuts(id, sort_order, title, url, accent_color) VALUES(?, ?, ?, ?, ?)",
            params![s.id, idx as i32, s.title, s.url, s.accent_color],
        )
        .map_err(|e| format!("Failed inserting http_shortcut: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Failed committing shell state tx: {e}"))
}

fn write_assistant_store_on_conn(
    conn: &mut Connection,
    store: &AssistantStore,
) -> Result<(), String> {
    let now = now_epoch_ms();
    let cfg_json = serde_json::to_string(&store.config)
        .map_err(|e| format!("Failed serializing assistant config: {e}"))?;

    let msgs = if store.messages.len() > 160 {
        &store.messages[store.messages.len() - 160..]
    } else {
        &store.messages[..]
    };
    let logs = if store.tool_logs.len() > 400 {
        &store.tool_logs[..400]
    } else {
        &store.tool_logs[..]
    };

    let tx = conn
        .transaction()
        .map_err(|e| format!("Failed starting assistant store tx: {e}"))?;

    tx.execute(
        "INSERT INTO kv_meta(key, value_json, updated_at) VALUES('assistant_config', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
        params![cfg_json, now],
    )
    .map_err(|e| format!("Failed saving assistant config: {e}"))?;

    tx.execute("DELETE FROM chat_messages", [])
        .map_err(|e| format!("Failed clearing chat_messages: {e}"))?;
    for (idx, m) in msgs.iter().enumerate() {
        let tc_json = serde_json::to_string(&m.tool_calls).unwrap_or_else(|_| "[]".to_string());
        tx.execute(
            "INSERT INTO chat_messages(id, seq, role, content, timestamp_ms, model_used, tool_calls_json)
             VALUES(?, ?, ?, ?, ?, ?, ?)",
            params![
                m.id,
                idx as i64,
                m.role,
                m.content,
                m.timestamp_ms as i64,
                m.model_used,
                tc_json
            ],
        )
        .map_err(|e| format!("Failed inserting chat_message: {e}"))?;
    }

    for entry in logs {
        let args_json =
            serde_json::to_string(&entry.arguments).unwrap_or_else(|_| "{}".to_string());
        tx.execute(
            "INSERT OR IGNORE INTO audit_logs(id, timestamp_ms, turn_id, tool_name, arguments_json, risk_tier, verdict, summary, duration_ms, source)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                entry.id,
                entry.timestamp_ms as i64,
                entry.turn_id,
                entry.tool_name,
                args_json,
                entry.risk_tier,
                entry.verdict,
                entry.summary,
                entry.duration_ms as i64,
                entry.source
            ],
        )
        .map_err(|e| format!("Failed inserting audit log: {e}"))?;
    }

    tx.commit()
        .map_err(|e| format!("Failed committing assistant store tx: {e}"))
}

pub fn migrate_legacy_files_on_conn(
    conn: &mut Connection,
    data_dir: &Path,
) -> Result<(), String> {
    let migrated: Option<String> = conn
        .query_row(
            "SELECT value_json FROM kv_meta WHERE key = 'migrated_v3_from_json'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed checking migration status: {e}"))?;

    if migrated.is_some() {
        return Ok(());
    }

    let state_path = data_dir.join("state.json");
    if state_path.exists() {
        if let Ok(raw) = fs::read_to_string(&state_path) {
            if let Ok(mut parsed) = serde_json::from_str::<ShellState>(&raw) {
                if parsed.note_categories.is_empty() {
                    parsed.note_categories = default_note_categories();
                }
                let _ = write_shell_state_on_conn(conn, &parsed);
            }
        }
    }

    let assistant_path = data_dir.join("assistant_store.json");
    if assistant_path.exists() {
        if let Ok(raw) = fs::read_to_string(&assistant_path) {
            if let Ok(parsed) = serde_json::from_str::<AssistantStore>(&raw) {
                let _ = write_assistant_store_on_conn(conn, &parsed);
            }
        }
    }

    let audit_path = data_dir.join("assistant_audit.jsonl");
    if audit_path.exists() {
        if let Ok(raw) = fs::read_to_string(&audit_path) {
            for line in raw.lines() {
                if let Ok(entry) = serde_json::from_str::<ToolCallAuditEntry>(line.trim()) {
                    let args_json = serde_json::to_string(&entry.arguments)
                        .unwrap_or_else(|_| "{}".to_string());
                    let _ = conn.execute(
                        "INSERT OR IGNORE INTO audit_logs(id, timestamp_ms, turn_id, tool_name, arguments_json, risk_tier, verdict, summary, duration_ms, source)
                         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        params![
                            entry.id,
                            entry.timestamp_ms as i64,
                            entry.turn_id,
                            entry.tool_name,
                            args_json,
                            entry.risk_tier,
                            entry.verdict,
                            entry.summary,
                            entry.duration_ms as i64,
                            entry.source
                        ],
                    );
                }
            }
        }
    }

    let now = now_epoch_ms();
    conn.execute(
        "INSERT OR REPLACE INTO kv_meta(key, value_json, updated_at) VALUES('migrated_v3_from_json', '\"true\"', ?)",
        params![now],
    )
    .map_err(|e| format!("Failed recording migration marker: {e}"))?;
    Ok(())
}

pub fn seed_defaults_if_empty(conn: &mut Connection) -> Result<(), String> {
    let has_prefs: Option<String> = conn
        .query_row(
            "SELECT value_json FROM kv_meta WHERE key = 'shell_prefs'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed checking shell_prefs seed: {e}"))?;

    if has_prefs.is_none() {
        let def_shell = ShellState::default();
        write_shell_state_on_conn(conn, &def_shell)?;
    }

    let has_assistant: Option<String> = conn
        .query_row(
            "SELECT value_json FROM kv_meta WHERE key = 'assistant_config'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed checking assistant_config seed: {e}"))?;

    if has_assistant.is_none() {
        let def_assistant = AssistantStore::default();
        write_assistant_store_on_conn(conn, &def_assistant)?;
    }

    let layout_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM widget_layouts", [], |r| r.get(0))
        .unwrap_or(0);
    if layout_count == 0 {
        for entry in default_widget_layouts() {
            conn.execute(
                "INSERT INTO widget_layouts(widget_id, x, y, width, height, visible, slot_zone, extra_json, updated_at)
                 VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    entry.widget_id,
                    entry.x,
                    entry.y,
                    entry.width,
                    entry.height,
                    i32::from(entry.visible),
                    entry.slot_zone,
                    entry.extra_json.to_string(),
                    entry.updated_at
                ],
            )
            .map_err(|e| format!("Failed seeding widget_layouts: {e}"))?;
        }
    }

    let space_count: i64 = conn
        .query_row("SELECT COUNT(*) FROM space_docks", [], |r| r.get(0))
        .unwrap_or(0);
    if space_count == 0 {
        for space in default_space_docks() {
            let sites_json =
                serde_json::to_string(&space.sites).unwrap_or_else(|_| "[]".to_string());
            conn.execute(
                "INSERT INTO space_docks(id, sort_order, name, sites_json, focus_minutes, updated_at)
                 VALUES(?, ?, ?, ?, ?, ?)",
                params![
                    space.id,
                    space.sort_order,
                    space.name,
                    sites_json,
                    space.focus_minutes as i64,
                    space.updated_at
                ],
            )
            .map_err(|e| format!("Failed seeding space_docks: {e}"))?;
        }
    }

    Ok(())
}

pub fn record_boot_on_conn(conn: &mut Connection, now_ms: i64) -> Result<CrashBootStatus, String> {
    let cutoff = now_ms.saturating_sub(CRASH_WINDOW_MS);
    let recent_crashes: u32 = conn
        .query_row(
            "SELECT COUNT(*) FROM boot_events WHERE clean_exit = 0 AND started_at_ms >= ?",
            params![cutoff],
            |row| row.get::<_, u32>(0),
        )
        .unwrap_or(0);

    conn.execute(
        "INSERT INTO boot_events(started_at_ms, clean_exit) VALUES(?, 0)",
        params![now_ms],
    )
    .map_err(|e| format!("Failed inserting boot event: {e}"))?;
    let boot_id = conn.last_insert_rowid();

    let safe_mode = recent_crashes >= CRASH_THRESHOLD;
    if safe_mode {
        // Reset custom widget layouts to defaults cleanly while keeping user data/code untouched
        let _ = reset_layouts_to_default_on_conn(conn);
        let _ = conn.execute("UPDATE custom_widgets SET is_enabled = 0", []);
    }

    Ok(CrashBootStatus {
        boot_id,
        safe_layout_mode: safe_mode,
        recent_crash_count: recent_crashes,
        reason: if safe_mode {
            Some(format!(
                "Detected {recent_crashes} rapid unclean exits within 15s; Safe Layout Mode enabled."
            ))
        } else {
            None
        },
    })
}

pub fn init_boot_guard() -> Result<CrashBootStatus, String> {
    let now = now_epoch_ms();
    let status = with_conn(|conn| record_boot_on_conn(conn, now))?;
    CURRENT_BOOT_ID.store(status.boot_id, Ordering::SeqCst);
    SAFE_LAYOUT_ACTIVE.store(status.safe_layout_mode, Ordering::SeqCst);
    if let Ok(mut guard) = crash_count_store().lock() {
        *guard = status.recent_crash_count;
    }
    Ok(status)
}

pub fn current_boot_status() -> CrashBootStatus {
    let boot_id = CURRENT_BOOT_ID.load(Ordering::SeqCst);
    let safe_mode = SAFE_LAYOUT_ACTIVE.load(Ordering::SeqCst);
    let recent_crash_count = crash_count_store().lock().map(|g| *g).unwrap_or(0);
    CrashBootStatus {
        boot_id,
        safe_layout_mode: safe_mode,
        recent_crash_count,
        reason: if safe_mode {
            Some("Safe Layout Mode active: custom sandbox widgets paused for stability.".to_string())
        } else {
            None
        },
    }
}

pub fn mark_current_boot_clean() {
    let boot_id = CURRENT_BOOT_ID.load(Ordering::SeqCst);
    if boot_id <= 0 {
        return;
    }
    let _ = with_conn(|conn| {
        conn.execute(
            "UPDATE boot_events SET clean_exit = 1 WHERE id = ?",
            params![boot_id],
        )
        .map_err(|e| format!("Failed marking boot clean: {e}"))?;
        Ok(())
    });
}

fn read_shell_state_on_conn(conn: &mut Connection) -> Result<ShellState, String> {
    let prefs_raw: Option<String> = conn
        .query_row(
            "SELECT value_json FROM kv_meta WHERE key = 'shell_prefs'",
            [],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| format!("Failed querying shell_prefs: {e}"))?;

    let prefs: ShellPrefsBlob = prefs_raw
        .as_ref()
        .and_then(|s| serde_json::from_str(s).ok())
        .unwrap_or_default();

    let mut note_categories = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, name, is_system FROM note_categories ORDER BY sort_order ASC")
            .map_err(|e| format!("Failed preparing note_categories query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(NoteCategory {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    is_system: row.get::<_, i32>(2)? != 0,
                })
            })
            .map_err(|e| format!("Failed querying note_categories: {e}"))?;
        for r in rows {
            if let Ok(cat) = r {
                note_categories.push(cat);
            }
        }
    }
    if note_categories.is_empty() {
        note_categories = default_note_categories();
    }

    let mut notes = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT id, category_id, title, content, color, is_pinned, is_popped_out, x, y, width, height, z_index, updated_at, images_json
                 FROM notes ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Failed preparing notes query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                let raw_imgs: String = row.get(13).unwrap_or_else(|_| "[]".to_string());
                let images: Vec<String> = serde_json::from_str(&raw_imgs).unwrap_or_default();
                Ok(StickyNote {
                    id: row.get(0)?,
                    category_id: row.get(1)?,
                    title: row.get(2)?,
                    content: row.get(3)?,
                    color: row.get(4)?,
                    is_pinned: row.get::<_, i32>(5)? != 0,
                    is_popped_out: row.get::<_, i32>(6)? != 0,
                    x: row.get(7)?,
                    y: row.get(8)?,
                    width: row.get(9)?,
                    height: row.get(10)?,
                    z_index: row.get(11)?,
                    updated_at: row.get::<_, i64>(12)?.max(0) as u64,
                    images,
                })
            })
            .map_err(|e| format!("Failed querying notes: {e}"))?;
        for r in rows {
            if let Ok(n) = r {
                notes.push(n);
            }
        }
    }

    let mut reminders = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, date_iso, time, title FROM reminders ORDER BY date_iso ASC, time ASC")
            .map_err(|e| format!("Failed preparing reminders query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(CalendarReminder {
                    id: row.get(0)?,
                    date_iso: row.get(1)?,
                    time: row.get(2)?,
                    title: row.get(3)?,
                })
            })
            .map_err(|e| format!("Failed querying reminders: {e}"))?;
        for r in rows {
            if let Ok(rem) = r {
                reminders.push(rem);
            }
        }
    }

    let load_dock = |zone: &str| -> Result<Vec<DockAppItem>, String> {
        let mut out = Vec::new();
        let mut stmt = conn
            .prepare(
                "SELECT id, name, target, icon_data_url, fallback_icon
                 FROM dock_items WHERE zone = ? ORDER BY sort_order ASC",
            )
            .map_err(|e| format!("Failed preparing dock_items query: {e}"))?;
        let rows = stmt
            .query_map(params![zone], |row| {
                Ok(DockAppItem {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    target: row.get(2)?,
                    icon_data_url: row.get(3)?,
                    fallback_icon: row.get(4)?,
                })
            })
            .map_err(|e| format!("Failed querying dock_items: {e}"))?;
        for r in rows {
            if let Ok(item) = r {
                out.push(item);
            }
        }
        Ok(out)
    };

    let pinned_apps = load_dock("pinned")?;
    let left_dock_apps = load_dock("leftDock")?;
    let mini_dock_apps = load_dock("miniDock")?;
    let bottom_right_apps = load_dock("bottomRightApps")?;

    let mut http_shortcuts = Vec::new();
    {
        let mut stmt = conn
            .prepare("SELECT id, title, url, accent_color FROM http_shortcuts ORDER BY sort_order ASC")
            .map_err(|e| format!("Failed preparing http_shortcuts query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                Ok(HttpShortcutItem {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    url: row.get(2)?,
                    accent_color: row.get(3)?,
                })
            })
            .map_err(|e| format!("Failed querying http_shortcuts: {e}"))?;
        for r in rows {
            if let Ok(item) = r {
                http_shortcuts.push(item);
            }
        }
    }

    Ok(ShellState {
        wallpaper_mode: prefs.wallpaper_mode,
        wallpaper_preset: prefs.wallpaper_preset,
        custom_wallpaper_path: prefs.custom_wallpaper_path,
        reminders,
        note_categories,
        notes: if notes.is_empty() && prefs_raw.is_none() {
            default_notes()
        } else {
            notes
        },
        notes_view_mode: if prefs.notes_view_mode.is_empty() {
            default_notes_view_mode()
        } else {
            prefs.notes_view_mode
        },
        always_on_note_id: prefs.always_on_note_id.or_else(default_always_on_note_id),
        pinned_apps: if pinned_apps.is_empty() && prefs_raw.is_none() {
            default_pinned_apps()
        } else {
            pinned_apps
        },
        left_dock_apps: if left_dock_apps.is_empty() && prefs_raw.is_none() {
            default_left_dock_apps()
        } else {
            left_dock_apps
        },
        top_slot_mode: if prefs.top_slot_mode.is_empty() {
            default_top_slot_mode()
        } else {
            prefs.top_slot_mode
        },
        mini_dock_apps: if mini_dock_apps.is_empty() && prefs_raw.is_none() {
            default_mini_dock_apps()
        } else {
            mini_dock_apps
        },
        http_shortcuts: if http_shortcuts.is_empty() && prefs_raw.is_none() {
            default_http_shortcuts()
        } else {
            http_shortcuts
        },
        bottom_right_slot_mode: if prefs.bottom_right_slot_mode.is_empty() {
            default_bottom_right_slot_mode()
        } else {
            prefs.bottom_right_slot_mode
        },
        bottom_right_apps: if bottom_right_apps.is_empty() && prefs_raw.is_none() {
            default_bottom_right_apps()
        } else {
            bottom_right_apps
        },
        global_widget_opacity: if prefs_raw.is_none() {
            default_global_widget_opacity()
        } else {
            prefs.global_widget_opacity
        },
        widget_opacities: prefs.widget_opacities,
    })
}

pub fn load_shell_state_db() -> Result<ShellState, String> {
    with_conn(read_shell_state_on_conn)
}

pub fn save_shell_state_db(state: &ShellState) -> Result<(), String> {
    with_conn(|conn| write_shell_state_on_conn(conn, state))
}

pub fn load_assistant_store_db() -> Result<AssistantStore, String> {
    with_conn(|conn| {
        let cfg_raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_meta WHERE key = 'assistant_config'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed reading assistant config: {e}"))?;
        let config: AssistantConfig = cfg_raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();

        let mut messages = Vec::new();
        {
            let mut stmt = conn
                .prepare(
                    "SELECT id, role, content, timestamp_ms, model_used, tool_calls_json
                     FROM chat_messages ORDER BY seq ASC",
                )
                .map_err(|e| format!("Failed preparing chat_messages query: {e}"))?;
            let rows = stmt
                .query_map([], |row| {
                    let tc_raw: String = row.get(5)?;
                    let tool_calls = serde_json::from_str(&tc_raw).unwrap_or_default();
                    Ok(ChatMessageEntry {
                        id: row.get(0)?,
                        role: row.get(1)?,
                        content: row.get(2)?,
                        timestamp_ms: row.get::<_, i64>(3)?.max(0) as u64,
                        model_used: row.get(4)?,
                        tool_calls,
                    })
                })
                .map_err(|e| format!("Failed querying chat_messages: {e}"))?;
            for r in rows {
                if let Ok(m) = r {
                    messages.push(m);
                }
            }
        }

        let tool_logs = query_audit_logs_on_conn(conn, 250, None)?;

        Ok(AssistantStore {
            config,
            messages,
            tool_logs,
        })
    })
}

pub fn save_assistant_store_db(store: &AssistantStore) -> Result<(), String> {
    with_conn(|conn| write_assistant_store_on_conn(conn, store))
}

pub fn clear_assistant_history_db() -> Result<AssistantStore, String> {
    with_conn(|conn| {
        conn.execute("DELETE FROM chat_messages", [])
            .map_err(|e| format!("Failed clearing chat_messages: {e}"))?;
        let cfg_raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_meta WHERE key = 'assistant_config'",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed reading assistant config: {e}"))?;
        let config: AssistantConfig = cfg_raw
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Ok(AssistantStore {
            config,
            messages: Vec::new(),
            tool_logs: Vec::new(),
        })
    })
}

pub fn append_audit_log_db(entry: &ToolCallAuditEntry) -> Result<(), String> {
    with_conn(|conn| {
        let args_json =
            serde_json::to_string(&entry.arguments).unwrap_or_else(|_| "{}".to_string());
        conn.execute(
            "INSERT OR REPLACE INTO audit_logs(id, timestamp_ms, turn_id, tool_name, arguments_json, risk_tier, verdict, summary, duration_ms, source)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                entry.id,
                entry.timestamp_ms as i64,
                entry.turn_id,
                entry.tool_name,
                args_json,
                entry.risk_tier,
                entry.verdict,
                entry.summary,
                entry.duration_ms as i64,
                entry.source
            ],
        )
        .map_err(|e| format!("Failed appending SQLite audit log: {e}"))?;
        Ok(())
    })
}

fn query_audit_logs_on_conn(
    conn: &Connection,
    limit: usize,
    search: Option<&str>,
) -> Result<Vec<ToolCallAuditEntry>, String> {
    let lim = limit.clamp(1, 500) as i64;
    let q = search.unwrap_or("").trim().to_lowercase();
    let mut out = Vec::new();
    if q.is_empty() {
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp_ms, turn_id, tool_name, arguments_json, risk_tier, verdict, summary, duration_ms, source
                 FROM audit_logs ORDER BY timestamp_ms DESC LIMIT ?",
            )
            .map_err(|e| format!("Failed preparing audit_logs query: {e}"))?;
        let rows = stmt
            .query_map(params![lim], map_audit_row)
            .map_err(|e| format!("Failed querying audit_logs: {e}"))?;
        for r in rows {
            if let Ok(item) = r {
                out.push(item);
            }
        }
    } else {
        let like = format!("%{q}%");
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp_ms, turn_id, tool_name, arguments_json, risk_tier, verdict, summary, duration_ms, source
                 FROM audit_logs
                 WHERE lower(tool_name) LIKE ? OR lower(summary) LIKE ? OR lower(verdict) LIKE ?
                 ORDER BY timestamp_ms DESC LIMIT ?",
            )
            .map_err(|e| format!("Failed preparing filtered audit_logs query: {e}"))?;
        let rows = stmt
            .query_map(params![like, like, like, lim], map_audit_row)
            .map_err(|e| format!("Failed querying filtered audit_logs: {e}"))?;
        for r in rows {
            if let Ok(item) = r {
                out.push(item);
            }
        }
    }
    Ok(out)
}

fn map_audit_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ToolCallAuditEntry> {
    let args_raw: String = row.get(4)?;
    let arguments = serde_json::from_str(&args_raw).unwrap_or_else(|_| serde_json::json!({}));
    Ok(ToolCallAuditEntry {
        id: row.get(0)?,
        timestamp_ms: row.get::<_, i64>(1)?.max(0) as u64,
        turn_id: row.get(2)?,
        tool_name: row.get(3)?,
        arguments,
        risk_tier: row.get(5)?,
        verdict: row.get(6)?,
        summary: row.get(7)?,
        duration_ms: row.get::<_, i64>(8)?.max(0) as u64,
        source: row.get(9)?,
    })
}

pub fn query_audit_logs_db(
    limit: usize,
    search: Option<&str>,
) -> Result<Vec<ToolCallAuditEntry>, String> {
    with_conn(|conn| query_audit_logs_on_conn(conn, limit, search))
}

fn build_fts_prefix_query(raw: &str) -> String {
    raw.replace('"', " ")
        .split_whitespace()
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{t}\"*"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn search_notes_fts_db(query: &str, limit: usize) -> Result<Vec<StickyNote>, String> {
    let fts = build_fts_prefix_query(query);
    with_conn(|conn| {
        if fts.is_empty() {
            let shell = read_shell_state_on_conn(conn)?;
            return Ok(shell.notes.into_iter().take(limit.max(1)).collect());
        }
        let mut out = Vec::new();
        let mut stmt = conn
            .prepare(
                "SELECT n.id, n.category_id, n.title, n.content, n.color, n.is_pinned, n.is_popped_out, n.x, n.y, n.width, n.height, n.z_index, n.updated_at, n.images_json
                 FROM notes n JOIN notes_fts f ON n.rowid = f.rowid
                 WHERE notes_fts MATCH ?
                 ORDER BY bm25(notes_fts) ASC LIMIT ?",
            )
            .map_err(|e| format!("Failed preparing FTS notes search: {e}"))?;
        let rows = stmt
            .query_map(params![fts, limit.clamp(1, 100) as i64], |row| {
                let raw_imgs: String = row.get(13).unwrap_or_else(|_| "[]".to_string());
                let images: Vec<String> = serde_json::from_str(&raw_imgs).unwrap_or_default();
                Ok(StickyNote {
                    id: row.get(0)?,
                    category_id: row.get(1)?,
                    title: row.get(2)?,
                    content: row.get(3)?,
                    color: row.get(4)?,
                    is_pinned: row.get::<_, i32>(5)? != 0,
                    is_popped_out: row.get::<_, i32>(6)? != 0,
                    x: row.get(7)?,
                    y: row.get(8)?,
                    width: row.get(9)?,
                    height: row.get(10)?,
                    z_index: row.get(11)?,
                    updated_at: row.get::<_, i64>(12)?.max(0) as u64,
                    images,
                })
            })
            .map_err(|e| format!("Failed running FTS notes search: {e}"))?;
        for r in rows {
            if let Ok(n) = r {
                out.push(n);
            }
        }
        Ok(out)
    })
}

fn sync_layout_json_file(conn: &Connection) -> Result<(), String> {
    let entries = load_layouts_on_conn(conn)?;
    if let Ok(path) = layout_json_path() {
        let serialized =
            serde_json::to_string_pretty(&entries).unwrap_or_else(|_| "[]".to_string());
        let _ = fs::write(path, serialized);
    }
    Ok(())
}

fn load_layouts_on_conn(conn: &Connection) -> Result<Vec<WidgetLayoutEntry>, String> {
    let mut out = Vec::new();
    let mut stmt = conn
        .prepare(
            "SELECT widget_id, x, y, width, height, visible, slot_zone, extra_json, updated_at
             FROM widget_layouts ORDER BY widget_id ASC",
        )
        .map_err(|e| format!("Failed preparing widget_layouts query: {e}"))?;
    let rows = stmt
        .query_map([], |row| {
            let extra_str: String = row.get(7)?;
            Ok(WidgetLayoutEntry {
                widget_id: row.get(0)?,
                x: row.get(1)?,
                y: row.get(2)?,
                width: row.get(3)?,
                height: row.get(4)?,
                visible: row.get::<_, i32>(5)? != 0,
                slot_zone: row.get(6)?,
                extra_json: serde_json::from_str(&extra_str).unwrap_or_else(|_| serde_json::json!({})),
                updated_at: row.get(8)?,
            })
        })
        .map_err(|e| format!("Failed reading widget_layouts: {e}"))?;
    for r in rows {
        if let Ok(item) = r {
            out.push(item);
        }
    }
    Ok(out)
}

fn reset_layouts_to_default_on_conn(conn: &mut Connection) -> Result<Vec<WidgetLayoutEntry>, String> {
    let defaults = default_widget_layouts();
    conn.execute("DELETE FROM widget_layouts", [])
        .map_err(|e| format!("Failed clearing widget_layouts: {e}"))?;
    for entry in &defaults {
        conn.execute(
            "INSERT INTO widget_layouts(widget_id, x, y, width, height, visible, slot_zone, extra_json, updated_at)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![
                entry.widget_id,
                entry.x,
                entry.y,
                entry.width,
                entry.height,
                i32::from(entry.visible),
                entry.slot_zone,
                entry.extra_json.to_string(),
                entry.updated_at
            ],
        )
        .map_err(|e| format!("Failed restoring widget layout: {e}"))?;
    }
    let _ = sync_layout_json_file(conn);
    Ok(defaults)
}

pub fn list_widget_layouts_db() -> Result<Vec<WidgetLayoutEntry>, String> {
    with_conn(|conn| load_layouts_on_conn(conn))
}

pub fn move_widget_layout_db(
    widget_id: &str,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    visible: Option<bool>,
    slot_zone: Option<&str>,
) -> Result<Vec<WidgetLayoutEntry>, String> {
    let now = now_epoch_ms();
    with_conn(|conn| {
        let mut all = load_layouts_on_conn(conn)?;
        if let Some(existing) = all.iter_mut().find(|w| w.widget_id == widget_id) {
            if let Some(nx) = x {
                existing.x = nx;
            }
            if let Some(ny) = y {
                existing.y = ny;
            }
            if let Some(nw) = width {
                existing.width = nw.max(120.0);
            }
            if let Some(nh) = height {
                existing.height = nh.max(80.0);
            }
            if let Some(v) = visible {
                existing.visible = v;
            }
            if let Some(sz) = slot_zone {
                existing.slot_zone = sz.to_string();
            }
            existing.updated_at = now;
            conn.execute(
                "UPDATE widget_layouts SET x = ?, y = ?, width = ?, height = ?, visible = ?, slot_zone = ?, updated_at = ?
                 WHERE widget_id = ?",
                params![
                    existing.x,
                    existing.y,
                    existing.width,
                    existing.height,
                    i32::from(existing.visible),
                    existing.slot_zone,
                    existing.updated_at,
                    existing.widget_id
                ],
            )
            .map_err(|e| format!("Failed updating widget layout: {e}"))?;
        } else {
            let entry = WidgetLayoutEntry {
                widget_id: widget_id.to_string(),
                x: x.unwrap_or(120.0),
                y: y.unwrap_or(120.0),
                width: width.unwrap_or(280.0).max(120.0),
                height: height.unwrap_or(200.0).max(80.0),
                visible: visible.unwrap_or(true),
                slot_zone: slot_zone.unwrap_or("desktop").to_string(),
                extra_json: serde_json::json!({}),
                updated_at: now,
            };
            conn.execute(
                "INSERT INTO widget_layouts(widget_id, x, y, width, height, visible, slot_zone, extra_json, updated_at)
                 VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
                params![
                    entry.widget_id,
                    entry.x,
                    entry.y,
                    entry.width,
                    entry.height,
                    i32::from(entry.visible),
                    entry.slot_zone,
                    "{}",
                    entry.updated_at
                ],
            )
            .map_err(|e| format!("Failed inserting widget layout: {e}"))?;
        }
        sync_layout_json_file(conn)?;
        load_layouts_on_conn(conn)
    })
}

pub fn switch_layout_preset_db(preset: &str) -> Result<Vec<WidgetLayoutEntry>, String> {
    let p = preset.trim().to_lowercase();
    with_conn(|conn| {
        if p == "default" || p == "reset" || p == "balanced" {
            return reset_layouts_to_default_on_conn(conn);
        }
        let entries = load_layouts_on_conn(conn)?;
        for entry in entries {
            let visible = match p.as_str() {
                "focus" | "minimal" => matches!(
                    entry.widget_id.as_str(),
                    "left-dock" | "sticky-notes" | "calendar" | "assistant" | "smartwatch-dock"
                ),
                "gaming" => matches!(entry.widget_id.as_str(), "left-dock" | "assistant"),
                _ => true,
            };
            conn.execute(
                "UPDATE widget_layouts SET visible = ?, updated_at = ? WHERE widget_id = ?",
                params![i32::from(visible), now_epoch_ms(), entry.widget_id],
            )
            .map_err(|e| format!("Failed applying layout preset: {e}"))?;
        }
        sync_layout_json_file(conn)?;
        load_layouts_on_conn(conn)
    })
}

pub fn list_space_docks_db() -> Result<Vec<SpaceDockWorkspace>, String> {
    with_conn(|conn| {
        let mut out = Vec::new();
        let mut stmt = conn
            .prepare(
                "SELECT id, sort_order, name, sites_json, focus_minutes, updated_at
                 FROM space_docks ORDER BY sort_order ASC, updated_at DESC",
            )
            .map_err(|e| format!("Failed preparing space_docks query: {e}"))?;
        let rows = stmt
            .query_map([], |row| {
                let sites_raw: String = row.get(3)?;
                let sites: Vec<SpaceDockSite> =
                    serde_json::from_str(&sites_raw).unwrap_or_default();
                Ok(SpaceDockWorkspace {
                    id: row.get(0)?,
                    sort_order: row.get(1)?,
                    name: row.get(2)?,
                    sites,
                    focus_minutes: row.get::<_, i64>(4)?.max(1) as u32,
                    updated_at: row.get(5)?,
                })
            })
            .map_err(|e| format!("Failed querying space_docks: {e}"))?;
        for r in rows {
            if let Ok(item) = r {
                out.push(item);
            }
        }
        Ok(out)
    })
}

pub fn upsert_space_dock_db(space: SpaceDockWorkspace) -> Result<Vec<SpaceDockWorkspace>, String> {
    let now = now_epoch_ms();
    let sites_json = serde_json::to_string(&space.sites).unwrap_or_else(|_| "[]".to_string());
    with_conn(|conn| {
        conn.execute(
            "INSERT INTO space_docks(id, sort_order, name, sites_json, focus_minutes, updated_at)
             VALUES(?, ?, ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               sort_order = excluded.sort_order,
               name = excluded.name,
               sites_json = excluded.sites_json,
               focus_minutes = excluded.focus_minutes,
               updated_at = excluded.updated_at",
            params![
                space.id,
                space.sort_order,
                space.name,
                sites_json,
                space.focus_minutes as i64,
                now
            ],
        )
        .map_err(|e| format!("Failed saving space_dock: {e}"))?;
        Ok(())
    })?;
    list_space_docks_db()
}

pub fn delete_space_dock_db(id: &str) -> Result<Vec<SpaceDockWorkspace>, String> {
    with_conn(|conn| {
        conn.execute("DELETE FROM space_docks WHERE id = ?", params![id])
            .map_err(|e| format!("Failed deleting space_dock: {e}"))?;
        Ok(())
    })?;
    list_space_docks_db()
}

fn write_widget_code_mirror(widget_id: &str, version: i32, html_code: &str) {
    if let Ok(base) = custom_widgets_dir() {
        let safe_id: String = widget_id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
            .collect();
        let wdir = base.join(safe_id);
        let _ = fs::create_dir_all(&wdir);
        let _ = fs::write(wdir.join(format!("v{version}.html")), html_code);
        let _ = fs::write(wdir.join("active.html"), html_code);
    }
}

pub fn list_custom_widgets_db() -> Result<Vec<CustomWidgetRecord>, String> {
    with_conn(|conn| {
        let mut widgets = Vec::new();
        {
            let mut stmt = conn
                .prepare(
                    "SELECT id, sort_order, title, allow_internet, active_version, is_enabled, slot_span, updated_at
                     FROM custom_widgets ORDER BY sort_order ASC, updated_at DESC",
                )
                .map_err(|e| format!("Failed preparing custom_widgets query: {e}"))?;
            let rows = stmt
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i32>(1)?,
                        row.get::<_, String>(2)?,
                        row.get::<_, i32>(3)? != 0,
                        row.get::<_, i32>(4)?,
                        row.get::<_, i32>(5)? != 0,
                        row.get::<_, i32>(6)? as u8,
                        row.get::<_, i64>(7)?,
                    ))
                })
                .map_err(|e| format!("Failed reading custom_widgets: {e}"))?;
            for r in rows {
                if let Ok(item) = r {
                    widgets.push(item);
                }
            }
        }

        let mut out = Vec::with_capacity(widgets.len());
        for (id, sort_order, title, allow_internet, active_version, is_enabled, slot_span, updated_at) in widgets {
            let mut versions = Vec::new();
            let mut stmt = conn
                .prepare(
                    "SELECT widget_id, version, html_code, prompt, created_at
                     FROM widget_versions WHERE widget_id = ? ORDER BY version DESC",
                )
                .map_err(|e| format!("Failed preparing widget_versions query: {e}"))?;
            let rows = stmt
                .query_map(params![id], |row| {
                    Ok(WidgetCodeVersion {
                        widget_id: row.get(0)?,
                        version: row.get(1)?,
                        html_code: row.get(2)?,
                        prompt: row.get(3)?,
                        created_at: row.get(4)?,
                    })
                })
                .map_err(|e| format!("Failed reading widget_versions: {e}"))?;
            for vr in rows {
                if let Ok(v) = vr {
                    versions.push(v);
                }
            }
            let html_code = versions
                .iter()
                .find(|v| v.version == active_version)
                .or_else(|| versions.first())
                .map(|v| v.html_code.clone())
                .unwrap_or_default();

            out.push(CustomWidgetRecord {
                id,
                sort_order,
                title,
                allow_internet,
                active_version,
                is_enabled,
                slot_span: slot_span.clamp(1, 2),
                updated_at,
                html_code,
                versions,
            });
        }
        Ok(out)
    })
}

pub fn save_custom_widget_db(
    id: &str,
    title: &str,
    html_code: &str,
    prompt: &str,
    slot_span: u8,
    allow_internet: bool,
) -> Result<Vec<CustomWidgetRecord>, String> {
    let now = now_epoch_ms();
    let span = slot_span.clamp(1, 2) as i32;
    let next_ver = with_conn(|conn| {
        let max_ver: i32 = conn
            .query_row(
                "SELECT COALESCE(MAX(version), 0) FROM widget_versions WHERE widget_id = ?",
                params![id],
                |r| r.get(0),
            )
            .unwrap_or(0);
        let ver = max_ver + 1;

        conn.execute(
            "INSERT INTO custom_widgets(id, sort_order, title, allow_internet, active_version, is_enabled, slot_span, updated_at)
             VALUES(?, (SELECT COALESCE(MAX(sort_order) + 1, 0) FROM custom_widgets), ?, ?, ?, 1, ?, ?)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               allow_internet = excluded.allow_internet,
               active_version = excluded.active_version,
               is_enabled = 1,
               slot_span = excluded.slot_span,
               updated_at = excluded.updated_at",
            params![id, title, i32::from(allow_internet), ver, span, now],
        )
        .map_err(|e| format!("Failed upserting custom widget: {e}"))?;

        conn.execute(
            "INSERT INTO widget_versions(widget_id, version, html_code, prompt, created_at) VALUES(?, ?, ?, ?, ?)",
            params![id, ver, html_code, prompt, now],
        )
        .map_err(|e| format!("Failed saving widget code version: {e}"))?;

        // Retain strictly the last 3 code versions per widget (Rollback Vault)
        let mut versions: Vec<i32> = Vec::new();
        {
            let mut stmt = conn
                .prepare("SELECT version FROM widget_versions WHERE widget_id = ? ORDER BY version DESC")
                .map_err(|e| format!("Failed querying versions for prune: {e}"))?;
            let rows = stmt
                .query_map(params![id], |r| r.get::<_, i32>(0))
                .map_err(|e| format!("Failed iterating versions: {e}"))?;
            for r in rows {
                if let Ok(v) = r {
                    versions.push(v);
                }
            }
        }
        if versions.len() > MAX_WIDGET_CODE_VERSIONS {
            for old_ver in &versions[MAX_WIDGET_CODE_VERSIONS..] {
                let _ = conn.execute(
                    "DELETE FROM widget_versions WHERE widget_id = ? AND version = ?",
                    params![id, old_ver],
                );
            }
        }
        Ok(ver)
    })?;

    write_widget_code_mirror(id, next_ver, html_code);
    list_custom_widgets_db()
}

pub fn rollback_custom_widget_db(id: &str, target_version: Option<i32>) -> Result<Vec<CustomWidgetRecord>, String> {
    with_conn(|conn| {
        let active_ver: i32 = conn
            .query_row(
                "SELECT active_version FROM custom_widgets WHERE id = ?",
                params![id],
                |r| r.get(0),
            )
            .map_err(|e| format!("Widget '{id}' not found: {e}"))?;

        let chosen_ver: Option<(i32, String)> = if let Some(tv) = target_version {
            conn.query_row(
                "SELECT version, html_code FROM widget_versions WHERE widget_id = ? AND version = ?",
                params![id, tv],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed finding target version: {e}"))?
        } else {
            conn.query_row(
                "SELECT version, html_code FROM widget_versions WHERE widget_id = ? AND version < ? ORDER BY version DESC LIMIT 1",
                params![id, active_ver],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|e| format!("Failed finding previous version: {e}"))?
        };

        let (ver, code) = chosen_ver.ok_or_else(|| "No older rollback version available (3-version vault)".to_string())?;
        conn.execute(
            "UPDATE custom_widgets SET active_version = ?, is_enabled = 1, updated_at = ? WHERE id = ?",
            params![ver, now_epoch_ms(), id],
        )
        .map_err(|e| format!("Failed rolling back custom widget: {e}"))?;
        write_widget_code_mirror(id, ver, &code);
        Ok(())
    })?;
    list_custom_widgets_db()
}

pub fn update_custom_widget_flags_db(
    id: &str,
    allow_internet: Option<bool>,
    is_enabled: Option<bool>,
    slot_span: Option<u8>,
) -> Result<Vec<CustomWidgetRecord>, String> {
    with_conn(|conn| {
        if let Some(ai) = allow_internet {
            conn.execute(
                "UPDATE custom_widgets SET allow_internet = ?, updated_at = ? WHERE id = ?",
                params![i32::from(ai), now_epoch_ms(), id],
            )
            .map_err(|e| format!("Failed updating allow_internet: {e}"))?;
        }
        if let Some(en) = is_enabled {
            conn.execute(
                "UPDATE custom_widgets SET is_enabled = ?, updated_at = ? WHERE id = ?",
                params![i32::from(en), now_epoch_ms(), id],
            )
            .map_err(|e| format!("Failed updating is_enabled: {e}"))?;
        }
        if let Some(span) = slot_span {
            conn.execute(
                "UPDATE custom_widgets SET slot_span = ?, updated_at = ? WHERE id = ?",
                params![span.clamp(1, 2) as i32, now_epoch_ms(), id],
            )
            .map_err(|e| format!("Failed updating slot_span: {e}"))?;
        }
        Ok(())
    })?;
    list_custom_widgets_db()
}

pub fn delete_custom_widget_db(id: &str) -> Result<Vec<CustomWidgetRecord>, String> {
    with_conn(|conn| {
        conn.execute("DELETE FROM widget_versions WHERE widget_id = ?", params![id])
            .map_err(|e| format!("Failed deleting widget versions: {e}"))?;
        conn.execute("DELETE FROM custom_widgets WHERE id = ?", params![id])
            .map_err(|e| format!("Failed deleting custom widget: {e}"))?;
        Ok(())
    })?;
    list_custom_widgets_db()
}

pub fn widget_storage_set_db(
    widget_id: &str,
    key: &str,
    value_json: &str,
) -> Result<(), String> {
    with_conn(|conn| {
        conn.execute(
            "INSERT INTO widget_storage(widget_id, key, value_json, updated_at) VALUES(?, ?, ?, ?)
             ON CONFLICT(widget_id, key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![widget_id, key, value_json, now_epoch_ms()],
        )
        .map_err(|e| format!("Failed saving widget_storage: {e}"))?;
        Ok(())
    })
}

pub fn widget_storage_get_all_db(widget_id: Option<&str>) -> Result<HashMap<String, HashMap<String, serde_json::Value>>, String> {
    with_conn(|conn| {
        let mut map: HashMap<String, HashMap<String, serde_json::Value>> = HashMap::new();
        if let Some(wid) = widget_id {
            let mut stmt = conn
                .prepare("SELECT widget_id, key, value_json FROM widget_storage WHERE widget_id = ?")
                .map_err(|e| format!("Failed preparing widget_storage query: {e}"))?;
            let rows = stmt
                .query_map(params![wid], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| format!("Failed querying widget_storage: {e}"))?;
            for row in rows.flatten() {
                let parsed = serde_json::from_str(&row.2).unwrap_or(serde_json::Value::String(row.2));
                map.entry(row.0).or_default().insert(row.1, parsed);
            }
        } else {
            let mut stmt = conn
                .prepare("SELECT widget_id, key, value_json FROM widget_storage")
                .map_err(|e| format!("Failed preparing widget_storage all query: {e}"))?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                    ))
                })
                .map_err(|e| format!("Failed querying all widget_storage: {e}"))?;
            for row in rows.flatten() {
                let parsed = serde_json::from_str(&row.2).unwrap_or(serde_json::Value::String(row.2));
                map.entry(row.0).or_default().insert(row.1, parsed);
            }
        }
        Ok(map)
    })
}

#[allow(dead_code)]
pub fn set_kv_json<T: Serialize>(key: &str, value: &T) -> Result<(), String> {
    let json = serde_json::to_string(value).map_err(|e| format!("Failed encoding kv '{key}': {e}"))?;
    with_conn(|conn| {
        conn.execute(
            "INSERT INTO kv_meta(key, value_json, updated_at) VALUES(?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
            params![key, json, now_epoch_ms()],
        )
        .map_err(|e| format!("Failed saving kv '{key}': {e}"))?;
        Ok(())
    })
}

#[allow(dead_code)]
pub fn get_kv_json<T: DeserializeOwned>(key: &str) -> Result<Option<T>, String> {
    with_conn(|conn| {
        let raw: Option<String> = conn
            .query_row(
                "SELECT value_json FROM kv_meta WHERE key = ?",
                params![key],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| format!("Failed reading kv '{key}': {e}"))?;
        Ok(raw.and_then(|s| serde_json::from_str::<T>(&s).ok()))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_test_conn() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite open");
        apply_schema(&conn).expect("schema applied");
        conn
    }

    #[test]
    fn migrates_legacy_state_and_searches_notes_fts() {
        let mut conn = temp_test_conn();
        seed_defaults_if_empty(&mut conn).expect("seed ok");

        let mut state = read_shell_state_on_conn(&mut conn).expect("read seeded state");
        assert!(!state.notes.is_empty());

        state.notes.push(StickyNote {
            id: "note-fts".to_string(),
            category_id: "work".to_string(),
            title: "RTX 3050 Optimization".to_string(),
            content: "Reserve 4GB VRAM and keep Whisper on CPU int8".to_string(),
            color: "sky".to_string(),
            is_pinned: true,
            is_popped_out: false,
            x: 100.0,
            y: 100.0,
            width: 260.0,
            height: 200.0,
            z_index: 5,
            updated_at: 2_000_000,
            images: Vec::new(),
        });
        write_shell_state_on_conn(&mut conn, &state).expect("write ok");

        let mut stmt = conn
            .prepare(
                "SELECT n.id FROM notes n JOIN notes_fts f ON n.rowid = f.rowid WHERE notes_fts MATCH '\"VRAM\"*'",
            )
            .expect("fts query prepares");
        let ids: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .expect("query executes")
            .flatten()
            .collect();
        assert_eq!(ids, vec!["note-fts".to_string()]);
    }

    #[test]
    fn double_crash_within_15s_triggers_safe_layout_mode() {
        let mut conn = temp_test_conn();
        seed_defaults_if_empty(&mut conn).expect("seed ok");

        let first = record_boot_on_conn(&mut conn, 100_000).expect("boot 1");
        assert!(!first.safe_layout_mode);

        let second = record_boot_on_conn(&mut conn, 104_000).expect("boot 2");
        assert!(!second.safe_layout_mode);

        // Two rapid unclean exits within 15s -> 3rd boot must enter Safe Layout Mode!
        let third = record_boot_on_conn(&mut conn, 108_000).expect("boot 3");
        assert!(third.safe_layout_mode);
        assert_eq!(third.recent_crash_count, 2);

        // Marking clean prevents subsequent safe-mode trigger past the crash window
        conn.execute("UPDATE boot_events SET clean_exit = 1", [])
            .expect("mark clean");
        let fourth = record_boot_on_conn(&mut conn, 200_000).expect("boot 4");
        assert!(!fourth.safe_layout_mode);
    }

    #[test]
    fn audit_logs_are_queryable_and_searchable() {
        let mut conn = temp_test_conn();
        let entry = ToolCallAuditEntry {
            id: "aud-1".to_string(),
            timestamp_ms: 1_764_500_000_000,
            turn_id: "turn-1".to_string(),
            tool_name: "clean_old_temp_files".to_string(),
            arguments: serde_json::json!({}),
            risk_tier: "safe_action".to_string(),
            verdict: "executed".to_string(),
            summary: "Cleaned 42 MB from user temp".to_string(),
            duration_ms: 19,
            source: "direct".to_string(),
        };
        let store = AssistantStore {
            config: AssistantConfig::default(),
            messages: vec![],
            tool_logs: vec![entry],
        };
        write_assistant_store_on_conn(&mut conn, &store).expect("write audit");

        let hits = query_audit_logs_on_conn(&mut conn, 10, Some("42 mb")).expect("search ok");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].tool_name, "clean_old_temp_files");
    }
}
