mod apps;
mod assistant;
mod db;
mod gmail;
mod guardrails;
mod media;
mod notifications;
mod state;
mod system;
mod updater;
mod voice;
mod widget_rag;
mod windows_mgr;

use apps::{
    extract_icon_data_url, hydrate_missing_icons, pick_application_dialog, scan_installed_apps,
    InstalledAppInfo, PickedAppInfo,
};
use assistant::{
    append_tool_audit_log, classify_tool_call, clear_assistant_history_store,
    export_phase8_training_jsonl, generate_sandboxed_widget_html, get_offline_widget_starter,
    get_runtime_status,
    load_assistant_store, pull_ollama_model_stream, read_hardware_vitals, run_coder_playground,
    run_groq_playground, run_hybrid_chat_turn, save_assistant_store, start_ollama_daemon,
    test_llm_connection, unload_loaded_models, AssistantConfig, AssistantRuntimeStatus,
    AssistantStore, ConnectionTestResult, GroqCoderResponse, HardwareVitals,
    OllamaHistoryMessage, OllamaTurnResponse, SafetyGateDecision, ToolCallAuditEntry,
    TrainingExportResult,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use db::{
    app_data_dir as app_state_dir, delete_custom_widget_db, delete_space_dock_db, init_boot_guard,
    list_custom_widgets_db, list_space_docks_db, list_widget_layouts_db, load_shell_state_db,
    mark_current_boot_clean, move_widget_layout_db, query_audit_logs_db, rollback_custom_widget_db,
    save_custom_widget_db, save_shell_state_db, search_notes_fts_db, set_safe_layout_mode,
    switch_layout_preset_db, update_custom_widget_flags_db, upsert_space_dock_db,
    widget_storage_get_all_db, widget_storage_set_db, CrashBootStatus, CustomWidgetRecord,
    SpaceDockWorkspace, WidgetLayoutEntry,
};
use gmail::{
    authorize_gmail_readonly, fetch_readonly_gmail_messages, summarize_emails_quarantined,
    GmailMessageSummary, GmailQuarantinedSummaryResult,
};
use guardrails::{
    clean_old_temp_files, detect_hardware_profile, inspect_fullscreen_state, safe_create_files,
    safe_search_files, trigger_panic_recovery, DetectedHardwareProfile, SafeCreateFileResult,
    SafeCreateFileSpec, SafeFileEntry, TempCleanResult,
};
use media::{dispatch_media_action, fetch_media_session, MediaSessionInfo};
use notifications::{
    clear_all_windows_notifications, dismiss_windows_notification, fetch_windows_notifications,
    NotificationsSnapshot,
};
use state::{default_note_categories, OverlayRect, ShellState, StickyNote};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::{Duration, Instant};
use system::{
    abort_power_countdown, connect_wifi_profile, fetch_system_status, get_power_countdown_status,
    list_paired_bluetooth_devices, perform_power_action, read_local_datetime,
    restore_normal_display_gamma, scan_wifi_networks, schedule_power_countdown,
    send_win_cast_shortcut, send_win_notifications_shortcut, set_master_volume,
    set_monitor_brightness, toggle_airplane_mode, toggle_bluetooth_radio, toggle_energy_saver,
    toggle_live_captions, toggle_master_mute, toggle_mobile_hotspot, toggle_night_light,
    toggle_wifi_radio, BluetoothDeviceItem, LocalDateTimeInfo, PowerCountdownStatus,
    SystemStatusInfo, WifiNetworkItem,
};
use updater::{
    check_latest_release, current_app_version, download_and_launch_installer, UpdateCheckResult,
};
use voice::{
    ensure_voice_sidecar_started, list_audio_input_devices, speak_tts_reply, stop_voice_sidecar,
    AudioInputDeviceInfo, VoiceListenerConfig, VoiceRuntime,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use windows_mgr::{
    close_hwnd, enumerate_background_processes, enumerate_open_windows, focus_or_toggle_hwnd,
    focus_window_strict_hwnd, rearm_keyboard_hook_if_needed, set_fullscreen_state_for_hook,
    start_keyboard_hook, stop_keyboard_hook, terminate_process_pid, tile_open_windows_on_monitor,
    toggle_show_desktop_windows, update_ptt_hotkey_runtime, BackgroundProcessInfo, OpenWindowInfo,
};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
use windows::{
    core::{w, PCWSTR},
    Win32::Foundation::{HWND, POINT},
    Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    },
    Win32::UI::Shell::ShellExecuteW,
    Win32::UI::WindowsAndMessaging::{
        FindWindowExW, FindWindowW, GetCursorPos, GetSystemMetrics, GetWindowLongPtrW, IsWindow,
        IsWindowVisible, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE,
        HWND_BOTTOM, HWND_TOPMOST, SM_CXSCREEN, SM_CYSCREEN, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, SW_SHOWNA, SW_SHOWNORMAL,
        WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX,
        WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    },
};

struct OverlayRuntime {
    boot_complete: AtomicBool,
    fullscreen_hidden: AtomicBool,
    native_taskbar_allowed: AtomicBool,
    shutting_down: AtomicBool,
    interactive_rects: Mutex<Vec<OverlayRect>>,
}

impl OverlayRuntime {
    fn new() -> Self {
        Self {
            boot_complete: AtomicBool::new(false),
            fullscreen_hidden: AtomicBool::new(false),
            native_taskbar_allowed: AtomicBool::new(false),
            shutting_down: AtomicBool::new(false),
            interactive_rects: Mutex::new(Vec::new()),
        }
    }
}

pub fn set_native_taskbar_visible(visible: bool) {
    #[cfg(target_os = "windows")]
    unsafe {
        let mut tray_handles: Vec<HWND> = Vec::new();
        for cls in [w!("Shell_TrayWnd"), w!("Shell_SecondaryTrayWnd")] {
            let mut prev = HWND::default();
            loop {
                let next = FindWindowExW(
                    None,
                    if prev.0.is_null() { None } else { Some(prev) },
                    cls,
                    None,
                );
                let Ok(hwnd) = next else {
                    break;
                };
                if hwnd.is_invalid() || hwnd.0.is_null() {
                    break;
                }
                tray_handles.push(hwnd);
                prev = hwnd;
            }
        }
        for hwnd in tray_handles {
            if visible {
                let _ = ShowWindow(hwnd, SW_SHOWNA);
                let _ = SetWindowPos(
                    hwnd,
                    Some(HWND_TOPMOST),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                );
            } else {
                let _ = ShowWindow(hwnd, SW_HIDE);
            }
        }
        if visible {
            if let Ok(primary) = FindWindowW(w!("Shell_TrayWnd"), None) {
                if !primary.is_invalid() && IsWindow(Some(primary)).as_bool() && !IsWindowVisible(primary).as_bool() {
                    let _ = ShowWindow(primary, SW_SHOW);
                    let _ = SetWindowPos(
                        primary,
                        Some(HWND_TOPMOST),
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW | SWP_FRAMECHANGED,
                    );
                }
            }
        }
    }
}

fn perform_graceful_quit(
    app: &tauri::AppHandle,
    runtime: &OverlayRuntime,
    voice: &Arc<VoiceRuntime>,
) {
    // Disarm the hit-test watchdog BEFORE restoring taskbar so its 24ms loop cannot re-hide it!
    runtime.shutting_down.store(true, Ordering::SeqCst);
    runtime.native_taskbar_allowed.store(true, Ordering::SeqCst);

    for label in ["shell-bar", "desktop-canvas"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.set_ignore_cursor_events(true);
            let _ = win.hide();
        }
    }

    voice.stop();
    stop_voice_sidecar();
    stop_keyboard_hook();
    restore_normal_display_gamma();
    set_native_taskbar_visible(true);
    thread::sleep(Duration::from_millis(45));
    set_native_taskbar_visible(true);
    mark_current_boot_clean();
    app.exit(0);
}

