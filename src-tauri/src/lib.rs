mod apps;
mod assistant;
mod media;
mod state;
mod system;
mod updater;
mod voice;
mod windows_mgr;

use apps::{
    extract_icon_data_url, hydrate_missing_icons, pick_application_dialog, scan_installed_apps,
    InstalledAppInfo, PickedAppInfo,
};
use assistant::{
    append_tool_audit_log, classify_tool_call, clear_assistant_history_store,
    export_phase8_training_jsonl, get_runtime_status, load_assistant_store,
    pull_ollama_model_stream, read_hardware_vitals, run_ollama_chat_turn, save_assistant_store,
    start_ollama_daemon, unload_loaded_models, AssistantConfig, AssistantRuntimeStatus,
    AssistantStore, HardwareVitals, OllamaHistoryMessage, OllamaTurnResponse, SafetyGateDecision,
    ToolCallAuditEntry, TrainingExportResult,
};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use media::{dispatch_media_action, fetch_media_session, MediaSessionInfo};
use state::{default_note_categories, OverlayRect, ShellState};
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::thread;
use std::time::Duration;
use system::{
    fetch_system_status, perform_power_action, read_local_datetime, send_win_cast_shortcut,
    set_master_volume, set_monitor_brightness, toggle_bluetooth_radio, toggle_master_mute,
    toggle_wifi_radio, LocalDateTimeInfo, SystemStatusInfo,
};
use updater::{
    check_latest_release, current_app_version, download_and_launch_installer, UpdateCheckResult,
};
use voice::{list_audio_input_devices, AudioInputDeviceInfo, VoiceListenerConfig, VoiceRuntime};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, WebviewWindow, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use windows_mgr::{
    close_hwnd, enumerate_background_processes, enumerate_open_windows, focus_or_toggle_hwnd,
    focus_window_strict_hwnd, start_alt_tab_hook, stop_alt_tab_hook, terminate_process_pid,
    tile_open_windows_on_monitor, toggle_show_desktop_windows, BackgroundProcessInfo,
    OpenWindowInfo,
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
        FindWindowW, GetCursorPos, GetSystemMetrics, GetWindowLongPtrW, SetWindowLongPtrW,
        SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, HWND_BOTTOM, HWND_TOPMOST, SM_CXSCREEN,
        SM_CYSCREEN, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        SW_HIDE, SW_SHOW, SW_SHOWNORMAL, WS_BORDER, WS_CAPTION, WS_DLGFRAME, WS_EX_TOOLWINDOW,
        WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    },
};

struct OverlayRuntime {
    boot_complete: AtomicBool,
    interactive_rects: Mutex<Vec<OverlayRect>>,
}

impl OverlayRuntime {
    fn new() -> Self {
        Self {
            boot_complete: AtomicBool::new(false),
            interactive_rects: Mutex::new(Vec::new()),
        }
    }
}

pub fn set_native_taskbar_visible(visible: bool) {
    #[cfg(target_os = "windows")]
    unsafe {
        if let Ok(hwnd) = FindWindowW(w!("Shell_TrayWnd"), None) {
            let _ = ShowWindow(hwnd, if visible { SW_SHOW } else { SW_HIDE });
        }
    }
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

struct ShellCleanupGuard(Arc<VoiceRuntime>);
impl Drop for ShellCleanupGuard {
    fn drop(&mut self) {
        self.0.stop();
        stop_alt_tab_hook();
        set_native_taskbar_visible(true);
    }
}

fn app_state_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .ok_or_else(|| "Unable to resolve APPDATA directory".to_string())?;
    let dir = base.join("com.karthikeya.milkyshell");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating state dir: {e}"))?;
    }
    Ok(dir)
}

