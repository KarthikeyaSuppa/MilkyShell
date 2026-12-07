use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
use windows::Win32::System::SystemInformation::{
    GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX,
};

fn default_wake_word() -> String {
    "Wake up Milky".to_string()
}

fn default_true() -> bool {
    true
}

fn default_audio_input_id() -> String {
    "auto".to_string()
}

fn default_mic_gain() -> f32 {
    1.5
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantConfig {
    pub mode: String, // "active" | "gaming" | "idle"
    pub active_model: String,
    pub gaming_cpu_model: String,
    pub ollama_base_url: String,
    pub voice_sidecar_url: String,
    pub think_enabled: bool,
    pub speak_replies: bool,
    #[serde(default = "default_wake_word")]
    pub wake_word: String,
    #[serde(default = "default_true")]
    pub wake_enabled: bool,
    #[serde(default = "default_audio_input_id")]
    pub audio_input_device_id: String,
    #[serde(default = "default_mic_gain")]
    pub mic_gain: f32,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    pub safety_mode: String, // "allowlist" | "strict"
    pub allowlisted_apps: Vec<String>,
    #[serde(default)]
    pub confirm_overrides: HashMap<String, bool>,
    pub custom_system_prompt: String,
}

impl Default for AssistantConfig {
    fn default() -> Self {
        Self {
            mode: "active".to_string(),
            active_model: "qwen3.5:2b".to_string(),
            gaming_cpu_model: "qwen3.5:0.8b".to_string(),
            ollama_base_url: "http://127.0.0.1:11434".to_string(),
            voice_sidecar_url: "http://127.0.0.1:8765".to_string(),
            think_enabled: false,
            speak_replies: false,
            wake_word: default_wake_word(),
            wake_enabled: true,
            audio_input_device_id: default_audio_input_id(),
            mic_gain: default_mic_gain(),
            auto_check_updates: true,
            safety_mode: "allowlist".to_string(),
            allowlisted_apps: vec![
                "explorer.exe".to_string(),
                "notepad.exe".to_string(),
                "calc.exe".to_string(),
                "wt.exe".to_string(),
                "windowsterminal.exe".to_string(),
                "msedge.exe".to_string(),
                "chrome.exe".to_string(),
                "code.exe".to_string(),
                "taskmgr.exe".to_string(),
                "mspaint.exe".to_string(),
                "control.exe".to_string(),
                "cmd.exe".to_string(),
                "resmon.exe".to_string(),
                "ms-settings:".to_string(),
                "ms-screenclip:".to_string(),
                "shell:desktop".to_string(),
                "shell:downloads".to_string(),
                "shell:personal".to_string(),
            ],
            confirm_overrides: HashMap::new(),
            custom_system_prompt:
                "You are MilkyWatch AI inside MilkyShell (Windows 11). Be ultra-concise (smartwatch style). Use tool calling directly when the user asks to inspect or control the desktop or MilkyShell widgets."
                    .to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatToolCallRef {
    pub id: String,
    pub name: String,
    pub arguments: serde_json::Value,
    pub status: String,    // "executed" | "pending_confirm" | "confirmed" | "denied" | "blocked" | "error"
    pub risk_tier: String, // "safe_read" | "safe_action" | "confirm_required"
    pub summary: String,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessageEntry {
    pub id: String,
    pub role: String, // "user" | "assistant"
    pub content: String,
    pub timestamp_ms: u64,
    pub model_used: String,
    #[serde(default)]
    pub tool_calls: Vec<ChatToolCallRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolCallAuditEntry {
    pub id: String,
    pub timestamp_ms: u64,
    pub turn_id: String,
    pub tool_name: String,
    pub arguments: serde_json::Value,
    pub risk_tier: String,
    pub verdict: String, // "executed" | "pending_confirm" | "confirmed" | "denied" | "blocked" | "error"
    pub summary: String,
    pub duration_ms: u64,
    pub source: String, // "ollama" | "direct" | "replay"
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AssistantStore {
    #[serde(default)]
    pub config: AssistantConfig,
    #[serde(default)]
    pub messages: Vec<ChatMessageEntry>,
    #[serde(default)]
    pub tool_logs: Vec<ToolCallAuditEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareVitals {
    pub ram_total_mb: u64,
    pub ram_used_mb: u64,
    pub ram_free_mb: u64,
    pub gpu_name: String,
    pub vram_total_mb: u64,
    pub vram_used_mb: u64,
    pub vram_free_mb: u64,
    pub gpu_util_pct: u32,
    pub uptime_mins: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaModelInfo {
    pub name: String,
    pub size_mb: u64,
    pub parameter_size: String,
    pub quantization: String,
    pub is_loaded: bool,
    pub vram_mb: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantRuntimeStatus {
    pub ollama_installed: bool,
    pub ollama_running: bool,
    pub sidecar_running: bool,
    pub loaded_models: Vec<String>,
    pub installed_models: Vec<OllamaModelInfo>,
    pub hardware: HardwareVitals,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SafetyGateDecision {
    pub risk_tier: String, // "safe_read" | "safe_action" | "confirm_required"
    pub decision: String,  // "allow" | "confirm" | "block"
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaHistoryMessage {
    pub role: String,
    pub content: String,
    #[serde(default)]
    pub tool_calls: Option<Vec<serde_json::Value>>,
    #[serde(default)]
    pub tool_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposedToolCall {
    pub name: String,
    pub arguments: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaTurnResponse {
    pub assistant_content: String,
    pub thinking_content: String,
    pub tool_calls: Vec<ProposedToolCall>,
    pub model_used: String,
    pub duration_ms: u64,
    pub done_reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssistantStreamEvent {
    pub turn_id: String,
    pub delta: String,
    pub thinking_delta: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AssistantPullEvent {
    pub model: String,
    pub status: String,
    pub completed: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingExportResult {
    pub path: String,
    pub record_count: usize,
}

static GPU_CACHE: OnceLock<Mutex<(Option<(String, u64, u64, u64, u32)>, Instant)>> =
    OnceLock::new();

fn gpu_cache() -> &'static Mutex<(Option<(String, u64, u64, u64, u32)>, Instant)> {
    GPU_CACHE.get_or_init(|| Mutex::new((None, Instant::now() - Duration::from_secs(30))))
}

fn assistant_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(PathBuf::from))
        .ok_or_else(|| "Unable to resolve APPDATA directory".to_string())?;
    let dir = base.join("com.karthikeya.milkyshell");
    if !dir.exists() {
        fs::create_dir_all(&dir).map_err(|e| format!("Failed creating data dir: {e}"))?;
    }
    Ok(dir)
}

fn store_file_path() -> Result<PathBuf, String> {
    Ok(assistant_dir()?.join("assistant_store.json"))
}

fn audit_jsonl_path() -> Result<PathBuf, String> {
    Ok(assistant_dir()?.join("assistant_audit.jsonl"))
}

pub fn load_assistant_store() -> Result<AssistantStore, String> {
    let path = store_file_path()?;
    if !path.exists() {
        let store = AssistantStore::default();
        let serialized = serde_json::to_string_pretty(&store)
            .map_err(|e| format!("Failed serializing default assistant store: {e}"))?;
        let _ = fs::write(&path, serialized);
        return Ok(store);
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed reading store: {e}"))?;
    Ok(serde_json::from_str::<AssistantStore>(&raw).unwrap_or_default())
}

pub fn save_assistant_store(mut store: AssistantStore) -> Result<(), String> {
    if store.messages.len() > 120 {
        let drain_count = store.messages.len() - 120;
        store.messages.drain(..drain_count);
    }
    if store.tool_logs.len() > 300 {
        store.tool_logs.truncate(300);
    }
    let path = store_file_path()?;
    let serialized = serde_json::to_string_pretty(&store)
        .map_err(|e| format!("Failed serializing assistant store: {e}"))?;
    fs::write(&path, serialized).map_err(|e| format!("Failed saving assistant store: {e}"))
}

pub fn append_tool_audit_log(entry: ToolCallAuditEntry) -> Result<(), String> {
    let path = audit_jsonl_path()?;
    let line =
        serde_json::to_string(&entry).map_err(|e| format!("Failed encoding audit row: {e}"))?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| format!("Failed opening audit log: {e}"))?;
    writeln!(file, "{line}").map_err(|e| format!("Failed appending audit log: {e}"))
}

fn normalize_target_token(target: &str) -> String {
    let trimmed = target.trim().to_lowercase();
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return trimmed;
    }
    if let Some((scheme, _)) = trimmed.split_once(':') {
        if matches!(scheme, "ms-settings" | "ms-screenclip" | "shell") {
            return trimmed;
        }
    }
    if let Some(stem) = trimmed.rsplit(['/', '\\']).next() {
        if !stem.is_empty() {
            return stem.to_string();
        }
    }
    trimmed
}

fn contains_shell_injection(raw: &str) -> bool {
    let lower = raw.to_lowercase();
    lower.contains("runas")
        || lower.contains("format ")
        || lower.contains("diskpart")
        || lower.contains("&&")
        || lower.contains("||")
        || lower.contains(';')
        || lower.contains("$(")
        || lower.contains('`')
}

/// Pure 3-tier Safety Gate classifier (Phase 4) executed BEFORE any tool runs.
pub fn classify_tool_call(
    tool_name: &str,
    args: &serde_json::Value,
    config: &AssistantConfig,
) -> SafetyGateDecision {
    let raw_args = args.to_string();
    if contains_shell_injection(&raw_args) {
        return SafetyGateDecision {
            risk_tier: "confirm_required".to_string(),
            decision: "block".to_string(),
            reason: "Blocked suspicious shell operators or elevation arguments".to_string(),
        };
    }

    if let Some(override_confirm) = config.confirm_overrides.get(tool_name) {
        if *override_confirm {
            return SafetyGateDecision {
                risk_tier: "confirm_required".to_string(),
                decision: "confirm".to_string(),
                reason: format!("User policy requires confirmation for '{tool_name}'"),
            };
        }
    }

    match tool_name {
        "get_time_and_date"
        | "get_system_vitals"
        | "list_open_windows"
        | "list_sticky_notes"
        | "list_reminders"
        | "list_web_shortcuts"
        | "list_background_processes"
        | "list_installed_apps"
        | "list_pinned_dock_apps" => SafetyGateDecision {
            risk_tier: "safe_read".to_string(),
            decision: "allow".to_string(),
            reason: "Read-only inspection tool".to_string(),
        },

        "close_window"
        | "terminate_process"
        | "power_action"
        | "toggle_wifi"
        | "toggle_bluetooth"
        | "delete_sticky_note"
        | "delete_calendar_reminder"
        | "unpin_app_from_bottom_dock" => SafetyGateDecision {
            risk_tier: "confirm_required".to_string(),
            decision: "confirm".to_string(),
            reason: format!("Action '{tool_name}' changes system/data state destructively"),
        },

        "open_app" | "pin_app_to_bottom_dock" => {
            let target = args
                .get("target")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            let norm = normalize_target_token(target);
            let is_https = norm.starts_with("https://") || norm.starts_with("http://");
            let in_allowlist = config
                .allowlisted_apps
                .iter()
                .any(|allowed| normalize_target_token(allowed) == norm);

            if config.safety_mode == "strict" || (!in_allowlist && !is_https) {
                return SafetyGateDecision {
                    risk_tier: "confirm_required".to_string(),
                    decision: "confirm".to_string(),
                    reason: if in_allowlist || is_https {
                        "Strict mode requires confirmation before launching apps".to_string()
                    } else {
                        format!("'{target}' is outside the configured app allowlist")
                    },
                };
            }
            SafetyGateDecision {
                risk_tier: "safe_action".to_string(),
                decision: "allow".to_string(),
                reason: "App/link matches configured Safety Gate allowlist".to_string(),
            }
        }

        _ => {
            let override_allowed = config.confirm_overrides.get(tool_name) == Some(&false);
            if config.safety_mode == "strict" && !override_allowed {
                SafetyGateDecision {
                    risk_tier: "safe_action".to_string(),
                    decision: "confirm".to_string(),
                    reason: "Strict Safety Mode enabled".to_string(),
                }
            } else {
                SafetyGateDecision {
                    risk_tier: "safe_action".to_string(),
                    decision: "allow".to_string(),
                    reason: "Safe desktop/MilkyShell UI control".to_string(),
                }
            }
        }
    }
}

fn read_nvidia_gpu_cached() -> Option<(String, u64, u64, u64, u32)> {
    if let Ok(guard) = gpu_cache().lock() {
        if let (Some(cached), when) = &*guard {
            if when.elapsed() < Duration::from_secs(3) {
                return Some(cached.clone());
            }
        }
    }

    let mut cmd = Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu",
        "--format=csv,noheader,nounits",
    ]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let parsed = cmd.output().ok().and_then(|out| {
        if !out.status.success() {
            return None;
        }
        let line = String::from_utf8_lossy(&out.stdout)
            .lines()
            .next()
            .unwrap_or("")
            .trim()
            .to_string();
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() < 5 {
            return None;
        }
        let name = parts[0].to_string();
        let total = parts[1].parse::<u64>().ok()?;
        let used = parts[2].parse::<u64>().ok()?;
        let free = parts[3].parse::<u64>().ok()?;
        let util = parts[4].parse::<u32>().unwrap_or(0);
        Some((name, total, used, free, util))
    });

    if let Some(ref val) = parsed {
        if let Ok(mut guard) = gpu_cache().lock() {
            *guard = (Some(val.clone()), Instant::now());
        }
    }
    parsed
}

pub fn read_hardware_vitals() -> HardwareVitals {
    #[cfg(target_os = "windows")]
    let (ram_total_mb, ram_used_mb, ram_free_mb, uptime_mins) = unsafe {
        let mut mem = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut mem).is_ok() {
            let total = (mem.ullTotalPhys / (1024 * 1024)) as u64;
            let free = (mem.ullAvailPhys / (1024 * 1024)) as u64;
            let used = total.saturating_sub(free);
            let up = GetTickCount64() / 60_000;
            (total, used, free, up)
        } else {
            (0, 0, 0, 0)
        }
    };

    #[cfg(not(target_os = "windows"))]
    let (ram_total_mb, ram_used_mb, ram_free_mb, uptime_mins) = (16384, 8192, 8192, 60);

    let (gpu_name, vram_total_mb, vram_used_mb, vram_free_mb, gpu_util_pct) =
        read_nvidia_gpu_cached().unwrap_or_else(|| ("Unavailable".to_string(), 0, 0, 0, 0));

    HardwareVitals {
        ram_total_mb,
        ram_used_mb,
        ram_free_mb,
        gpu_name,
        vram_total_mb,
        vram_used_mb,
        vram_free_mb,
        gpu_util_pct,
        uptime_mins,
    }
}

fn find_ollama_binary() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let candidate = PathBuf::from(local).join("Programs\\Ollama\\ollama.exe");
            if candidate.exists() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
        let mut where_cmd = Command::new("where.exe");
        where_cmd.arg("ollama");
        where_cmd.creation_flags(CREATE_NO_WINDOW);
        if let Ok(out) = where_cmd.output() {
            if out.status.success() {
                if let Some(first) = String::from_utf8_lossy(&out.stdout).lines().next() {
                    let trimmed = first.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.to_string());
                    }
                }
            }
        }
        None
    }
    #[cfg(not(target_os = "windows"))]
    {
        Some("ollama".to_string())
    }
}

fn parse_http_host_and_prefix(base_url: &str) -> Result<(String, String), String> {
    let stripped = base_url
        .trim()
        .strip_prefix("http://")
        .or_else(|| base_url.trim().strip_prefix("https://"))
        .unwrap_or_else(|| base_url.trim());
    let (host_port, prefix) = match stripped.split_once('/') {
        Some((hp, rest)) => (hp.trim(), format!("/{}", rest.trim_matches('/'))),
        None => (stripped.trim(), String::new()),
    };
    if host_port.is_empty() {
        return Err("Empty HTTP endpoint host".to_string());
    }
    let resolved_host_port = if host_port.contains(':') {
        host_port.to_string()
    } else {
        format!("{host_port}:80")
    };
    Ok((
        resolved_host_port,
        if prefix == "/" { String::new() } else { prefix },
    ))
}

fn connect_loopback_http(host_port: &str, timeout: Duration) -> Result<TcpStream, String> {
    let addrs: Vec<SocketAddr> = host_port
        .to_socket_addrs()
        .map_err(|e| format!("Invalid address '{host_port}': {e}"))?
        .collect();
    let addr = addrs
        .into_iter()
        .next()
        .ok_or_else(|| format!("No socket address resolved for '{host_port}'"))?;
    let stream = TcpStream::connect_timeout(&addr, timeout)
        .map_err(|e| format!("Cannot connect to {host_port}: {e}"))?;
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(timeout));
    Ok(stream)
}

fn read_http_headers(reader: &mut BufReader<TcpStream>) -> Result<(u16, bool, Option<usize>), String> {
    let mut status_line = String::new();
    let n = reader
        .read_line(&mut status_line)
        .map_err(|e| format!("Failed reading HTTP status line: {e}"))?;
    if n == 0 {
        return Err("Empty HTTP response".to_string());
    }
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .unwrap_or(500);

    let mut is_chunked = false;
    let mut content_length: Option<usize> = None;

    loop {
        let mut line = String::new();
        let read = reader
            .read_line(&mut line)
            .map_err(|e| format!("Failed reading HTTP header: {e}"))?;
        if read == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if let Some((k, v)) = lower.split_once(':') {
            match k.trim() {
                "transfer-encoding" if v.contains("chunked") => is_chunked = true,
                "content-length" => {
                    content_length = v.trim().parse::<usize>().ok();
                }
                _ => {}
            }
        }
    }

    Ok((status_code, is_chunked, content_length))
}

fn decode_chunked_bytes(reader: &mut BufReader<TcpStream>) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let mut size_line = String::new();
        let read = reader
            .read_line(&mut size_line)
            .map_err(|e| format!("Chunked header read error: {e}"))?;
        if read == 0 {
            break;
        }
        let hex = size_line
            .trim()
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        if hex.is_empty() {
            continue;
        }
        let size = usize::from_str_radix(hex, 16)
            .map_err(|e| format!("Invalid chunk length '{hex}': {e}"))?;
        if size == 0 {
            let mut trailer = [0u8; 2];
            let _ = reader.read_exact(&mut trailer);
            break;
        }
        let mut buf = vec![0u8; size];
        reader
            .read_exact(&mut buf)
            .map_err(|e| format!("Chunk payload read error: {e}"))?;
        out.extend_from_slice(&buf);
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
    Ok(out)
}

fn http_request_json(
    base_url: &str,
    method: &str,
    path: &str,
    body_json: Option<&str>,
    timeout: Duration,
) -> Result<(u16, String), String> {
    let (host_port, prefix) = parse_http_host_and_prefix(base_url)?;
    let full_path = format!("{prefix}{path}");
    let mut stream = connect_loopback_http(&host_port, timeout)?;

    let body_bytes = body_json.unwrap_or("").as_bytes();
    let req = if body_json.is_some() {
        format!(
            "{method} {full_path} HTTP/1.1\r\nHost: {host_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body_bytes.len()
        )
    } else {
        format!(
            "{method} {full_path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\n\r\n"
        )
    };

    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("HTTP request write failed: {e}"))?;
    if !body_bytes.is_empty() {
        stream
            .write_all(body_bytes)
            .map_err(|e| format!("HTTP body write failed: {e}"))?;
    }
    let _ = stream.flush();

    let mut reader = BufReader::new(stream);
    let (status, is_chunked, content_length) = read_http_headers(&mut reader)?;

    let raw_bytes = if is_chunked {
        decode_chunked_bytes(&mut reader)?
    } else if let Some(len) = content_length {
        let mut buf = vec![0u8; len];
        reader
            .read_exact(&mut buf)
            .map_err(|e| format!("Failed reading exact HTTP body: {e}"))?;
        buf
    } else {
        let mut buf = Vec::new();
        let _ = reader.read_to_end(&mut buf);
        buf
    };

    Ok((status, String::from_utf8_lossy(&raw_bytes).to_string()))
}

fn http_stream_ndjson<F>(
    base_url: &str,
    path: &str,
    body_json: &str,
    timeout: Duration,
    mut on_line: F,
) -> Result<u16, String>
where
    F: FnMut(&str),
{
    let (host_port, prefix) = parse_http_host_and_prefix(base_url)?;
    let full_path = format!("{prefix}{path}");
    let mut stream = connect_loopback_http(&host_port, timeout)?;
    let body_bytes = body_json.as_bytes();
    let req = format!(
        "POST {full_path} HTTP/1.1\r\nHost: {host_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body_bytes.len()
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("Stream request write error: {e}"))?;
    stream
        .write_all(body_bytes)
        .map_err(|e| format!("Stream body write error: {e}"))?;
    let _ = stream.flush();

    let mut reader = BufReader::new(stream);
    let (status, is_chunked, _content_length) = read_http_headers(&mut reader)?;

    if is_chunked {
        let mut line_acc: Vec<u8> = Vec::new();
        loop {
            let mut size_line = String::new();
            let read = reader
                .read_line(&mut size_line)
                .map_err(|e| format!("Stream chunk header error: {e}"))?;
            if read == 0 {
                break;
            }
            let hex = size_line.trim().split(';').next().unwrap_or("").trim();
            if hex.is_empty() {
                continue;
            }
            let size = usize::from_str_radix(hex, 16)
                .map_err(|e| format!("Bad stream chunk size '{hex}': {e}"))?;
            if size == 0 {
                let mut trailer = [0u8; 2];
                let _ = reader.read_exact(&mut trailer);
                break;
            }
            let mut chunk = vec![0u8; size];
            reader
                .read_exact(&mut chunk)
                .map_err(|e| format!("Stream chunk body error: {e}"))?;
            let mut crlf = [0u8; 2];
            let _ = reader.read_exact(&mut crlf);

            line_acc.extend_from_slice(&chunk);
            while let Some(pos) = line_acc.iter().position(|b| *b == b'\n') {
                let line_bytes: Vec<u8> = line_acc.drain(..=pos).collect();
                let line_str = String::from_utf8_lossy(&line_bytes).trim().to_string();
                if !line_str.is_empty() {
                    on_line(&line_str);
                }
            }
        }
        if !line_acc.is_empty() {
            let tail = String::from_utf8_lossy(&line_acc).trim().to_string();
            if !tail.is_empty() {
                on_line(&tail);
            }
        }
    } else {
        loop {
            let mut line = String::new();
            let n = reader.read_line(&mut line).unwrap_or(0);
            if n == 0 {
                break;
            }
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                on_line(trimmed);
            }
        }
    }

    Ok(status)
}

pub fn get_runtime_status(config: &AssistantConfig) -> AssistantRuntimeStatus {
    let hardware = read_hardware_vitals();
    let ollama_installed = find_ollama_binary().is_some();

    let mut ollama_running = false;
    let mut installed_models = Vec::new();
    let mut loaded_map: HashMap<String, u64> = HashMap::new();
    let mut loaded_models = Vec::new();
    let mut last_error = None;

    match http_request_json(
        &config.ollama_base_url,
        "GET",
        "/api/ps",
        None,
        Duration::from_millis(650),
    ) {
        Ok((200, body)) => {
            ollama_running = true;
            if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&body) {
                if let Some(arr) = parsed.get("models").and_then(|v| v.as_array()) {
                    for m in arr {
                        let name = m
                            .get("name")
                            .or_else(|| m.get("model"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let vram_bytes = m
                            .get("size_vram")
                            .and_then(|v| v.as_u64())
                            .unwrap_or(0);
                        if !name.is_empty() {
                            loaded_models.push(name.clone());
                            loaded_map.insert(name, vram_bytes / (1024 * 1024));
                        }
                    }
                }
            }
        }
        Ok((code, body)) => {
            last_error = Some(format!("Ollama /api/ps HTTP {code}: {body}"));
        }
        Err(e) => {
            last_error = Some(e);
        }
    }

    if let Ok((200, tags_body)) = http_request_json(
        &config.ollama_base_url,
        "GET",
        "/api/tags",
        None,
        Duration::from_millis(750),
    ) {
        ollama_running = true;
        last_error = None;
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&tags_body) {
            if let Some(arr) = parsed.get("models").and_then(|v| v.as_array()) {
                for m in arr {
                    let name = m
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    if name.is_empty() {
                        continue;
                    }
                    let size_mb = m
                        .get("size")
                        .and_then(|v| v.as_u64())
                        .unwrap_or(0)
                        / (1024 * 1024);
                    let details = m.get("details");
                    let parameter_size = details
                        .and_then(|d| d.get("parameter_size"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let quantization = details
                        .and_then(|d| d.get("quantization_level"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let vram_mb = loaded_map.get(&name).copied().unwrap_or(0);
                    let is_loaded = loaded_map.contains_key(&name);

                    installed_models.push(OllamaModelInfo {
                        name,
                        size_mb,
                        parameter_size,
                        quantization,
                        is_loaded,
                        vram_mb,
                    });
                }
            }
        }
    }

    let sidecar_running = http_request_json(
        &config.voice_sidecar_url,
        "GET",
        "/health",
        None,
        Duration::from_millis(180),
    )
    .map(|(code, _)| code == 200)
    .unwrap_or(false);

    AssistantRuntimeStatus {
        ollama_installed,
        ollama_running,
        sidecar_running,
        loaded_models,
        installed_models,
        hardware,
        last_error,
    }
}

pub fn start_ollama_daemon(base_url: &str) -> Result<bool, String> {
    if http_request_json(base_url, "GET", "/api/tags", None, Duration::from_millis(350))
        .map(|(c, _)| c == 200)
        .unwrap_or(false)
    {
        return Ok(true);
    }

    let bin = find_ollama_binary()
        .ok_or_else(|| "Ollama executable not found in PATH or AppData\\Local\\Programs\\Ollama".to_string())?;

    let mut cmd = Command::new(&bin);
    cmd.arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    cmd.spawn()
        .map_err(|e| format!("Failed starting Ollama daemon: {e}"))?;

    for _ in 0..16 {
        thread::sleep(Duration::from_millis(200));
        if http_request_json(base_url, "GET", "/api/tags", None, Duration::from_millis(300))
            .map(|(c, _)| c == 200)
            .unwrap_or(false)
        {
            return Ok(true);
        }
    }

    Err("Started Ollama process, waiting for http://127.0.0.1:11434 to bind".to_string())
}

pub fn unload_loaded_models(config: &AssistantConfig) -> Result<Vec<String>, String> {
    let mut unloaded = Vec::new();
    let mut candidates: HashSet<String> = HashSet::new();
    candidates.insert(config.active_model.clone());
    candidates.insert(config.gaming_cpu_model.clone());

    if let Ok((200, body)) = http_request_json(
        &config.ollama_base_url,
        "GET",
        "/api/ps",
        None,
        Duration::from_millis(600),
    ) {
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&body) {
            if let Some(arr) = parsed.get("models").and_then(|v| v.as_array()) {
                for m in arr {
                    if let Some(name) = m
                        .get("name")
                        .or_else(|| m.get("model"))
                        .and_then(|v| v.as_str())
                    {
                        candidates.insert(name.to_string());
                    }
                }
            }
        }
    }

    for model in candidates {
        let payload = serde_json::json!({
            "model": model,
            "keep_alive": 0
        })
        .to_string();
        if let Ok((200, _)) = http_request_json(
            &config.ollama_base_url,
            "POST",
            "/api/generate",
            Some(&payload),
            Duration::from_secs(3),
        ) {
            unloaded.push(model);
        }
    }

    Ok(unloaded)
}

pub fn pull_ollama_model_stream(
    app: &AppHandle,
    base_url: &str,
    model: &str,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "model": model,
        "stream": true
    })
    .to_string();

    let mut error_msg: Option<String> = None;
    let status = http_stream_ndjson(
        base_url,
        "/api/pull",
        &payload,
        Duration::from_secs(300),
        |line| {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(line) {
                if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
                    error_msg = Some(err.to_string());
                }
                let st = val
                    .get("status")
                    .and_then(|v| v.as_str())
                    .unwrap_or("pulling")
                    .to_string();
                let completed = val.get("completed").and_then(|v| v.as_u64()).unwrap_or(0);
                let total = val.get("total").and_then(|v| v.as_u64()).unwrap_or(0);
                let _ = app.emit_to(
                    "desktop-canvas",
                    "milkyshell:assistant-pull",
                    AssistantPullEvent {
                        model: model.to_string(),
                        status: st,
                        completed,
                        total,
                    },
                );
            }
        },
    )?;

    if let Some(err) = error_msg {
        return Err(err);
    }
    if status >= 400 {
        return Err(format!("Ollama pull failed with HTTP {status}"));
    }
    Ok(())
}

/// Extracts fallback `<tool_call>{...}</tool_call>` blocks if a tiny `0.8b`/`2b`
/// model emits inline JSON tool tags instead of populating `message.tool_calls`.
pub fn extract_inline_tool_calls(text: &str) -> (String, Vec<ProposedToolCall>) {
    let mut parsed = Vec::new();
    let mut cleaned = String::new();
    let mut cursor = text;

    while let Some(start) = cursor.find("<tool_call>") {
        let before = &cursor[..start];
        cleaned.push_str(before);
        let after_open = &cursor[start + "<tool_call>".len()..];
        if let Some(end) = after_open.find("</tool_call>") {
            let inner = after_open[..end].trim();
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(inner) {
                if let Some(name) = val.get("name").and_then(|v| v.as_str()) {
                    let arguments = val
                        .get("arguments")
                        .cloned()
                        .unwrap_or_else(|| serde_json::json!({}));
                    parsed.push(ProposedToolCall {
                        name: name.to_string(),
                        arguments,
                    });
                }
            }
            cursor = &after_open[end + "</tool_call>".len()..];
        } else {
            cleaned.push_str("<tool_call>");
            cursor = after_open;
            break;
        }
    }
    cleaned.push_str(cursor);
    (cleaned.trim().to_string(), parsed)
}

fn parse_tool_calls_value(arr: &[serde_json::Value]) -> Vec<ProposedToolCall> {
    let mut out = Vec::new();
    for item in arr {
        let fn_obj = item.get("function").unwrap_or(item);
        let Some(name) = fn_obj.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let raw_args = fn_obj.get("arguments");
        let arguments = match raw_args {
            Some(serde_json::Value::String(s)) => {
                serde_json::from_str::<serde_json::Value>(s).unwrap_or_else(|_| serde_json::json!({}))
            }
            Some(other) => other.clone(),
            None => serde_json::json!({}),
        };
        out.push(ProposedToolCall {
            name: name.to_string(),
            arguments,
        });
    }
    out
}

pub fn run_ollama_chat_turn(
    app: &AppHandle,
    config: &AssistantConfig,
    history: Vec<OllamaHistoryMessage>,
    tools_schema: Vec<serde_json::Value>,
    system_context: String,
    turn_id: String,
) -> Result<OllamaTurnResponse, String> {
    let started = Instant::now();
    let is_gaming = config.mode == "gaming";
    let model = if is_gaming {
        config.gaming_cpu_model.clone()
    } else {
        config.active_model.clone()
    };

    let mut messages_json = Vec::with_capacity(history.len() + 1);
    messages_json.push(serde_json::json!({
        "role": "system",
        "content": system_context
    }));
    for m in history {
        let mut obj = serde_json::json!({
            "role": m.role,
            "content": m.content
        });
        if let Some(tcalls) = m.tool_calls {
            obj["tool_calls"] = serde_json::Value::Array(tcalls);
        }
        if let Some(tname) = m.tool_name {
            obj["tool_name"] = serde_json::Value::String(tname);
        }
        messages_json.push(obj);
    }

    let mut options = serde_json::json!({
        "temperature": 0.2,
        "num_ctx": 4096
    });
    if is_gaming {
        options["num_gpu"] = serde_json::json!(0);
    }

    let keep_alive = if is_gaming { "2m" } else { "5m" };
    let payload = serde_json::json!({
        "model": model,
        "messages": messages_json,
        "tools": tools_schema,
        "stream": true,
        "think": config.think_enabled,
        "keep_alive": keep_alive,
        "options": options
    })
    .to_string();

    let mut content_acc = String::new();
    let mut thinking_acc = String::new();
    let mut tool_calls_acc: Vec<ProposedToolCall> = Vec::new();
    let mut done_reason = "stop".to_string();
    let mut ollama_err: Option<String> = None;

    let status = http_stream_ndjson(
        &config.ollama_base_url,
        "/api/chat",
        &payload,
        Duration::from_secs(90),
        |line| {
            let Ok(chunk) = serde_json::from_str::<serde_json::Value>(line) else {
                return;
            };
            if let Some(err) = chunk.get("error").and_then(|v| v.as_str()) {
                ollama_err = Some(err.to_string());
                return;
            }
            if let Some(reason) = chunk.get("done_reason").and_then(|v| v.as_str()) {
                if !reason.is_empty() {
                    done_reason = reason.to_string();
                }
            }
            if let Some(msg) = chunk.get("message") {
                let delta = msg
                    .get("content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let thinking_delta = msg
                    .get("thinking")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                if !delta.is_empty() || !thinking_delta.is_empty() {
                    content_acc.push_str(&delta);
                    thinking_acc.push_str(&thinking_delta);
                    let _ = app.emit_to(
                        "desktop-canvas",
                        "milkyshell:assistant-token",
                        AssistantStreamEvent {
                            turn_id: turn_id.clone(),
                            delta,
                            thinking_delta,
                        },
                    );
                }

                if let Some(arr) = msg.get("tool_calls").and_then(|v| v.as_array()) {
                    let parsed = parse_tool_calls_value(arr);
                    if !parsed.is_empty() {
                        tool_calls_acc.extend(parsed);
                    }
                }
            }
        },
    )?;

    if let Some(err) = ollama_err {
        return Err(err);
    }
    if status >= 400 {
        return Err(format!("Ollama chat HTTP {status}"));
    }

    let (cleaned_content, inline_calls) = extract_inline_tool_calls(&content_acc);
    if tool_calls_acc.is_empty() && !inline_calls.is_empty() {
        tool_calls_acc = inline_calls;
    }

    Ok(OllamaTurnResponse {
        assistant_content: cleaned_content,
        thinking_content: thinking_acc,
        tool_calls: tool_calls_acc,
        model_used: model,
        duration_ms: started.elapsed().as_millis() as u64,
        done_reason,
    })
}

/// Builds Phase 8 JSONL training records (`training_data.jsonl`) from successful chat + tool turns.
pub fn build_training_jsonl_lines(store: &AssistantStore) -> Vec<String> {
    let mut lines = Vec::new();
    let msgs = &store.messages;

    for idx in 0..msgs.len() {
        let msg = &msgs[idx];
        if msg.role != "assistant" || msg.tool_calls.is_empty() {
            continue;
        }
        let Some(prev_user) = msgs[..idx].iter().rev().find(|m| m.role == "user") else {
            continue;
        };

        let ok_calls: Vec<serde_json::Value> = msg
            .tool_calls
            .iter()
            .filter(|tc| tc.status == "executed" || tc.status == "confirmed")
            .map(|tc| {
                serde_json::json!({
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": tc.arguments
                    }
                })
            })
            .collect();

        if ok_calls.is_empty() {
            continue;
        }

        let record = serde_json::json!({
            "messages": [
                {
                    "role": "system",
                    "content": store.config.custom_system_prompt
                },
                {
                    "role": "user",
                    "content": prev_user.content
                },
                {
                    "role": "assistant",
                    "content": msg.content,
                    "tool_calls": ok_calls
                }
            ]
        });

        if let Ok(line) = serde_json::to_string(&record) {
            lines.push(line);
        }
    }

    lines
}

pub fn export_phase8_training_jsonl() -> Result<TrainingExportResult, String> {
    let store = load_assistant_store()?;
    let lines = build_training_jsonl_lines(&store);
    let path = assistant_dir()?.join("training_data.jsonl");
    let content = if lines.is_empty() {
        String::new()
    } else {
        format!("{}\n", lines.join("\n"))
    };
    fs::write(&path, content).map_err(|e| format!("Failed writing training_data.jsonl: {e}"))?;
    Ok(TrainingExportResult {
        path: path.to_string_lossy().to_string(),
        record_count: lines.len(),
    })
}

pub fn clear_assistant_history_store() -> Result<AssistantStore, String> {
    let mut store = load_assistant_store()?;
    store.messages.clear();
    store.tool_logs.clear();
    save_assistant_store(store.clone())?;
    Ok(store)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safety_gate_requires_confirm_for_destructive_actions() {
        let cfg = AssistantConfig::default();
        for risky in [
            "power_action",
            "terminate_process",
            "close_window",
            "toggle_wifi",
            "toggle_bluetooth",
            "delete_sticky_note",
            "delete_calendar_reminder",
            "unpin_app_from_bottom_dock",
        ] {
            let decision = classify_tool_call(risky, &serde_json::json!({}), &cfg);
            assert_eq!(decision.risk_tier, "confirm_required");
            assert_eq!(decision.decision, "confirm");
        }
    }

    #[test]
    fn safety_gate_checks_dock_pinning_allowlist() {
        let cfg = AssistantConfig::default();
        let allowed_pin = classify_tool_call(
            "pin_app_to_bottom_dock",
            &serde_json::json!({ "target": "calc.exe", "openNow": true }),
            &cfg,
        );
        assert_eq!(allowed_pin.decision, "allow");
        assert_eq!(allowed_pin.risk_tier, "safe_action");

        let unknown_pin = classify_tool_call(
            "pin_app_to_bottom_dock",
            &serde_json::json!({ "target": "C:\\Tools\\custom_app.exe", "openNow": false }),
            &cfg,
        );
        assert_eq!(unknown_pin.decision, "confirm");
        assert_eq!(unknown_pin.risk_tier, "confirm_required");
    }

    #[test]
    fn safety_gate_allows_known_app_and_flags_unknown_exe() {
        let cfg = AssistantConfig::default();
        let ok = classify_tool_call(
            "open_app",
            &serde_json::json!({ "target": "C:\\Windows\\System32\\notepad.exe" }),
            &cfg,
        );
        assert_eq!(ok.decision, "allow");
        assert_eq!(ok.risk_tier, "safe_action");

        let unknown = classify_tool_call(
            "open_app",
            &serde_json::json!({ "target": "C:\\Temp\\random_installer.exe" }),
            &cfg,
        );
        assert_eq!(unknown.decision, "confirm");
        assert_eq!(unknown.risk_tier, "confirm_required");

        let blocked = classify_tool_call(
            "open_app",
            &serde_json::json!({ "target": "powershell.exe; Start-Process -Verb runas" }),
            &cfg,
        );
        assert_eq!(blocked.decision, "block");
    }

    #[test]
    fn parses_qwen_inline_tool_call_fallback_cleanly() {
        let sample = "Checking memory now.\n<tool_call>{\"name\":\"get_system_vitals\",\"arguments\":{\"verbose\":true}}</tool_call>";
        let (cleaned, calls) = extract_inline_tool_calls(sample);
        assert_eq!(cleaned, "Checking memory now.");
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].name, "get_system_vitals");
        assert_eq!(calls[0].arguments["verbose"], true);
    }

    #[test]
    fn exports_valid_phase8_jsonl_records() {
        let mut store = AssistantStore::default();
        store.messages.push(ChatMessageEntry {
            id: "u1".to_string(),
            role: "user".to_string(),
            content: "Tile my windows side by side".to_string(),
            timestamp_ms: 1000,
            model_used: "qwen3.5:2b".to_string(),
            tool_calls: vec![],
        });
        store.messages.push(ChatMessageEntry {
            id: "a1".to_string(),
            role: "assistant".to_string(),
            content: "Tiled open windows side-by-side.".to_string(),
            timestamp_ms: 1002,
            model_used: "qwen3.5:2b".to_string(),
            tool_calls: vec![
                ChatToolCallRef {
                    id: "tc1".to_string(),
                    name: "tile_windows".to_string(),
                    arguments: serde_json::json!({ "layout": "side-by-side" }),
                    status: "executed".to_string(),
                    risk_tier: "safe_action".to_string(),
                    summary: "Tiled 3 windows".to_string(),
                    duration_ms: 14,
                },
                ChatToolCallRef {
                    id: "tc2".to_string(),
                    name: "power_action".to_string(),
                    arguments: serde_json::json!({ "action": "shutdown" }),
                    status: "denied".to_string(),
                    risk_tier: "confirm_required".to_string(),
                    summary: "Denied by user".to_string(),
                    duration_ms: 0,
                },
            ],
        });

        let lines = build_training_jsonl_lines(&store);
        assert_eq!(lines.len(), 1);
        let parsed: serde_json::Value = serde_json::from_str(&lines[0]).unwrap();
        let tool_calls = parsed["messages"][2]["tool_calls"].as_array().unwrap();
        assert_eq!(tool_calls.len(), 1);
        assert_eq!(tool_calls[0]["function"]["name"], "tile_windows");
    }
}