/// Strips Win32 titlebar/caption chrome cleanly and stretches the window to the
/// primary monitor bounds so transparent overlays never draw a white title bar.
#[cfg(target_os = "windows")]
fn configure_borderless_monitor_window(window: &WebviewWindow, on_top: bool) {
    let _ = window.set_decorations(false);
    let _ = window.set_shadow(false);

    let (mon_x, mon_y, mon_w, mon_h) = window
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            (pos.x, pos.y, size.width as i32, size.height as i32)
        })
        .unwrap_or_else(|| unsafe {
            (
                0,
                0,
                GetSystemMetrics(SM_CXSCREEN),
                GetSystemMetrics(SM_CYSCREEN),
            )
        });

    if let Ok(hwnd_raw) = window.hwnd() {
        unsafe {
            let hwnd = HWND(hwnd_raw.0);
            let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
            let stripped_style = (style
                & !(WS_CAPTION.0
                    | WS_THICKFRAME.0
                    | WS_MINIMIZEBOX.0
                    | WS_MAXIMIZEBOX.0
                    | WS_SYSMENU.0
                    | WS_BORDER.0
                    | WS_DLGFRAME.0))
                | WS_POPUP.0;
            SetWindowLongPtrW(hwnd, GWL_STYLE, stripped_style as isize);

            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, (ex_style | WS_EX_TOOLWINDOW.0) as isize);

            let z_order = if on_top { HWND_TOPMOST } else { HWND_BOTTOM };
            let _ = SetWindowPos(
                hwnd,
                Some(z_order),
                mon_x,
                mon_y,
                mon_w,
                mon_h,
                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[cfg(target_os = "windows")]
fn assert_window_bottom(window: &WebviewWindow) {
    if let Ok(hwnd_raw) = window.hwnd() {
        unsafe {
            let hwnd = HWND(hwnd_raw.0);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_BOTTOM),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

struct ShellCleanupGuard(Arc<VoiceRuntime>, Arc<OverlayRuntime>);
impl Drop for ShellCleanupGuard {
    fn drop(&mut self) {
        self.1.shutting_down.store(true, Ordering::SeqCst);
        self.1.native_taskbar_allowed.store(true, Ordering::SeqCst);
        self.0.stop();
        stop_voice_sidecar();
        stop_keyboard_hook();
        restore_normal_display_gamma();
        set_native_taskbar_visible(true);
        mark_current_boot_clean();
    }
}

#[cfg(target_os = "windows")]
fn assert_shell_bar_topmost(window: &WebviewWindow) {
    if let Ok(hwnd_raw) = window.hwnd() {
        unsafe {
            let hwnd = HWND(hwnd_raw.0);
            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[tauri::command]
fn launch_target(target: String) -> Result<(), String> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err("Target path or URL cannot be empty".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        let wide_op: Vec<u16> = "open\0".encode_utf16().collect();
        let wide_target: Vec<u16> = trimmed.encode_utf16().chain(std::iter::once(0)).collect();
        let res = unsafe {
            let com_init =
                CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            let exec_res = ShellExecuteW(
                None,
                PCWSTR(wide_op.as_ptr()),
                PCWSTR(wide_target.as_ptr()),
                None,
                None,
                SW_SHOWNORMAL,
            );
            if com_init.is_ok() {
                CoUninitialize();
            }
            exec_res
        };
        if (res.0 as isize) <= 32 {
            let explorer_try = Command::new("explorer.exe").arg(trimmed).spawn();
            if explorer_try.is_err() {
                Command::new("cmd")
                    .args(["/C", "start", "", trimmed])
                    .creation_flags(0x0800_0000)
                    .spawn()
                    .map_err(|e| format!("Failed launching '{trimmed}': {e}"))?;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = Command::new("xdg-open").arg(trimmed).spawn();
    }

    Ok(())
}

#[tauri::command]
fn set_overlay_clickthrough(window: WebviewWindow, ignore: bool) -> Result<(), String> {
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn set_overlay_interactive_rects(
    state: tauri::State<'_, Arc<OverlayRuntime>>,
    rects: Vec<OverlayRect>,
) {
    if let Ok(mut guard) = state.interactive_rects.lock() {
        *guard = rects;
    }
}

#[tauri::command]
fn is_boot_complete(state: tauri::State<'_, Arc<OverlayRuntime>>) -> bool {
    state.boot_complete.load(Ordering::Relaxed)
}

#[tauri::command]
fn signal_boot_first_frame(state: tauri::State<'_, Arc<OverlayRuntime>>) {
    state.native_taskbar_allowed.store(false, Ordering::SeqCst);
    set_native_taskbar_visible(false);
}

#[tauri::command]
fn restore_native_taskbar(app: tauri::AppHandle, state: tauri::State<'_, Arc<OverlayRuntime>>) {
    state.native_taskbar_allowed.store(true, Ordering::SeqCst);
    set_native_taskbar_visible(true);
    let _ = app.emit("milkyshell:native-taskbar-changed", true);
}

#[tauri::command]
fn set_native_taskbar_hidden_cmd(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<OverlayRuntime>>,
    hidden: bool,
) -> bool {
    let visible = !hidden;
    state.native_taskbar_allowed.store(visible, Ordering::SeqCst);
    set_native_taskbar_visible(visible);
    let _ = app.emit("milkyshell:native-taskbar-changed", visible);
    visible
}

#[tauri::command]
fn toggle_native_taskbar_cmd(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<OverlayRuntime>>,
) -> bool {
    let prev_visible = state.native_taskbar_allowed.load(Ordering::SeqCst);
    let next_visible = !prev_visible;
    state.native_taskbar_allowed.store(next_visible, Ordering::SeqCst);
    set_native_taskbar_visible(next_visible);
    let _ = app.emit("milkyshell:native-taskbar-changed", next_visible);
    next_visible
}

#[tauri::command]
fn quit_milkyshell(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, Arc<OverlayRuntime>>,
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
) {
    perform_graceful_quit(&app, runtime.inner(), voice.inner());
}

fn hydrate_shell_state_icons(state: &mut ShellState) {
    hydrate_missing_icons(&mut state.pinned_apps);
    hydrate_missing_icons(&mut state.left_dock_apps);
    hydrate_missing_icons(&mut state.mini_dock_apps);
    hydrate_missing_icons(&mut state.bottom_right_apps);
}

#[tauri::command]
fn load_shell_state() -> Result<ShellState, String> {
    let mut state = load_shell_state_db()?;
    if state.note_categories.is_empty() {
        state.note_categories = default_note_categories();
    }
    hydrate_shell_state_icons(&mut state);
    Ok(state)
}

#[tauri::command]
fn save_shell_state(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: ShellState,
) -> Result<(), String> {
    save_shell_state_db(&state)?;
    let other_window = if window.label() == "shell-bar" {
        "desktop-canvas"
    } else {
        "shell-bar"
    };
    let _ = app.emit_to(other_window, "milkyshell:state-updated", &state);
    Ok(())
}

#[tauri::command]
fn extract_exe_icon(target: String) -> Option<String> {
    extract_icon_data_url(&target)
}

#[tauri::command]
async fn pick_application_file(window: WebviewWindow) -> Result<Option<PickedAppInfo>, String> {
    #[cfg(target_os = "windows")]
    let owner_hwnd = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(target_os = "windows"))]
    let owner_hwnd: Option<isize> = None;

    tauri::async_runtime::spawn_blocking(move || pick_application_dialog(owner_hwnd))
        .await
        .map_err(|e| format!("File picker task error: {e}"))?
}

#[tauri::command]
async fn list_installed_apps() -> Result<Vec<InstalledAppInfo>, String> {
    tauri::async_runtime::spawn_blocking(scan_installed_apps)
        .await
        .map_err(|e| format!("Failed scanning installed apps: {e}"))
}

#[tauri::command]
async fn list_open_windows() -> Result<Vec<OpenWindowInfo>, String> {
    tauri::async_runtime::spawn_blocking(enumerate_open_windows)
        .await
        .map_err(|e| format!("Failed listing windows: {e}"))
}

#[tauri::command]
fn focus_or_toggle_window(hwnd: isize) -> Result<(), String> {
    focus_or_toggle_hwnd(hwnd)
}

#[tauri::command]
fn focus_window_strict(hwnd: isize) -> Result<(), String> {
    focus_window_strict_hwnd(hwnd)
}

#[tauri::command]
fn tile_open_windows(app: tauri::AppHandle, layout: String) -> Result<usize, String> {
    tile_open_windows_on_monitor(&app, &layout)
}

#[tauri::command]
fn close_window_by_hwnd(hwnd: isize) -> Result<(), String> {
    close_hwnd(hwnd)
}

#[tauri::command]
fn toggle_show_desktop() -> bool {
    toggle_show_desktop_windows()
}

#[tauri::command]
async fn list_background_processes() -> Result<Vec<BackgroundProcessInfo>, String> {
    tauri::async_runtime::spawn_blocking(enumerate_background_processes)
        .await
        .map_err(|e| format!("Failed listing background processes: {e}"))
}

#[tauri::command]
async fn terminate_background_process(pid: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || terminate_process_pid(pid))
        .await
        .map_err(|e| format!("Process termination error: {e}"))?
}

#[tauri::command]
fn get_autostart_enabled(app: tauri::AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn set_autostart_enabled(app: tauri::AppHandle, enabled: bool) -> Result<bool, String> {
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| format!("Failed enabling autostart: {e}"))?;
    } else {
        mgr.disable().map_err(|e| format!("Failed disabling autostart: {e}"))?;
    }
    Ok(mgr.is_enabled().unwrap_or(enabled))
}

#[tauri::command]
fn open_state_directory() -> Result<(), String> {
    let dir = app_state_dir()?;
    launch_target(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn get_media_session() -> Result<MediaSessionInfo, String> {
    tauri::async_runtime::spawn_blocking(fetch_media_session)
        .await
        .map_err(|e| format!("Failed fetching media session: {e}"))
}

#[tauri::command]
async fn media_control_action(action: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || dispatch_media_action(&action))
        .await
        .map_err(|e| format!("Media action error: {e}"))?
}

#[tauri::command]
async fn get_system_status() -> Result<SystemStatusInfo, String> {
    tauri::async_runtime::spawn_blocking(fetch_system_status)
        .await
        .map_err(|e| format!("System status error: {e}"))
}

#[tauri::command]
async fn set_system_volume(percent: u8) -> Result<u8, String> {
    tauri::async_runtime::spawn_blocking(move || set_master_volume(percent))
        .await
        .map_err(|e| format!("Volume control error: {e}"))?
}

#[tauri::command]
async fn toggle_system_mute() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_master_mute)
        .await
        .map_err(|e| format!("Mute toggle error: {e}"))?
}

#[tauri::command]
async fn toggle_bluetooth() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_bluetooth_radio)
        .await
        .map_err(|e| format!("Bluetooth toggle error: {e}"))?
}

#[tauri::command]
async fn toggle_wifi() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_wifi_radio)
        .await
        .map_err(|e| format!("Wi-Fi toggle error: {e}"))?
}

