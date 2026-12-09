use crate::assistant::{unload_loaded_models, AssistantConfig};
use crate::db::mark_current_boot_clean;
use crate::set_native_taskbar_visible;
use crate::voice::VoiceRuntime;
use crate::windows_mgr::stop_keyboard_hook;
use nvml_wrapper::Nvml;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime};
use sysinfo::System;
use tauri::{AppHandle, Manager};
use walkdir::WalkDir;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
use windows::{
    core::w,
    Win32::Foundation::{HWND, RECT},
    Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE},
    Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    },
    Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetClassNameW, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect,
        GetWindowThreadProcessId, GWL_STYLE, IsIconic, IsWindow, IsWindowVisible, IsZoomed,
        ShowWindow, SW_HIDE, WS_CAPTION,
    },
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedHardwareProfile {
    pub cpu_brand: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub ram_total_mb: u64,
    pub ram_used_mb: u64,
    pub ram_free_mb: u64,
    pub gpu_name: String,
    pub vram_total_mb: u64,
    pub vram_used_mb: u64,
    pub vram_free_mb: u64,
    pub gpu_util_pct: u32,
    pub detection_backend: String, // "nvml" | "dxgi" | "cpu-only"
    pub recommended_preset: String, // "ultra-light" | "balanced-4gb" | "standard-8gb" | "power-24gb"
    pub recommended_summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullscreenGuardEvent {
    pub is_exclusive_fullscreen: bool,
    pub is_covering_dock: bool,
    pub foreground_title: String,
    pub quns_state: String,
    pub unload_triggered: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretScanResult {
    pub scrubbed_text: String,
    pub redacted_count: usize,
    pub categories: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeFileEntry {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeCreateFileSpec {
    pub folder: String,
    pub filename: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafeCreateFileResult {
    pub created_paths: Vec<String>,
    pub total_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TempCleanResult {
    pub temp_dir: String,
    pub files_deleted: u64,
    pub bytes_freed_mb: f64,
    pub skipped_locked_count: u64,
}

struct CompiledSecretPatterns {
    groq: Regex,
    sk: Regex,
    google: Regex,
    github: Regex,
    aws: Regex,
    bearer: Regex,
    email: Regex,
    kv_secret: Regex,
}

static SECRET_PATTERNS: OnceLock<CompiledSecretPatterns> = OnceLock::new();

fn patterns() -> &'static CompiledSecretPatterns {
    SECRET_PATTERNS.get_or_init(|| CompiledSecretPatterns {
        groq: Regex::new(r"gsk_[A-Za-z0-9_-]{8,}").expect("groq regex"),
        sk: Regex::new(r"\bsk-[A-Za-z0-9_-]{8,}").expect("sk regex"),
        google: Regex::new(r"\bAIza[A-Za-z0-9_-]{12,}").expect("google key regex"),
        github: Regex::new(r"\b(?:ghp|github_pat)_[A-Za-z0-9_]{10,}").expect("gh token regex"),
        aws: Regex::new(r"\bAKIA[0-9A-Z]{16}\b").expect("aws key regex"),
        bearer: Regex::new(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{12,}").expect("bearer regex"),
        email: Regex::new(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b").expect("email regex"),
        kv_secret: Regex::new(
            r#"(?i)\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|oauth[_-]?token)\s*([:=])\s*(['"]?)[^\s,'";\r\n]{3,}['"]?"#,
        )
        .expect("kv secret regex"),
    })
}

/// Rust Regex Secret Scanner executed strictly outside the LLM before ANY outbound
/// prompt leaves the PC toward Groq Cloud.
pub fn scrub_secrets_for_cloud(input: &str) -> SecretScanResult {
    let p = patterns();
    let mut text = input.to_string();
    let mut count = 0usize;
    let mut cats: HashSet<&'static str> = HashSet::new();

    for (regex, token, label) in [
        (&p.groq, "[REDACTED_GROQ_KEY]", "groq_key"),
        (&p.sk, "[REDACTED_API_KEY]", "api_key"),
        (&p.google, "[REDACTED_GOOGLE_KEY]", "google_key"),
        (&p.github, "[REDACTED_GITHUB_TOKEN]", "github_token"),
        (&p.aws, "[REDACTED_AWS_KEY]", "aws_key"),
        (&p.bearer, "Bearer [REDACTED_TOKEN]", "bearer_token"),
        (&p.email, "[REDACTED_EMAIL]", "email"),
    ] {
        let matches = regex.find_iter(&text).count();
        if matches > 0 {
            count += matches;
            cats.insert(label);
            text = regex.replace_all(&text, token).to_string();
        }
    }

    let kv_matches = p.kv_secret.find_iter(&text).count();
    if kv_matches > 0 {
        count += kv_matches;
        cats.insert("password_or_secret");
        text = p
            .kv_secret
            .replace_all(&text, "$1$2$3[REDACTED_SECRET]")
            .to_string();
    }

    let mut categories: Vec<String> = cats.into_iter().map(|s| s.to_string()).collect();
    categories.sort();
    SecretScanResult {
        scrubbed_text: text,
        redacted_count: count,
        categories,
    }
}

pub fn recommend_preset_for_vram(vram_total_mb: u64, ram_total_mb: u64) -> (String, String) {
    if vram_total_mb < 1536 {
        (
            "ultra-light".to_string(),
            format!(
                "Ultra-Light CPU ({:.1} GB RAM, no dedicated >2GB VRAM): Whisper tiny CPU, qwen3.5:0.8b, CPU TTS",
                ram_total_mb as f64 / 1024.0
            ),
        )
    } else if vram_total_mb < 6144 {
        (
            "balanced-4gb".to_string(),
            format!(
                "Balanced {:.1} GB VRAM (RTX 3050 baseline): Whisper base int8 on CPU, qwen3.5:2b Active / 0.8b Gaming, CPU Piper/SAPI TTS, Groq 70B Widget Coder",
                vram_total_mb as f64 / 1024.0
            ),
        )
    } else if vram_total_mb < 14336 {
        (
            "standard-8gb".to_string(),
            format!(
                "Performance {:.1} GB VRAM: Whisper small, gemma4:e2b-it-qat / 4B-8B local, neural Kokoro/Piper TTS",
                vram_total_mb as f64 / 1024.0
            ),
        )
    } else {
        (
            "power-24gb".to_string(),
            format!(
                "Power {:.1} GB VRAM: Whisper large-v3-turbo CUDA, large local Brain, Kokoro neural TTS",
                vram_total_mb as f64 / 1024.0
            ),
        )
    }
}

#[cfg(target_os = "windows")]
fn detect_dxgi_gpu() -> Option<(String, u64)> {
    unsafe {
        let factory: IDXGIFactory1 = CreateDXGIFactory1().ok()?;
        let mut idx = 0u32;
        let mut best: Option<(String, u64)> = None;
        while let Ok(adapter) = factory.EnumAdapters1(idx) {
            idx += 1;
            let Ok(desc) = adapter.GetDesc1() else { continue };
            if (desc.Flags & DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }
            let nul = desc
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(desc.Description.len());
            let name = String::from_utf16_lossy(&desc.Description[..nul])
                .trim()
                .to_string();
            let vram_mb = (desc.DedicatedVideoMemory as u64) / (1024 * 1024);
            let replace = match &best {
                None => true,
                Some((_, prev_mb)) => vram_mb > *prev_mb,
            };
            if replace {
                best = Some((name, vram_mb));
            }
        }
        best
    }
}

pub fn detect_hardware_profile() -> DetectedHardwareProfile {
    let mut sys = System::new();
    sys.refresh_memory();
    sys.refresh_cpu_all();

    let cpu_brand = sys
        .cpus()
        .first()
        .map(|c| c.brand().trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "x86_64 Processor".to_string());
    let physical_cores = sys.physical_core_count().unwrap_or(4);
    let logical_cores = sys.cpus().len().max(1);
    let ram_total_mb = sys.total_memory() / (1024 * 1024);
    let ram_used_mb = sys.used_memory() / (1024 * 1024);
    let ram_free_mb = ram_total_mb.saturating_sub(ram_used_mb);

    // 1. Try native NVML library (instant, zero subprocess spawning)
    if let Ok(nvml) = Nvml::init() {
        if let Ok(device) = nvml.device_by_index(0) {
            let gpu_name = device
                .name()
                .unwrap_or_else(|_| "NVIDIA GPU".to_string());
            if let Ok(mem) = device.memory_info() {
                let vram_total_mb = mem.total / (1024 * 1024);
                let vram_used_mb = mem.used / (1024 * 1024);
                let vram_free_mb = mem.free / (1024 * 1024);
                let gpu_util_pct = device
                    .utilization_rates()
                    .map(|u| u.gpu)
                    .unwrap_or(0);
                let (recommended_preset, recommended_summary) =
                    recommend_preset_for_vram(vram_total_mb, ram_total_mb);
                return DetectedHardwareProfile {
                    cpu_brand,
                    physical_cores,
                    logical_cores,
                    ram_total_mb,
                    ram_used_mb,
                    ram_free_mb,
                    gpu_name,
                    vram_total_mb,
                    vram_used_mb,
                    vram_free_mb,
                    gpu_util_pct,
                    detection_backend: "nvml".to_string(),
                    recommended_preset,
                    recommended_summary,
                };
            }
        }
    }

    // 2. Fallback via DXGI adapter enumeration (AMD / Intel / driverless NVML)
    #[cfg(target_os = "windows")]
    if let Some((gpu_name, vram_total_mb)) = detect_dxgi_gpu() {
        let (recommended_preset, recommended_summary) =
            recommend_preset_for_vram(vram_total_mb, ram_total_mb);
        return DetectedHardwareProfile {
            cpu_brand,
            physical_cores,
            logical_cores,
            ram_total_mb,
            ram_used_mb,
            ram_free_mb,
            gpu_name,
            vram_total_mb,
            vram_used_mb: 0,
            vram_free_mb: vram_total_mb,
            gpu_util_pct: 0,
            detection_backend: "dxgi".to_string(),
            recommended_preset,
            recommended_summary,
        };
    }

    let (recommended_preset, recommended_summary) =
        recommend_preset_for_vram(0, ram_total_mb);
    DetectedHardwareProfile {
        cpu_brand,
        physical_cores,
        logical_cores,
        ram_total_mb,
        ram_used_mb,
        ram_free_mb,
        gpu_name: "Integrated / CPU Fallback".to_string(),
        vram_total_mb: 0,
        vram_used_mb: 0,
        vram_free_mb: 0,
        gpu_util_pct: 0,
        detection_backend: "cpu-only".to_string(),
        recommended_preset,
        recommended_summary,
    }
}

/// Checks Windows Notification State (`SHQueryUserNotificationState`) + active foreground
/// window geometry in <1ms to decide whether games/video/maximized apps cover the dock.
pub fn inspect_fullscreen_state(own_pid: u32) -> FullscreenGuardEvent {
    #[cfg(target_os = "windows")]
    unsafe {
        let state = SHQueryUserNotificationState();
        let (quns_hard_fullscreen, quns_busy_candidate, quns_label) = match state {
            Ok(s) if s == QUNS_RUNNING_D3D_FULL_SCREEN => (true, true, "d3d_fullscreen"),
            Ok(s) if s == QUNS_PRESENTATION_MODE => (true, true, "presentation"),
            Ok(s) if s == QUNS_BUSY => (false, true, "busy_fullscreen"),
            Ok(_) => (false, false, "accepts_notifications"),
            Err(_) => (false, false, "unknown"),
        };

        let fg = GetForegroundWindow();
        let mut fg_pid = 0u32;
        if !fg.is_invalid() {
            GetWindowThreadProcessId(fg, Some(&mut fg_pid));
        }

        let mut is_window_fullscreen = false;
        let mut fg_maximized_or_chrome = true;

        if !fg.is_invalid()
            && fg_pid != 0
            && fg_pid != own_pid
            && IsWindowVisible(fg).as_bool()
            && !IsIconic(fg).as_bool()
        {
            let mut cls_buf = [0u16; 128];
            let cls_len = GetClassNameW(fg, &mut cls_buf);
            let cls = String::from_utf16_lossy(&cls_buf[..cls_len as usize]);
            let is_desktop_surface = matches!(
                cls.as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            );

            if !is_desktop_surface {
                let is_zoomed = IsZoomed(fg).as_bool();
                let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
                let has_caption = (style & WS_CAPTION.0) == WS_CAPTION.0;
                fg_maximized_or_chrome = is_zoomed || has_caption;

                let mut wr = RECT::default();
                let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
                let mut mi = MONITORINFO {
                    cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                    ..Default::default()
                };
                if GetWindowRect(fg, &mut wr).is_ok()
                    && GetMonitorInfoW(hmon, &mut mi).as_bool()
                {
                    let mon = mi.rcMonitor;
                    let covers_entire_screen = wr.left <= mon.left + 2
                        && wr.top <= mon.top + 2
                        && wr.right >= mon.right - 2
                        && wr.bottom >= mon.bottom - 2;

                    // Maximized normal apps (IsZoomed) expand -8..+8 past monitor edges when taskbar is hidden
                    // and carry WS_CAPTION; only un-zoomed captionless full-monitor apps are true fullscreen (F11 / games).
                    if !is_zoomed && !has_caption && covers_entire_screen {
                        is_window_fullscreen = true;
                    }
                }
            }
        }

        let quns_exclusive =
            quns_hard_fullscreen || (quns_busy_candidate && !fg_maximized_or_chrome && is_window_fullscreen);
        let exclusive_active = quns_exclusive || is_window_fullscreen;

        FullscreenGuardEvent {
            is_exclusive_fullscreen: exclusive_active,
            is_covering_dock: exclusive_active,
            foreground_title: String::new(),
            quns_state: quns_label.to_string(),
            unload_triggered: false,
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = own_pid;
        FullscreenGuardEvent {
            is_exclusive_fullscreen: false,
            is_covering_dock: false,
            foreground_title: String::new(),
            quns_state: "unsupported".to_string(),
            unload_triggered: false,
        }
    }
}

/// Global Panic Hotkey (`Ctrl+Alt+Shift+Esc`) handler:
/// immediately hides overlays, restores native Windows taskbar / launches explorer.exe if missing,
/// stops hooks/audio capture, unloads Ollama VRAM (`keep_alive: 0`), marks clean exit, and quits.
pub fn trigger_panic_recovery(
    app: &AppHandle,
    voice: &Arc<VoiceRuntime>,
    assistant_config: Option<AssistantConfig>,
) {
    voice.stop();
    crate::voice::stop_voice_sidecar();
    stop_keyboard_hook();
    set_native_taskbar_visible(true);
    mark_current_boot_clean();

    for label in ["shell-bar", "desktop-canvas"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.set_ignore_cursor_events(true);
            let _ = win.hide();
            #[cfg(target_os = "windows")]
            if let Ok(hwnd_raw) = win.hwnd() {
                unsafe {
                    let _ = ShowWindow(HWND(hwnd_raw.0), SW_HIDE);
                }
            }
        }
    }

    #[cfg(target_os = "windows")]
    unsafe {
        let tray_hwnd = FindWindowW(w!("Shell_TrayWnd"), None).ok();
        let tray_alive = tray_hwnd
            .map(|h| !h.is_invalid() && IsWindow(Some(h)).as_bool())
            .unwrap_or(false);
        if !tray_alive {
            let _ = Command::new("explorer.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }

    let cfg = assistant_config.unwrap_or_default();
    let app_clone = app.clone();
    thread::spawn(move || {
        let _ = unload_loaded_models(&cfg);
        thread::sleep(Duration::from_millis(120));
        app_clone.exit(0);
    });
}

/// Checks if a path points inside sensitive credential / system directories.
pub fn is_blocked_sensitive_path(path: &Path) -> bool {
    let lower = path.to_string_lossy().to_lowercase();
    let blocked_fragments = [
        "\\.ssh",
        "/.ssh",
        "\\.git",
        "/.git",
        "\\.env",
        "/.env",
        "\\appdata\\",
        "/appdata/",
        "c:\\windows",
        "c:\\programdata",
        "\\system32\\",
        "\\syswow64\\",
        "cookies",
        "login data",
        "web data",
        "ntuser.dat",
        "prefetch",
    ];
    if blocked_fragments.iter().any(|frag| lower.contains(frag)) {
        return true;
    }
    if let Some(fname) = path.file_name().and_then(|n| n.to_str()) {
        let fl = fname.to_lowercase();
        if fl == ".env" || fl.starts_with(".env.") || fl == "id_rsa" || fl == "id_ed25519" {
            return true;
        }
    }
    false
}

pub fn default_allowlisted_search_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Ok(home) = std::env::var("USERPROFILE").or_else(|_| std::env::var("HOME")) {
        let hp = PathBuf::from(home);
        for sub in ["Desktop", "Documents", "Downloads"] {
            let p = hp.join(sub);
            if p.exists() {
                roots.push(p);
            }
        }
    }
    roots
}

fn resolve_allowlisted_root(folder: &str, custom_roots: &[String]) -> Result<PathBuf, String> {
    let mut roots = default_allowlisted_search_roots();
    for raw in custom_roots {
        let p = PathBuf::from(raw.trim());
        if p.exists() && !is_blocked_sensitive_path(&p) {
            roots.push(p);
        }
    }

    let trimmed = folder.trim();
    let candidate = match trimmed.to_lowercase().as_str() {
        "desktop" | "shell:desktop" | "" => roots
            .iter()
            .find(|p| p.ends_with("Desktop"))
            .cloned()
            .unwrap_or_else(|| roots.first().cloned().unwrap_or_default()),
        "documents" | "shell:personal" => roots
            .iter()
            .find(|p| p.ends_with("Documents"))
            .cloned()
            .unwrap_or_else(|| roots.first().cloned().unwrap_or_default()),
        "downloads" | "shell:downloads" => roots
            .iter()
            .find(|p| p.ends_with("Downloads"))
            .cloned()
            .unwrap_or_else(|| roots.first().cloned().unwrap_or_default()),
        _ => PathBuf::from(trimmed),
    };

    if is_blocked_sensitive_path(&candidate) {
        return Err("Access denied: target folder is inside a protected or sensitive directory".to_string());
    }
    let canon_cand = fs::canonicalize(&candidate)
        .map_err(|e| format!("Invalid target folder '{}': {e}", candidate.display()))?;
    if is_blocked_sensitive_path(&canon_cand) {
        return Err("Access denied: canonical folder path is blocked".to_string());
    }

    let allowed = roots.iter().any(|r| {
        fs::canonicalize(r)
            .map(|cr| canon_cand.starts_with(&cr))
            .unwrap_or(false)
    });
    if !allowed {
        return Err(format!(
            "Folder '{}' is outside allowlisted Desktop/Documents/Downloads folders",
            canon_cand.display()
        ));
    }
    Ok(canon_cand)
}

pub fn safe_search_files(
    query: &str,
    folder: Option<&str>,
    custom_roots: &[String],
    limit: usize,
) -> Result<Vec<SafeFileEntry>, String> {
    let roots = if let Some(f) = folder.filter(|s| !s.trim().is_empty()) {
        vec![resolve_allowlisted_root(f, custom_roots)?]
    } else {
        let mut all = default_allowlisted_search_roots();
        for raw in custom_roots {
            let p = PathBuf::from(raw.trim());
            if p.exists() && !is_blocked_sensitive_path(&p) {
                all.push(p);
            }
        }
        all
    };

    let q_lower = query.trim().to_lowercase();
    let max_items = limit.clamp(1, 50);
    let mut results = Vec::new();

    for root in roots {
        if results.len() >= max_items {
            break;
        }
        let walker = WalkDir::new(&root)
            .max_depth(4)
            .into_iter()
            .filter_entry(|e| {
                let p = e.path();
                if is_blocked_sensitive_path(p) {
                    return false;
                }
                let name = e.file_name().to_string_lossy().to_lowercase();
                !matches!(name.as_str(), ".git" | ".ssh" | "node_modules" | "target" | ".env")
            });

        for entry in walker.flatten() {
            if results.len() >= max_items {
                break;
            }
            if entry.depth() == 0 {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if !q_lower.is_empty() && !name.to_lowercase().contains(&q_lower) {
                continue;
            }
            let meta = entry.metadata().ok();
            results.push(SafeFileEntry {
                name,
                path: entry.path().to_string_lossy().to_string(),
                size_bytes: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                is_dir: meta.as_ref().map(|m| m.is_dir()).unwrap_or(false),
            });
        }
    }

    Ok(results)
}

const SAFE_CREATE_EXTENSIONS: &[&str] = &[".txt", ".md", ".json", ".html", ".css", ".js", ".csv", ".log"];
const MAX_CREATE_FILES_PER_REQ: usize = 5;
const MAX_CREATE_BYTES_PER_REQ: usize = 10 * 1024 * 1024;

/// Strictly append-only file creator: uses `OpenOptions::create_new(true)` inside allowlisted
/// folders, allows safe text/code extensions only, caps at 5 files / 10 MB per request, and
/// auto-renames on name collision so existing user files are NEVER overwritten.
pub fn safe_create_files(
    specs: Vec<SafeCreateFileSpec>,
    custom_roots: &[String],
) -> Result<SafeCreateFileResult, String> {
    if specs.is_empty() {
        return Err("No files specified to create".to_string());
    }
    if specs.len() > MAX_CREATE_FILES_PER_REQ {
        return Err(format!(
            "Safety limit: maximum {MAX_CREATE_FILES_PER_REQ} files can be created per request"
        ));
    }
    let total_bytes: usize = specs.iter().map(|s| s.content.len()).sum();
    if total_bytes > MAX_CREATE_BYTES_PER_REQ {
        return Err("Safety limit: total created file payload exceeds 10 MB cap".to_string());
    }

    let mut created_paths = Vec::with_capacity(specs.len());
    for spec in specs {
        let dir = resolve_allowlisted_root(&spec.folder, custom_roots)?;
        let raw_name = Path::new(spec.filename.trim())
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| "Invalid filename".to_string())?;
        let sanitized: String = raw_name
            .chars()
            .map(|c| {
                if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                    '_'
                } else {
                    c
                }
            })
            .collect();
        let lower_name = sanitized.to_lowercase();
        let safe_ext_ok = SAFE_CREATE_EXTENSIONS.iter().any(|ext| lower_name.ends_with(ext));
        if !safe_ext_ok {
            return Err(format!(
                "Extension blocked for '{sanitized}'. Allowed: {}",
                SAFE_CREATE_EXTENSIONS.join(", ")
            ));
        }

        let target_path = dir.join(&sanitized);
        let stem = Path::new(&sanitized)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("note");
        let ext = Path::new(&sanitized)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("txt");

        let mut created_path = None;
        for attempt in 0..=200u32 {
            let candidate = if attempt == 0 {
                target_path.clone()
            } else {
                dir.join(format!("{stem}_{attempt}.{ext}"))
            };
            if is_blocked_sensitive_path(&candidate) {
                continue;
            }
            match OpenOptions::new().write(true).create_new(true).open(&candidate) {
                Ok(mut f) => {
                    f.write_all(spec.content.as_bytes())
                        .map_err(|e| format!("Failed writing '{}': {e}", candidate.display()))?;
                    created_path = Some(candidate.to_string_lossy().to_string());
                    break;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => {
                    return Err(format!("Failed creating '{}': {e}", candidate.display()));
                }
            }
        }

        let final_path = created_path.ok_or_else(|| "Exhausted collision rename attempts".to_string())?;
        created_paths.push(final_path);
    }

    Ok(SafeCreateFileResult {
        created_paths,
        total_bytes,
    })
}

/// Hardcoded user-space `%TEMP%` cleaner (NO `C:\Windows\Temp`, NO `Prefetch`, NO Admin).
/// Only deletes regular files modified strictly more than 24 hours ago, silently skipping locked files.
pub fn clean_old_temp_files_in_dir(temp_dir: &Path, now: SystemTime) -> Result<TempCleanResult, String> {
    let lower = temp_dir.to_string_lossy().to_lowercase();
    if lower.contains("\\windows\\temp") || lower.contains("prefetch") {
        return Err("Refusing to clean protected OS Temp or Prefetch path".to_string());
    }
    let cutoff_secs = 24 * 60 * 60;
    let mut files_deleted = 0u64;
    let mut bytes_freed = 0u64;
    let mut skipped_locked_count = 0u64;

    let Ok(entries) = fs::read_dir(temp_dir) else {
        return Err(format!("Unable to read temp dir {}", temp_dir.display()));
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let age = now.duration_since(modified).unwrap_or(Duration::ZERO);
        if age.as_secs() <= cutoff_secs {
            continue;
        }
        let size = meta.len();
        match fs::remove_file(&path) {
            Ok(_) => {
                files_deleted += 1;
                bytes_freed = bytes_freed.saturating_add(size);
            }
            Err(_) => {
                // Sharing violation / in-use temp file -> silently skip
                skipped_locked_count += 1;
            }
        }
    }

    Ok(TempCleanResult {
        temp_dir: temp_dir.to_string_lossy().to_string(),
        files_deleted,
        bytes_freed_mb: ((bytes_freed as f64 / (1024.0 * 1024.0)) * 100.0).round() / 100.0,
        skipped_locked_count,
    })
}

pub fn clean_old_temp_files() -> Result<TempCleanResult, String> {
    let dir = std::env::temp_dir();
    clean_old_temp_files_in_dir(&dir, SystemTime::now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_scanner_masks_keys_emails_and_passwords() {
        let input = "Use gsk_1234567890abcdef and sk-proj-9988776655, email me at karthik@example.com with password=SuperSecret99 and Bearer abcdefghijklmnop";
        let res = scrub_secrets_for_cloud(input);
        assert!(!res.scrubbed_text.contains("gsk_1234567890abcdef"));
        assert!(!res.scrubbed_text.contains("sk-proj-9988776655"));
        assert!(!res.scrubbed_text.contains("karthik@example.com"));
        assert!(!res.scrubbed_text.contains("SuperSecret99"));
        assert!(!res.scrubbed_text.contains("abcdefghijklmnop"));
        assert!(res.redacted_count >= 5);
    }

    #[test]
    fn temp_cleaner_only_deletes_files_older_than_24h() {
        let base = std::env::temp_dir().join(format!("milkyshell_clean_test_{}", crate::db::now_epoch_ms()));
        let _ = fs::create_dir_all(&base);
        let fresh = base.join("fresh.txt");
        fs::write(&fresh, b"keep me").expect("write fresh");

        // Future reference time (+25 hours) -> fresh file now looks >24h old
        let fake_now = SystemTime::now() + Duration::from_secs(25 * 3600);
        let res_fresh = clean_old_temp_files_in_dir(&base, SystemTime::now()).expect("run current");
        assert_eq!(res_fresh.files_deleted, 0);
        assert!(fresh.exists());

        let res_old = clean_old_temp_files_in_dir(&base, fake_now).expect("run +25h");
        assert_eq!(res_old.files_deleted, 1);
        assert!(!fresh.exists());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn detects_hardware_profile_without_crashing() {
        let profile = detect_hardware_profile();
        assert!(profile.ram_total_mb > 0);
        assert!(!profile.recommended_preset.is_empty());
    }
}