fn state_file_path() -> Result<PathBuf, String> {
    Ok(app_state_dir()?.join("state.json"))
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
fn signal_boot_first_frame() {
    set_native_taskbar_visible(false);
}

#[tauri::command]
fn restore_native_taskbar() {
    set_native_taskbar_visible(true);
}

#[tauri::command]
fn quit_milkyshell(app: tauri::AppHandle, voice: tauri::State<'_, Arc<VoiceRuntime>>) {
    voice.stop();
    stop_alt_tab_hook();
    set_native_taskbar_visible(true);
    app.exit(0);
}

fn hydrate_shell_state_icons(state: &mut ShellState) {
    hydrate_missing_icons(&mut state.pinned_apps);
    hydrate_missing_icons(&mut state.left_dock_apps);
    hydrate_missing_icons(&mut state.mini_dock_apps);
    hydrate_missing_icons(&mut state.bottom_right_apps);
}

#[tauri::command]
fn load_shell_state() -> Result<ShellState, String> {
    let path = state_file_path()?;
    if !path.exists() {
        let mut default_state = ShellState::default();
        hydrate_shell_state_icons(&mut default_state);
        let serialized = serde_json::to_string_pretty(&default_state)
            .map_err(|e| format!("Failed serializing default state: {e}"))?;
        fs::write(&path, serialized).map_err(|e| format!("Failed writing default state: {e}"))?;
        return Ok(default_state);
    }

    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed reading state.json: {e}"))?;
    match serde_json::from_str::<ShellState>(&raw) {
        Ok(mut state) => {
            if state.note_categories.is_empty() {
                state.note_categories = default_note_categories();
            }
            hydrate_shell_state_icons(&mut state);
            Ok(state)
        }
        Err(_) => {
            let mut fallback = ShellState::default();
            hydrate_shell_state_icons(&mut fallback);
            Ok(fallback)
        }
    }
}

#[tauri::command]
fn save_shell_state(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: ShellState,
) -> Result<(), String> {
    let path = state_file_path()?;
    let serialized =
        serde_json::to_string_pretty(&state).map_err(|e| format!("Failed serializing state: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed saving state.json: {e}"))?;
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
) -> Result<OllamaTurnResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        run_ollama_chat_turn(
            &app,
            &config,
            history,
            tools_schema,
            system_context,
            turn_id,
        )
    })
    .await
    .map_err(|e| format!("Assistant chat task error: {e}"))?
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
    stop_alt_tab_hook();
    set_native_taskbar_visible(true);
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
fn start_overlay_hit_test_loop(app: tauri::AppHandle, runtime: Arc<OverlayRuntime>) {
    thread::spawn(move || {
        let mut currently_ignoring = true;

        loop {
            thread::sleep(Duration::from_millis(20));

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

            let mut pt = POINT { x: 0, y: 0 };
            let got_pos = unsafe { GetCursorPos(&mut pt).is_ok() };
            if !got_pos {
                continue;
            }

            let scale = shell_win.scale_factor().unwrap_or(1.0);
            let origin = shell_win
                .outer_position()
                .map(|p| (p.x as f64, p.y as f64))
                .unwrap_or((0.0, 0.0));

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
        stop_alt_tab_hook();
        set_native_taskbar_visible(true);
        default_panic(info);
    }));

    let voice_runtime = Arc::new(VoiceRuntime::new());
    let _guard = ShellCleanupGuard(Arc::clone(&voice_runtime));
    let runtime = Arc::new(OverlayRuntime::new());
    let runtime_for_setup = Arc::clone(&runtime);
    let voice_for_tray = Arc::clone(&voice_runtime);
    let voice_for_shortcut = Arc::clone(&voice_runtime);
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
            start_overlay_hit_test_loop(app.handle().clone(), Arc::clone(&runtime_for_setup));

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
                .tooltip("MilkyShell (Ctrl+Alt+Q to Quit)")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "reload" => reload_shell_windows(app, &runtime_for_tray),
                    "quit" => {
                        voice_for_tray.stop();
                        stop_alt_tab_hook();
                        set_native_taskbar_visible(true);
                        app.exit(0);
                    }
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;

            let quit_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyQ);
            let reload_shortcut =
                Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyR);
            let switcher_shortcut =
                Shortcut::new(Some(Modifiers::ALT), Code::Backquote);

            let _ = app
                .global_shortcut()
                .on_shortcut(quit_shortcut, move |app, _shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        voice_for_shortcut.stop();
                        stop_alt_tab_hook();
                        set_native_taskbar_visible(true);
                        app.exit(0);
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

            start_alt_tab_hook(app.handle().clone());

            Ok(())
        })
        .on_window_event(move |_window, event| {
            if let WindowEvent::Destroyed = event {
                voice_for_destroy.stop();
                stop_alt_tab_hook();
                set_native_taskbar_visible(true);
            }
        })
        .invoke_handler(tauri::generate_handler![
            launch_target,
            set_overlay_clickthrough,
            set_overlay_interactive_rects,
            is_boot_complete,
            signal_boot_first_frame,
            restore_native_taskbar,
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