#[tauri::command]
async fn set_system_brightness(percent: u8) -> Result<u8, String> {
    tauri::async_runtime::spawn_blocking(move || set_monitor_brightness(percent))
        .await
        .map_err(|e| format!("Brightness control error: {e}"))?
}

#[tauri::command]
fn execute_power_action(action: String) -> Result<(), String> {
    perform_power_action(&action)
}

#[tauri::command]
fn trigger_cast_flyout() -> Result<(), String> {
    send_win_cast_shortcut()
}

#[tauri::command]
async fn scan_wifi_networks_cmd() -> Result<Vec<WifiNetworkItem>, String> {
    tauri::async_runtime::spawn_blocking(scan_wifi_networks)
        .await
        .map_err(|e| format!("Wi-Fi scan error: {e}"))
}

#[tauri::command]
async fn connect_wifi_network_cmd(ssid: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || connect_wifi_profile(&ssid))
        .await
        .map_err(|e| format!("Wi-Fi connect error: {e}"))?
}

#[tauri::command]
async fn list_bluetooth_devices_cmd() -> Result<Vec<BluetoothDeviceItem>, String> {
    tauri::async_runtime::spawn_blocking(list_paired_bluetooth_devices)
        .await
        .map_err(|e| format!("Bluetooth scan error: {e}"))
}

#[tauri::command]
async fn toggle_night_light_cmd() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_night_light)
        .await
        .map_err(|e| format!("Night light error: {e}"))?
}

#[tauri::command]
async fn toggle_mobile_hotspot_cmd() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_mobile_hotspot)
        .await
        .map_err(|e| format!("Hotspot error: {e}"))?
}

#[tauri::command]
async fn toggle_energy_saver_cmd() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_energy_saver)
        .await
        .map_err(|e| format!("Energy saver error: {e}"))?
}

#[tauri::command]
async fn toggle_airplane_mode_cmd() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_airplane_mode)
        .await
        .map_err(|e| format!("Airplane mode error: {e}"))?
}

#[tauri::command]
async fn toggle_live_captions_cmd() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(toggle_live_captions)
        .await
        .map_err(|e| format!("Live captions error: {e}"))?
}

#[tauri::command]
async fn get_windows_notifications_cmd(
    request_access: bool,
) -> Result<NotificationsSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || fetch_windows_notifications(request_access))
        .await
        .map_err(|e| format!("Notification listener error: {e}"))
}

#[tauri::command]
async fn dismiss_windows_notification_cmd(id: u32) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || dismiss_windows_notification(id))
        .await
        .map_err(|e| format!("Dismiss notification error: {e}"))?
}

#[tauri::command]
async fn clear_windows_notifications_cmd() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(clear_all_windows_notifications)
        .await
        .map_err(|e| format!("Clear notifications error: {e}"))?
}

#[tauri::command]
fn open_win_notifications_cmd() -> Result<(), String> {
    send_win_notifications_shortcut()
}

#[tauri::command]
fn save_custom_wallpaper(base64_data: String, mime_type: String) -> Result<String, String> {
    let dir = app_state_dir()?.join("wallpapers");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating wallpaper dir: {e}"))?;
    }

    let ext = match mime_type.to_lowercase().as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        _ => "jpg",
    };

    let clean_b64 = base64_data
        .split_once(',')
        .map(|(_, payload)| payload)
        .unwrap_or(&base64_data);
    let bytes = BASE64
        .decode(clean_b64)
        .map_err(|e| format!("Invalid wallpaper image data: {e}"))?;

    let target_path = dir.join(format!("custom_wallpaper.{ext}"));
    fs::write(&target_path, bytes).map_err(|e| format!("Failed saving wallpaper file: {e}"))?;
    Ok(target_path.to_string_lossy().to_string())
}

#[tauri::command]
fn load_wallpaper_data_url(path: String) -> Result<String, String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("Custom wallpaper file no longer exists".to_string());
    }
    let bytes = fs::read(&p).map_err(|e| format!("Failed reading wallpaper file: {e}"))?;
    let mime = match p
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        _ => "image/jpeg",
    };
    Ok(format!("data:{mime};base64,{}", BASE64.encode(bytes)))
}

#[tauri::command]
fn emit_boot_complete(
    app: tauri::AppHandle,
    state: tauri::State<'_, Arc<OverlayRuntime>>,
) -> Result<(), String> {
    state.boot_complete.store(true, Ordering::Relaxed);
    app.emit("milkyshell:boot-complete", true)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_assistant_store_cmd() -> Result<AssistantStore, String> {
    load_assistant_store()
}

#[tauri::command]
fn save_assistant_store_cmd(store: AssistantStore) -> Result<(), String> {
    save_assistant_store(store)
}

#[tauri::command]
fn append_assistant_audit_cmd(entry: ToolCallAuditEntry) -> Result<(), String> {
    append_tool_audit_log(entry)
}

#[tauri::command]
fn clear_assistant_history_cmd() -> Result<AssistantStore, String> {
    clear_assistant_history_store()
}

#[tauri::command]
fn classify_assistant_tool_cmd(
    tool_name: String,
    arguments: serde_json::Value,
    config: AssistantConfig,
) -> SafetyGateDecision {
    classify_tool_call(&tool_name, &arguments, &config)
}

#[tauri::command]
async fn get_assistant_runtime_status_cmd(
    config: AssistantConfig,
) -> Result<AssistantRuntimeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || get_runtime_status(&config))
        .await
        .map_err(|e| format!("Assistant runtime check error: {e}"))
}

#[tauri::command]
async fn get_hardware_vitals_cmd() -> Result<HardwareVitals, String> {
    tauri::async_runtime::spawn_blocking(read_hardware_vitals)
        .await
        .map_err(|e| format!("Hardware vitals error: {e}"))
}

#[tauri::command]
async fn start_ollama_service_cmd(base_url: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || start_ollama_daemon(&base_url))
        .await
        .map_err(|e| format!("Start Ollama task error: {e}"))?
}

#[tauri::command]
async fn unload_ollama_models_cmd(config: AssistantConfig) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || unload_loaded_models(&config))
        .await
        .map_err(|e| format!("Unload Ollama task error: {e}"))?
}

#[tauri::command]
async fn pull_ollama_model_cmd(
    app: tauri::AppHandle,
    base_url: String,
    model: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || pull_ollama_model_stream(&app, &base_url, &model))
        .await
        .map_err(|e| format!("Pull model task error: {e}"))?
}

#[tauri::command]
async fn assistant_ollama_chat_cmd(
    app: tauri::AppHandle,
    config: AssistantConfig,
    history: Vec<OllamaHistoryMessage>,
    tools_schema: Vec<serde_json::Value>,
    system_context: String,
    turn_id: String,
    quarantine_no_tools: Option<bool>,
) -> Result<OllamaTurnResponse, String> {
    let quarantine = quarantine_no_tools.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        run_hybrid_chat_turn(
            &app,
            &config,
            history,
            tools_schema,
            system_context,
            turn_id,
            quarantine,
        )
    })
    .await
    .map_err(|e| format!("Assistant chat task error: {e}"))?
}

#[tauri::command]
fn get_crash_boot_status_cmd() -> CrashBootStatus {
    db::current_boot_status()
}

#[tauri::command]
fn exit_safe_layout_mode_cmd() -> CrashBootStatus {
    set_safe_layout_mode(false);
    db::current_boot_status()
}

#[tauri::command]
fn trigger_panic_recovery_cmd(
    app: tauri::AppHandle,
    runtime: tauri::State<'_, Arc<OverlayRuntime>>,
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
) {
    runtime.shutting_down.store(true, Ordering::SeqCst);
    runtime.native_taskbar_allowed.store(true, Ordering::SeqCst);
    let cfg = load_assistant_store().ok().map(|s| s.config);
    trigger_panic_recovery(&app, voice.inner(), cfg);
}

#[tauri::command]
async fn detect_hardware_profile_cmd() -> Result<DetectedHardwareProfile, String> {
    tauri::async_runtime::spawn_blocking(detect_hardware_profile)
        .await
        .map_err(|e| format!("Hardware detect error: {e}"))
}

#[tauri::command]
async fn test_llm_connection_cmd(
    provider: String,
    base_url: String,
    model: String,
    api_key: Option<String>,
) -> Result<ConnectionTestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        test_llm_connection(&provider, &base_url, &model, api_key.as_deref())
    })
    .await
    .map_err(|e| format!("Connection test error: {e}"))
}

#[tauri::command]
async fn run_groq_playground_cmd(
    config: AssistantConfig,
    prompt: String,
) -> Result<GroqCoderResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_groq_playground(&config, &prompt))
        .await
        .map_err(|e| format!("Groq playground task error: {e}"))?
}

#[tauri::command]
async fn run_coder_playground_cmd(
    config: AssistantConfig,
    prompt: String,
) -> Result<GroqCoderResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_coder_playground(&config, &prompt))
        .await
        .map_err(|e| format!("Coder playground task error: {e}"))?
}

#[tauri::command]
async fn schedule_power_countdown_cmd(
    kind: String,
    seconds: u64,
    force: bool,
) -> Result<PowerCountdownStatus, String> {
    tauri::async_runtime::spawn_blocking(move || schedule_power_countdown(&kind, seconds, force))
        .await
        .map_err(|e| format!("Power schedule task error: {e}"))?
}

#[tauri::command]
async fn abort_power_countdown_cmd() -> Result<PowerCountdownStatus, String> {
    tauri::async_runtime::spawn_blocking(abort_power_countdown)
        .await
        .map_err(|e| format!("Power abort task error: {e}"))?
}

#[tauri::command]
fn get_power_countdown_status_cmd() -> PowerCountdownStatus {
    get_power_countdown_status()
}

#[tauri::command]
fn search_notes_fts_cmd(query: String, limit: Option<usize>) -> Result<Vec<StickyNote>, String> {
    search_notes_fts_db(&query, limit.unwrap_or(20))
}

#[tauri::command]
fn query_audit_logs_cmd(
    limit: Option<usize>,
    search: Option<String>,
) -> Result<Vec<ToolCallAuditEntry>, String> {
    query_audit_logs_db(limit.unwrap_or(150), search.as_deref())
}

#[tauri::command]
fn load_widget_layouts_cmd() -> Result<Vec<WidgetLayoutEntry>, String> {
    list_widget_layouts_db()
}

#[tauri::command]
fn move_widget_layout_cmd(
    app: tauri::AppHandle,
    widget_id: String,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    visible: Option<bool>,
    slot_zone: Option<String>,
) -> Result<Vec<WidgetLayoutEntry>, String> {
    let updated = move_widget_layout_db(
        &widget_id,
        x,
        y,
        width,
        height,
        visible,
        slot_zone.as_deref(),
    )?;
    let _ = app.emit_to("desktop-canvas", "milkyshell:layouts-updated", &updated);
    Ok(updated)
}

#[tauri::command]
fn switch_layout_preset_cmd(
    app: tauri::AppHandle,
    preset: String,
) -> Result<Vec<WidgetLayoutEntry>, String> {
    let updated = switch_layout_preset_db(&preset)?;
    let _ = app.emit_to("desktop-canvas", "milkyshell:layouts-updated", &updated);
    Ok(updated)
}

#[tauri::command]
async fn speak_assistant_reply_cmd(
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
    sidecar_url: String,
    text: String,
    voice_model: String,
) -> Result<String, String> {
    voice.set_tts_speaking(true);
    let res = tauri::async_runtime::spawn_blocking(move || {
        speak_tts_reply(&sidecar_url, &text, &voice_model)
    })
    .await
    .map_err(|e| format!("TTS task error: {e}"));
    voice.set_tts_speaking(false);
    res?
}

#[tauri::command]
fn sync_ptt_hotkey_cmd(spec: String, behavior: String, allow_fullscreen_pill: bool) {
    update_ptt_hotkey_runtime(&spec, &behavior, allow_fullscreen_pill);
}

#[tauri::command]
async fn safe_search_files_cmd(
    query: String,
    folder: Option<String>,
    custom_roots: Option<Vec<String>>,
    limit: Option<usize>,
) -> Result<Vec<SafeFileEntry>, String> {
    let roots = custom_roots.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        safe_search_files(&query, folder.as_deref(), &roots, limit.unwrap_or(20))
    })
    .await
    .map_err(|e| format!("Safe search error: {e}"))?
}

#[tauri::command]
async fn safe_create_files_cmd(
    specs: Vec<SafeCreateFileSpec>,
    custom_roots: Option<Vec<String>>,
) -> Result<SafeCreateFileResult, String> {
    let roots = custom_roots.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || safe_create_files(specs, &roots))
        .await
        .map_err(|e| format!("Safe create file error: {e}"))?
}

#[tauri::command]
async fn clean_old_temp_files_cmd() -> Result<TempCleanResult, String> {
    tauri::async_runtime::spawn_blocking(clean_old_temp_files)
        .await
        .map_err(|e| format!("Temp clean error: {e}"))?
}

#[tauri::command]
fn list_space_docks_cmd() -> Result<Vec<SpaceDockWorkspace>, String> {
    list_space_docks_db()
}

#[tauri::command]
fn upsert_space_dock_cmd(space: SpaceDockWorkspace) -> Result<Vec<SpaceDockWorkspace>, String> {
    upsert_space_dock_db(space)
}

#[tauri::command]
fn delete_space_dock_cmd(id: String) -> Result<Vec<SpaceDockWorkspace>, String> {
    delete_space_dock_db(&id)
}

#[tauri::command]
async fn authorize_gmail_cmd(client_id: String) -> Result<(String, Option<String>), String> {
    tauri::async_runtime::spawn_blocking(move || authorize_gmail_readonly(&client_id))
        .await
        .map_err(|e| format!("Gmail OAuth task error: {e}"))?
}

#[tauri::command]
async fn fetch_gmail_messages_cmd(
    access_token: String,
    max_results: Option<usize>,
) -> Result<Vec<GmailMessageSummary>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fetch_readonly_gmail_messages(&access_token, max_results.unwrap_or(8))
    })
    .await
    .map_err(|e| format!("Gmail fetch error: {e}"))?
}

#[tauri::command]
async fn summarize_gmail_quarantined_cmd(
    app: tauri::AppHandle,
    config: AssistantConfig,
    emails: Vec<GmailMessageSummary>,
    turn_id: String,
) -> Result<GmailQuarantinedSummaryResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        summarize_emails_quarantined(&app, &config, &emails, turn_id)
    })
    .await
    .map_err(|e| format!("Gmail summarize error: {e}"))?
}

#[tauri::command]
fn list_custom_widgets_cmd() -> Result<Vec<CustomWidgetRecord>, String> {
    list_custom_widgets_db()
}

#[tauri::command]
fn get_offline_widget_starter_cmd(
    prompt: String,
    template_hint: Option<String>,
) -> GroqCoderResponse {
    get_offline_widget_starter(&prompt, template_hint.as_deref())
}

#[tauri::command]
async fn generate_widget_html_cmd(
    config: AssistantConfig,
    prompt: String,
    existing_html: Option<String>,
    slot_span: Option<u8>,
    template_hint: Option<String>,
) -> Result<GroqCoderResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        generate_sandboxed_widget_html(
            &config,
            &prompt,
            existing_html.as_deref(),
            slot_span.unwrap_or(1),
            template_hint.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Widget generator error: {e}"))?
}

#[tauri::command]
fn save_custom_widget_cmd(
    id: String,
    title: String,
    html_code: String,
    prompt: String,
    slot_span: Option<u8>,
    allow_internet: Option<bool>,
) -> Result<Vec<CustomWidgetRecord>, String> {
    save_custom_widget_db(
        &id,
        &title,
        &html_code,
        &prompt,
        slot_span.unwrap_or(1),
        allow_internet.unwrap_or(false),
    )
}

#[tauri::command]
fn rollback_custom_widget_cmd(
    id: String,
    target_version: Option<i32>,
) -> Result<Vec<CustomWidgetRecord>, String> {
    rollback_custom_widget_db(&id, target_version)
}

#[tauri::command]
fn update_custom_widget_flags_cmd(
    id: String,
    allow_internet: Option<bool>,
    is_enabled: Option<bool>,
    slot_span: Option<u8>,
) -> Result<Vec<CustomWidgetRecord>, String> {
    update_custom_widget_flags_db(&id, allow_internet, is_enabled, slot_span)
}

#[tauri::command]
fn delete_custom_widget_cmd(id: String) -> Result<Vec<CustomWidgetRecord>, String> {
    delete_custom_widget_db(&id)
}

#[tauri::command]
fn widget_storage_get_all_cmd(
    widget_id: Option<String>,
) -> Result<HashMap<String, HashMap<String, serde_json::Value>>, String> {
    widget_storage_get_all_db(widget_id.as_deref())
}

#[tauri::command]
fn widget_storage_set_cmd(
    widget_id: String,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    let json = serde_json::to_string(&value).map_err(|e| format!("Invalid storage value: {e}"))?;
    widget_storage_set_db(&widget_id, &key, &json)
}

#[tauri::command]
fn export_assistant_training_cmd() -> Result<TrainingExportResult, String> {
    export_phase8_training_jsonl()
}

#[tauri::command]
fn get_local_datetime() -> LocalDateTimeInfo {
    read_local_datetime()
}

#[tauri::command]
async fn list_audio_inputs_cmd() -> Result<Vec<AudioInputDeviceInfo>, String> {
    tauri::async_runtime::spawn_blocking(list_audio_input_devices)
        .await
        .map_err(|e| format!("Audio enumeration error: {e}"))
}

#[tauri::command]
fn configure_voice_listener_cmd(
    app: tauri::AppHandle,
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
    config: VoiceListenerConfig,
) {
    voice.inner().configure(&app, config);
}

#[tauri::command]
fn set_voice_ptt_cmd(
    app: tauri::AppHandle,
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
    active: bool,
) {
    voice.inner().set_ptt(&app, active);
}

#[tauri::command]
fn set_voice_tts_speaking_cmd(voice: tauri::State<'_, Arc<VoiceRuntime>>, speaking: bool) {
    voice.set_tts_speaking(speaking);
}

#[tauri::command]
fn get_app_version_cmd() -> String {
    current_app_version()
}

#[tauri::command]
async fn check_for_app_update_cmd() -> Result<UpdateCheckResult, String> {
    tauri::async_runtime::spawn_blocking(check_latest_release)
        .await
        .map_err(|e| format!("Update check error: {e}"))
}

#[tauri::command]
async fn download_and_install_update_cmd(
    app: tauri::AppHandle,
    voice: tauri::State<'_, Arc<VoiceRuntime>>,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    let msg = tauri::async_runtime::spawn_blocking(move || {
        download_and_launch_installer(&download_url, &asset_name)
    })
    .await
    .map_err(|e| format!("Update download task error: {e}"))??;

    voice.stop();
    stop_voice_sidecar();
    stop_keyboard_hook();
    restore_normal_display_gamma();
    set_native_taskbar_visible(true);
    mark_current_boot_clean();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(650));
        app.exit(0);
    });
    Ok(msg)
}

fn reload_shell_windows(app: &tauri::AppHandle, runtime: &OverlayRuntime) {
    runtime.boot_complete.store(false, Ordering::Relaxed);
    if let Ok(mut guard) = runtime.interactive_rects.lock() {
        guard.clear();
    }
    for label in ["desktop-canvas", "shell-bar"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.eval("window.location.reload()");
        }
    }
}

#[cfg(target_os = "windows")]
fn start_overlay_hit_test_loop(
    app: tauri::AppHandle,
    runtime: Arc<OverlayRuntime>,
    voice: Arc<VoiceRuntime>,
) {
    thread::spawn(move || {
        let own_pid = std::process::id();
        let mut currently_ignoring = true;
        let mut last_guard_check = Instant::now() - Duration::from_secs(2);
        let mut last_hook_check = Instant::now();
        let mut was_boot_done = false;
        let mut was_exclusive = false;
        let mut was_covering = false;
        let mut was_hidden = false;
        let mut last_peek = false;
        let mut fullscreen_unload_done = false;

        loop {
            thread::sleep(Duration::from_millis(24));

            if runtime.shutting_down.load(Ordering::SeqCst) {
                break;
            }

            let Some(shell_win) = app.get_webview_window("shell-bar") else {
                break;
            };

            let boot_done = runtime.boot_complete.load(Ordering::Relaxed);
            if !boot_done {
                if !currently_ignoring {
                    let _ = shell_win.set_ignore_cursor_events(true);
                    currently_ignoring = true;
                }
                continue;
            }

            let just_booted = !was_boot_done;
            if just_booted {
                was_boot_done = true;
                assert_shell_bar_topmost(&shell_win);
            }

            let mut pt = POINT { x: 0, y: 0 };
            let got_pos = unsafe { GetCursorPos(&mut pt).is_ok() };
            let scale = shell_win.scale_factor().unwrap_or(1.0);
            let origin = shell_win
                .outer_position()
                .map(|p| (p.x as f64, p.y as f64))
                .unwrap_or((0.0, 0.0));
            let win_size_h = shell_win
                .outer_size()
                .map(|s| s.height as f64)
                .unwrap_or(1080.0);
            let bottom_edge_peek =
                got_pos && (pt.y as f64) >= (origin.1 + win_size_h - (6.0 * scale));

            if just_booted || last_guard_check.elapsed() >= Duration::from_millis(280) {
                last_guard_check = Instant::now();
                let mut guard_ev = inspect_fullscreen_state(own_pid);
                set_fullscreen_state_for_hook(guard_ev.is_exclusive_fullscreen);

                if guard_ev.is_exclusive_fullscreen && !fullscreen_unload_done {
                    fullscreen_unload_done = true;
                    guard_ev.unload_triggered = true;
                    if let Ok(store) = load_assistant_store() {
                        let cfg = store.config;
                        thread::spawn(move || {
                            let _ = unload_loaded_models(&cfg);
                        });
                    }
                } else if !guard_ev.is_exclusive_fullscreen {
                    fullscreen_unload_done = false;
                }

                let allow_peek = guard_ev.quns_state != "d3d_fullscreen";
                let should_hide = guard_ev.is_exclusive_fullscreen && !(bottom_edge_peek && allow_peek);

                let state_changed = just_booted
                    || guard_ev.is_exclusive_fullscreen != was_exclusive
                    || guard_ev.is_covering_dock != was_covering
                    || bottom_edge_peek != last_peek
                    || should_hide != was_hidden;
                if state_changed {
                    let exited_hidden = was_hidden && !should_hide;
                    was_exclusive = guard_ev.is_exclusive_fullscreen;
                    was_covering = guard_ev.is_covering_dock;
                    last_peek = bottom_edge_peek;
                    was_hidden = should_hide;
                    runtime.fullscreen_hidden.store(should_hide, Ordering::SeqCst);
                    if exited_hidden || !should_hide {
                        assert_shell_bar_topmost(&shell_win);
                    }
                    let _ = app.emit_to("shell-bar", "milkyshell:fullscreen-guard", &guard_ev);
                    let _ = app.emit_to("desktop-canvas", "milkyshell:fullscreen-guard", &guard_ev);
                    let _ = app.emit_to("shell-bar", "milkyshell:dock-edge-peek", bottom_edge_peek);
                }
            }

            if last_hook_check.elapsed() >= Duration::from_secs(2) {
                last_hook_check = Instant::now();
                rearm_keyboard_hook_if_needed(&app, &voice);
            }

            // Re-hide Windows native taskbar cleanly if Explorer popped it back up while MilkyShell owns the dock
            if !runtime.shutting_down.load(Ordering::SeqCst)
                && !runtime.native_taskbar_allowed.load(Ordering::Relaxed)
            {
                if let Ok(tray_hwnd) = unsafe { FindWindowW(w!("Shell_TrayWnd"), None) } {
                    if !tray_hwnd.is_invalid()
                        && unsafe { IsWindowVisible(tray_hwnd).as_bool() }
                    {
                        set_native_taskbar_visible(false);
                    }
                }
            }

            if runtime.fullscreen_hidden.load(Ordering::Relaxed) {
                if !currently_ignoring {
                    let _ = shell_win.set_ignore_cursor_events(true);
                    currently_ignoring = true;
                }
                continue;
            }

            let rects = match runtime.interactive_rects.lock() {
                Ok(guard) => guard.clone(),
                Err(_) => Vec::new(),
            };

            if rects.is_empty() {
                if !currently_ignoring {
                    let _ = shell_win.set_ignore_cursor_events(true);
                    currently_ignoring = true;
                }
                continue;
            }

            if !got_pos {
                continue;
            }

            let px = pt.x as f64;
            let py = pt.y as f64;
            let pad = 4.0 * scale;

            let inside = rects.iter().any(|r| {
                let left = origin.0 + r.x * scale - pad;
                let top = origin.1 + r.y * scale - pad;
                let right = origin.0 + (r.x + r.width) * scale + pad;
                let bottom = origin.1 + (r.y + r.height) * scale + pad;
                px >= left && px <= right && py >= top && py <= bottom
            });

            let should_ignore = !inside;
            if should_ignore != currently_ignoring
                && shell_win.set_ignore_cursor_events(should_ignore).is_ok()
            {
                currently_ignoring = should_ignore;
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::env::set_var(
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "--force-low-power-gpu",
    );

    let default_panic = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        stop_voice_sidecar();
        stop_keyboard_hook();
        restore_normal_display_gamma();
        set_native_taskbar_visible(true);
        default_panic(info);
    }));

    let _boot_status = init_boot_guard();
    let mut initial_sidecar_url = "http://127.0.0.1:8765".to_string();
    if let Ok(store) = load_assistant_store() {
        initial_sidecar_url = store.config.voice_sidecar_url.clone();
        update_ptt_hotkey_runtime(
            &store.config.ptt_hotkey,
            &store.config.ptt_behavior,
            store.config.allow_fullscreen_ptt_pill,
        );
    }
    thread::spawn(move || {
        let _ = ensure_voice_sidecar_started(&initial_sidecar_url);
    });
    thread::spawn(|| {
        thread::sleep(Duration::from_secs(16));
        mark_current_boot_clean();
    });

    let voice_runtime = Arc::new(VoiceRuntime::new());
    let runtime = Arc::new(OverlayRuntime::new());
    let _guard = ShellCleanupGuard(Arc::clone(&voice_runtime), Arc::clone(&runtime));
    let runtime_for_setup = Arc::clone(&runtime);
    let runtime_for_quit = Arc::clone(&runtime);
    let runtime_for_tray_quit = Arc::clone(&runtime);
    let runtime_for_panic = Arc::clone(&runtime);
    let runtime_for_destroy = Arc::clone(&runtime);
    let voice_for_loop = Arc::clone(&voice_runtime);
    let voice_for_hook = Arc::clone(&voice_runtime);
    let voice_for_panic = Arc::clone(&voice_runtime);
    let voice_for_tray = Arc::clone(&voice_runtime);
    let voice_for_shortcut = Arc::clone(&voice_runtime);
    let voice_for_boot = Arc::clone(&voice_runtime);
    let voice_for_destroy = Arc::clone(&voice_runtime);

    tauri::Builder::default()
        .manage(runtime)
        .manage(voice_runtime)
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| {}))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec![]),
        ))
        .setup(move |app| {
            if let Some(shell_win) = app.get_webview_window("shell-bar") {
                #[cfg(target_os = "windows")]
                configure_borderless_monitor_window(&shell_win, true);
                let _ = shell_win.set_ignore_cursor_events(true);
            }

            #[cfg(target_os = "windows")]
            start_overlay_hit_test_loop(
                app.handle().clone(),
                Arc::clone(&runtime_for_setup),
                Arc::clone(&voice_for_loop),
            );

            if let Some(canvas_win) = app.get_webview_window("desktop-canvas") {
                #[cfg(target_os = "windows")]
                configure_borderless_monitor_window(&canvas_win, false);

                let canvas_handle = canvas_win.clone();
                let runtime_for_canvas = Arc::clone(&runtime_for_setup);
                canvas_win.on_window_event(move |event| match event {
                    WindowEvent::Resized(_) | WindowEvent::Moved(_) => {
                        if canvas_handle.is_minimized().unwrap_or(false) {
                            let _ = canvas_handle.unminimize();
                        }
                        #[cfg(target_os = "windows")]
                        assert_window_bottom(&canvas_handle);
                    }
                    WindowEvent::Focused(true) => {
                        if runtime_for_canvas.boot_complete.load(Ordering::Relaxed) {
                            #[cfg(target_os = "windows")]
                            assert_window_bottom(&canvas_handle);
                        }
                    }
                    WindowEvent::Focused(false) => {
                        #[cfg(target_os = "windows")]
                        assert_window_bottom(&canvas_handle);
                    }
                    _ => {}
                });
            }

            let reload_item =
                MenuItem::with_id(app, "reload", "Reload MilkyShell", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(
                app,
                "quit",
                "Restore Windows Taskbar & Quit",
                true,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&reload_item, &quit_item])?;

            let runtime_for_tray = Arc::clone(&runtime_for_setup);
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("MilkyShell (Ctrl+Alt+Shift+Esc Panic / Ctrl+Alt+Q Quit)")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "reload" => reload_shell_windows(app, &runtime_for_tray),
                    "quit" => {
                        perform_graceful_quit(app, &runtime_for_tray_quit, &voice_for_tray);
                    }
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            let quit_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyQ);
            let panic_shortcut = Shortcut::new(
                Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SHIFT),
                Code::Escape,
            );
            let reload_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyR);
            let switcher_shortcut =
                Shortcut::new(Some(Modifiers::ALT), Code::Backquote);

            let _ = app
                .global_shortcut()
                .on_shortcut(quit_shortcut, move |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        perform_graceful_quit(app, &runtime_for_quit, &voice_for_shortcut);
                    }
                });

            let _ = app
                .global_shortcut()
                .on_shortcut(panic_shortcut, move |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        runtime_for_panic.shutting_down.store(true, Ordering::SeqCst);
                        runtime_for_panic
                            .native_taskbar_allowed
                            .store(true, Ordering::SeqCst);
                        let cfg = load_assistant_store().ok().map(|s| s.config);
                        trigger_panic_recovery(app, &voice_for_panic, cfg);
                    }
                });

            let runtime_for_reload = Arc::clone(&runtime_for_setup);
            let _ = app
                .global_shortcut()
                .on_shortcut(reload_shortcut, move |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        reload_shell_windows(app, &runtime_for_reload);
                    }
                });

            let _ = app
                .global_shortcut()
                .on_shortcut(switcher_shortcut, |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = app.emit_to("shell-bar", "milkyshell:toggle-switcher", true);
                    }
                });

            start_keyboard_hook(app.handle().clone(), Arc::clone(&voice_for_hook));

            if let Ok(initial_store) = load_assistant_store() {
                let cfg = initial_store.config;
                voice_for_boot.configure(
                    app.handle(),
                    VoiceListenerConfig {
                        wake_word: cfg.wake_word,
                        wake_enabled: cfg.wake_enabled,
                        audio_input_device_id: cfg.audio_input_device_id,
                        mic_gain: cfg.mic_gain,
                        voice_sidecar_url: cfg.voice_sidecar_url,
                        personal_vocabulary: cfg.personal_vocabulary,
                        ears_model: cfg.ears_model,
                        voice_model: cfg.voice_model,
                        ai_engine_mode: cfg.ai_engine_mode,
                        groq_base_url: cfg.groq_base_url,
                        groq_api_key: cfg.groq_api_key,
                        groq_stt_model: cfg.groq_stt_model,
                    },
                );
            }

            Ok(())
        })
        .on_window_event(move |_window, event| {
            if let WindowEvent::Destroyed = event {
                runtime_for_destroy.shutting_down.store(true, Ordering::SeqCst);
                runtime_for_destroy
                    .native_taskbar_allowed
                    .store(true, Ordering::SeqCst);
                voice_for_destroy.stop();
                stop_voice_sidecar();
                stop_keyboard_hook();
                restore_normal_display_gamma();
                set_native_taskbar_visible(true);
                mark_current_boot_clean();
            }
        })
        .invoke_handler(tauri::generate_handler![
            launch_target,
            set_overlay_clickthrough,
            set_overlay_interactive_rects,
            is_boot_complete,
            signal_boot_first_frame,
            restore_native_taskbar,
            set_native_taskbar_hidden_cmd,
            toggle_native_taskbar_cmd,
            quit_milkyshell,
            load_shell_state,
            save_shell_state,
            extract_exe_icon,
            pick_application_file,
            list_installed_apps,
            list_open_windows,
            focus_or_toggle_window,
            focus_window_strict,
            tile_open_windows,
            close_window_by_hwnd,
            toggle_show_desktop,
            list_background_processes,
            terminate_background_process,
            get_autostart_enabled,
            set_autostart_enabled,
            open_state_directory,
            get_media_session,
            media_control_action,
            get_system_status,
            set_system_volume,
            toggle_system_mute,
            toggle_bluetooth,
            toggle_wifi,
            set_system_brightness,
            execute_power_action,
            trigger_cast_flyout,
            scan_wifi_networks_cmd,
            connect_wifi_network_cmd,
            list_bluetooth_devices_cmd,
            toggle_night_light_cmd,
            toggle_mobile_hotspot_cmd,
            toggle_energy_saver_cmd,
            toggle_airplane_mode_cmd,
            toggle_live_captions_cmd,
            get_windows_notifications_cmd,
            dismiss_windows_notification_cmd,
            clear_windows_notifications_cmd,
            open_win_notifications_cmd,
            save_custom_wallpaper,
            load_wallpaper_data_url,
            emit_boot_complete,
            get_assistant_store_cmd,
            save_assistant_store_cmd,
            append_assistant_audit_cmd,
            clear_assistant_history_cmd,
            classify_assistant_tool_cmd,
            get_assistant_runtime_status_cmd,
            get_hardware_vitals_cmd,
            start_ollama_service_cmd,
            unload_ollama_models_cmd,
            pull_ollama_model_cmd,
            assistant_ollama_chat_cmd,
            get_crash_boot_status_cmd,
            exit_safe_layout_mode_cmd,
            trigger_panic_recovery_cmd,
            detect_hardware_profile_cmd,
            test_llm_connection_cmd,
            run_groq_playground_cmd,
            run_coder_playground_cmd,
            schedule_power_countdown_cmd,
            abort_power_countdown_cmd,
            get_power_countdown_status_cmd,
            search_notes_fts_cmd,
            query_audit_logs_cmd,
            load_widget_layouts_cmd,
            move_widget_layout_cmd,
            switch_layout_preset_cmd,
            speak_assistant_reply_cmd,
            sync_ptt_hotkey_cmd,
            safe_search_files_cmd,
            safe_create_files_cmd,
            clean_old_temp_files_cmd,
            list_space_docks_cmd,
            upsert_space_dock_cmd,
            delete_space_dock_cmd,
            authorize_gmail_cmd,
            fetch_gmail_messages_cmd,
            summarize_gmail_quarantined_cmd,
            list_custom_widgets_cmd,
            generate_widget_html_cmd,
            get_offline_widget_starter_cmd,
            save_custom_widget_cmd,
            rollback_custom_widget_cmd,
            update_custom_widget_flags_cmd,
            delete_custom_widget_cmd,
            widget_storage_get_all_cmd,
            widget_storage_set_cmd,
            export_assistant_training_cmd,
            get_local_datetime,
            list_audio_inputs_cmd,
            configure_voice_listener_cmd,
            set_voice_ptt_cmd,
            set_voice_tts_speaking_cmd,
            get_app_version_cmd,
            check_for_app_update_cmd,
            download_and_install_update_cmd
        ])
        .run(tauri::generate_context!())
        .expect("error while running MilkyShell");
}
