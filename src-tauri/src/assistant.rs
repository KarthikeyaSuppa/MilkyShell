use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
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
use windows::Win32::System::SystemInformation::GetTickCount64;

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

fn default_model_preset() -> String {
    "balanced-4gb".to_string()
}

fn default_ears_model() -> String {
    "faster-whisper-base-cpu".to_string()
}

fn default_voice_model() -> String {
    "windows-sapi".to_string()
}

fn default_widget_coder_model() -> String {
    "llama-3.3-70b-versatile".to_string()
}

fn default_temperature() -> f32 {
    0.2
}

fn default_top_p() -> f32 {
    0.9
}

fn default_max_tokens() -> u32 {
    4096
}

fn default_ptt_hotkey() -> String {
    "Ctrl+Alt+Space".to_string()
}

fn default_ptt_behavior() -> String {
    "hold".to_string()
}

fn default_groq_endpoint() -> String {
    "https://api.groq.com/openai/v1".to_string()
}

fn default_coder_provider() -> String {
    "groq".to_string()
}

fn default_coder_base_url() -> String {
    "https://generativelanguage.googleapis.com/v1beta/openai".to_string()
}

fn default_widget_guidelines() -> String {
    crate::widget_rag::DEFAULT_WIDGET_GUIDELINES.to_string()
}

fn default_ai_engine_mode() -> String {
    "offline".to_string()
}

fn default_groq_chat_model() -> String {
    "openai/gpt-oss-120b".to_string()
}

fn default_groq_stt_model() -> String {
    "whisper-large-v3-turbo".to_string()
}

fn default_personal_vocabulary() -> Vec<String> {
    vec![
        "MilkyShell".to_string(),
        "MilkyWatch".to_string(),
        "Milky".to_string(),
        "Ollama".to_string(),
        "Qwen".to_string(),
    ]
}

fn default_allowlisted_directories() -> Vec<String> {
    crate::guardrails::default_allowlisted_search_roots()
        .into_iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect()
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
    #[serde(default = "default_model_preset")]
    pub model_preset: String,
    #[serde(default = "default_ears_model")]
    pub ears_model: String,
    #[serde(default = "default_voice_model")]
    pub voice_model: String,
    #[serde(default = "default_widget_coder_model")]
    pub widget_coder_model: String,
    #[serde(default = "default_temperature")]
    pub temperature: f32,
    #[serde(default = "default_top_p")]
    pub top_p: f32,
    #[serde(default = "default_max_tokens")]
    pub max_tokens: u32,
    #[serde(default = "default_ptt_hotkey")]
    pub ptt_hotkey: String,
    #[serde(default = "default_ptt_behavior")]
    pub ptt_behavior: String,
    #[serde(default)]
    pub allow_fullscreen_ptt_pill: bool,
    #[serde(default = "default_personal_vocabulary")]
    pub personal_vocabulary: Vec<String>,
    #[serde(default = "default_allowlisted_directories")]
    pub allowlisted_directories: Vec<String>,
    #[serde(default = "default_groq_endpoint")]
    pub groq_base_url: String,
    #[serde(default)]
    pub groq_api_key: String,
    #[serde(default = "default_coder_provider")]
    pub coder_provider: String, // "groq" | "gemini" | "openrouter" | "cerebras" | "mistral" | "local-ollama" | "custom"
    #[serde(default = "default_coder_base_url")]
    pub coder_base_url: String,
    #[serde(default)]
    pub coder_api_key: String,
    #[serde(default = "default_widget_guidelines")]
    pub custom_widget_guidelines: String,
    #[serde(default)]
    pub gmail_client_id: String,
    #[serde(default)]
    pub gmail_access_token: String,
    #[serde(default)]
    pub gmail_refresh_token: String,
    #[serde(default = "default_ai_engine_mode")]
    pub ai_engine_mode: String, // "online" | "offline"
    #[serde(default = "default_groq_chat_model")]
    pub groq_chat_model: String,
    #[serde(default = "default_groq_stt_model")]
    pub groq_stt_model: String,
    #[serde(default)]
    pub last_cloud_transition_reason: String,
    #[serde(default)]
    pub last_cloud_transition_at: u64,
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
            model_preset: default_model_preset(),
            ears_model: default_ears_model(),
            voice_model: default_voice_model(),
            widget_coder_model: default_widget_coder_model(),
            temperature: default_temperature(),
            top_p: default_top_p(),
            max_tokens: default_max_tokens(),
            ptt_hotkey: default_ptt_hotkey(),
            ptt_behavior: default_ptt_behavior(),
            allow_fullscreen_ptt_pill: false,
            personal_vocabulary: default_personal_vocabulary(),
            allowlisted_directories: default_allowlisted_directories(),
            groq_base_url: default_groq_endpoint(),
            groq_api_key: String::new(),
            coder_provider: default_coder_provider(),
            coder_base_url: default_coder_base_url(),
            coder_api_key: String::new(),
            custom_widget_guidelines: default_widget_guidelines(),
            gmail_client_id: String::new(),
            gmail_access_token: String::new(),
            gmail_refresh_token: String::new(),
            ai_engine_mode: default_ai_engine_mode(),
            groq_chat_model: default_groq_chat_model(),
            groq_stt_model: default_groq_stt_model(),
            last_cloud_transition_reason: String::new(),
            last_cloud_transition_at: 0,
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
    #[serde(default)]
    pub tool_call_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposedToolCall {
    #[serde(default)]
    pub id: Option<String>,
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
    #[serde(default)]
    pub provider_used: String,
    #[serde(default)]
    pub fallback_from_cloud_reason: Option<String>,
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

pub fn load_assistant_store() -> Result<AssistantStore, String> {
    crate::db::load_assistant_store_db()
}

pub fn save_assistant_store(store: AssistantStore) -> Result<(), String> {
    crate::db::save_assistant_store_db(&store)
}

pub fn append_tool_audit_log(entry: ToolCallAuditEntry) -> Result<(), String> {
    crate::db::append_audit_log_db(&entry)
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

fn contains_red_blocked_operation(tool_name: &str, raw_args: &str) -> Option<&'static str> {
    let lower_tool = tool_name.trim().to_lowercase();
    if matches!(
        lower_tool.as_str(),
        "run_powershell" | "run_cmd" | "exec_shell" | "run_admin" | "read_cookies" | "modify_system_file"
    ) {
        return Some("Hard-blocked tool category (arbitrary shell / admin / system file access)");
    }

    let lower = raw_args.to_lowercase();
    let norm = lower.replace("\\\\", "/").replace('\\', "/");
    if lower.contains("runas")
        || lower.contains("format ")
        || lower.contains("diskpart")
        || lower.contains("&&")
        || lower.contains("||")
        || lower.contains(';')
        || lower.contains("$(")
        || lower.contains('`')
        || lower.contains("powershell")
        || lower.contains("pwsh")
        || lower.contains("schtasks")
    {
        return Some("Hard-blocked shell operator, PowerShell, or privilege escalation argument");
    }

    let is_app_launch = matches!(
        lower_tool.as_str(),
        "open_app" | "pin_app_to_bottom_dock" | "unpin_app_from_bottom_dock"
    );
    if norm.contains(".ssh")
        || norm.contains("id_rsa")
        || norm.contains("id_ed25519")
        || norm.contains("/.env")
        || norm.contains(".env\"")
        || norm.ends_with(".env")
        || norm.contains("login data")
        || norm.contains("cookies")
        || norm.contains("prefetch")
        || (!is_app_launch && (norm.contains("c:/windows/system32") || norm.contains("/windows/temp")))
    {
        return Some("Hard-blocked sensitive path (.ssh, .env, browser cookies, or Windows system files)");
    }
    None
}

/// Pure 3-tier Safety Gate classifier executed strictly in Rust BEFORE any tool runs.
pub fn classify_tool_call(
    tool_name: &str,
    args: &serde_json::Value,
    config: &AssistantConfig,
) -> SafetyGateDecision {
    let raw_args = args.to_string();
    if let Some(reason) = contains_red_blocked_operation(tool_name, &raw_args) {
        return SafetyGateDecision {
            risk_tier: "confirm_required".to_string(),
            decision: "block".to_string(),
            reason: reason.to_string(),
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
        | "list_pinned_dock_apps"
        | "list_space_docks"
        | "list_widget_layouts"
        | "list_windows_notifications"
        | "safe_search_files"
        | "widget_storage_read"
        | "list_gmail_messages" => SafetyGateDecision {
            risk_tier: "safe_read".to_string(),
            decision: "allow".to_string(),
            reason: "Green Auto-Run: read-only inspection tool".to_string(),
        },

        "close_window"
        | "terminate_process"
        | "power_action"
        | "schedule_power_countdown"
        | "toggle_wifi"
        | "toggle_bluetooth"
        | "delete_sticky_note"
        | "delete_calendar_reminder"
        | "unpin_app_from_bottom_dock"
        | "save_generated_widget"
        | "compose_email_draft"
        | "send_email"
        | "modify_email" => SafetyGateDecision {
            risk_tier: "confirm_required".to_string(),
            decision: "confirm".to_string(),
            reason: format!("Yellow Gate: action '{tool_name}' requires explicit Yes/No modal approval"),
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
                    reason: "Green Auto-Run: safe desktop/MilkyShell UI control".to_string(),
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
    let profile = crate::guardrails::detect_hardware_profile();
    #[cfg(target_os = "windows")]
    let uptime_mins = unsafe { GetTickCount64() / 60_000 };
    #[cfg(not(target_os = "windows"))]
    let uptime_mins = 60;

    let (gpu_name, vram_total_mb, vram_used_mb, vram_free_mb, gpu_util_pct) =
        if profile.detection_backend == "nvml" || profile.vram_total_mb > 0 {
            (
                profile.gpu_name,
                profile.vram_total_mb,
                profile.vram_used_mb,
                profile.vram_free_mb,
                profile.gpu_util_pct,
            )
        } else {
            read_nvidia_gpu_cached().unwrap_or((profile.gpu_name, 0, 0, 0, 0))
        };

    HardwareVitals {
        ram_total_mb: profile.ram_total_mb,
        ram_used_mb: profile.ram_used_mb,
        ram_free_mb: profile.ram_free_mb,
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
                        id: None,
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
        let id = item
            .get("id")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        out.push(ProposedToolCall {
            id,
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
    quarantine_no_tools: bool,
) -> Result<OllamaTurnResponse, String> {
    let started = Instant::now();
    let is_gaming = config.mode == "gaming";
    let model = if is_gaming {
        config.gaming_cpu_model.clone()
    } else {
        config.active_model.clone()
    };

    let effective_tools: Vec<serde_json::Value> = if quarantine_no_tools {
        Vec::new()
    } else {
        tools_schema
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
        if !quarantine_no_tools {
            if let Some(tcalls) = m.tool_calls {
                obj["tool_calls"] = serde_json::Value::Array(tcalls);
            }
            if let Some(tname) = m.tool_name {
                obj["tool_name"] = serde_json::Value::String(tname);
            }
        }
        messages_json.push(obj);
    }

    let mut options = serde_json::json!({
        "temperature": config.temperature,
        "top_p": config.top_p,
        "num_predict": config.max_tokens,
        "num_ctx": 4096
    });
    if is_gaming {
        options["num_gpu"] = serde_json::json!(0);
    }

    let keep_alive = if is_gaming { "2m" } else { "5m" };
    let payload = serde_json::json!({
        "model": model,
        "messages": messages_json,
        "tools": effective_tools,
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

                if !quarantine_no_tools {
                    if let Some(arr) = msg.get("tool_calls").and_then(|v| v.as_array()) {
                        let parsed = parse_tool_calls_value(arr);
                        if !parsed.is_empty() {
                            tool_calls_acc.extend(parsed);
                        }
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
    if !quarantine_no_tools && tool_calls_acc.is_empty() && !inline_calls.is_empty() {
        tool_calls_acc = inline_calls;
    }

    Ok(OllamaTurnResponse {
        assistant_content: cleaned_content,
        thinking_content: thinking_acc,
        tool_calls: if quarantine_no_tools { Vec::new() } else { tool_calls_acc },
        model_used: model,
        duration_ms: started.elapsed().as_millis() as u64,
        done_reason,
        provider_used: "ollama".to_string(),
        fallback_from_cloud_reason: None,
    })
}

pub fn run_groq_chat_turn(
    app: &AppHandle,
    config: &AssistantConfig,
    history: &[OllamaHistoryMessage],
    tools_schema: &[serde_json::Value],
    system_context: &str,
    turn_id: &str,
    quarantine_no_tools: bool,
) -> Result<OllamaTurnResponse, String> {
    let key = config.groq_api_key.trim();
    if key.is_empty() {
        return Err("Groq API key is missing. Add your gsk_... key in Settings -> Online Mode.".to_string());
    }
    let clean_model = if config.groq_chat_model.trim().is_empty() {
        default_groq_chat_model()
    } else {
        config
            .groq_chat_model
            .trim()
            .strip_prefix("groq/")
            .unwrap_or(config.groq_chat_model.trim())
            .to_string()
    };

    let started = Instant::now();
    let endpoint = format!("{}/chat/completions", config.groq_base_url.trim_end_matches('/'));
    validate_https_cloud_url(&endpoint)?;

    let mut messages_json = Vec::with_capacity(history.len() + 1);
    messages_json.push(serde_json::json!({
        "role": "system",
        "content": system_context
    }));

    for m in history {
        if m.role == "tool" {
            messages_json.push(serde_json::json!({
                "role": "tool",
                "tool_call_id": m.tool_call_id.clone().unwrap_or_else(|| "call_0".to_string()),
                "name": m.tool_name.clone().unwrap_or_else(|| "tool".to_string()),
                "content": m.content
            }));
            continue;
        }
        let mut obj = serde_json::json!({
            "role": m.role,
            "content": m.content
        });
        if !quarantine_no_tools {
            if let Some(tcalls) = &m.tool_calls {
                let normalized_calls: Vec<serde_json::Value> = tcalls
                    .iter()
                    .enumerate()
                    .map(|(idx, tc)| {
                        let fn_obj = tc.get("function").unwrap_or(tc);
                        let fname = fn_obj.get("name").and_then(|v| v.as_str()).unwrap_or("tool");
                        let raw_args = fn_obj.get("arguments");
                        let args_str = match raw_args {
                            Some(serde_json::Value::String(s)) => s.clone(),
                            Some(other) => other.to_string(),
                            None => "{}".to_string(),
                        };
                        let tc_id = tc
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| format!("call_{idx}"));
                        serde_json::json!({
                            "id": tc_id,
                            "type": "function",
                            "function": {
                                "name": fname,
                                "arguments": args_str
                            }
                        })
                    })
                    .collect();
                obj["tool_calls"] = serde_json::Value::Array(normalized_calls);
            }
        }
        messages_json.push(obj);
    }

    let mut body = serde_json::json!({
        "model": clean_model,
        "temperature": config.temperature.clamp(0.0, 1.0),
        "top_p": config.top_p,
        "max_tokens": config.max_tokens.clamp(512, 4096),
        "messages": messages_json
    });
    if !quarantine_no_tools && !tools_schema.is_empty() {
        body["tools"] = serde_json::Value::Array(tools_schema.to_vec());
        body["tool_choice"] = serde_json::json!("auto");
    }

    let envelope = serde_json::json!({
        "endpoint": endpoint,
        "apiKey": key,
        "method": "POST",
        "bodyJson": body.to_string()
    })
    .to_string();

    let resp_val = run_windows_https_json(&envelope)?;
    let msg = resp_val
        .pointer("/choices/0/message")
        .cloned()
        .unwrap_or_else(|| serde_json::json!({}));
    let raw_content = msg
        .get("content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let stripped = strip_reasoning_tags(&raw_content);
    let (cleaned_content, inline_calls) = extract_inline_tool_calls(&stripped);

    let mut tool_calls_acc = if !quarantine_no_tools {
        msg.get("tool_calls")
            .and_then(|v| v.as_array())
            .map(|arr| parse_tool_calls_value(arr))
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    if !quarantine_no_tools && tool_calls_acc.is_empty() && !inline_calls.is_empty() {
        tool_calls_acc = inline_calls;
    }

    let done_reason = resp_val
        .pointer("/choices/0/finish_reason")
        .and_then(|v| v.as_str())
        .unwrap_or("stop")
        .to_string();

    if !cleaned_content.is_empty() {
        let _ = app.emit_to(
            "desktop-canvas",
            "milkyshell:assistant-token",
            AssistantStreamEvent {
                turn_id: turn_id.to_string(),
                delta: cleaned_content.clone(),
                thinking_delta: String::new(),
            },
        );
    }

    Ok(OllamaTurnResponse {
        assistant_content: cleaned_content,
        thinking_content: String::new(),
        tool_calls: if quarantine_no_tools { Vec::new() } else { tool_calls_acc },
        model_used: clean_model,
        duration_ms: started.elapsed().as_millis() as u64,
        done_reason,
        provider_used: "groq".to_string(),
        fallback_from_cloud_reason: None,
    })
}

pub fn run_hybrid_chat_turn(
    app: &AppHandle,
    config: &AssistantConfig,
    history: Vec<OllamaHistoryMessage>,
    tools_schema: Vec<serde_json::Value>,
    system_context: String,
    turn_id: String,
    quarantine_no_tools: bool,
) -> Result<OllamaTurnResponse, String> {
    if config.ai_engine_mode.trim().eq_ignore_ascii_case("online") {
        match run_groq_chat_turn(
            app,
            config,
            &history,
            &tools_schema,
            &system_context,
            &turn_id,
            quarantine_no_tools,
        ) {
            Ok(resp) => return Ok(resp),
            Err(cloud_err) => {
                let ts = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                let _ = app.emit_to(
                    "desktop-canvas",
                    "milkyshell:cloud-fallback",
                    crate::voice::CloudFallbackEvent {
                        stage: "llm".to_string(),
                        reason: cloud_err.clone(),
                        switched_to: "Local Ollama".to_string(),
                        timestamp_ms: ts,
                    },
                );
                let _ = start_ollama_daemon(&config.ollama_base_url);
                match run_ollama_chat_turn(
                    app,
                    config,
                    history,
                    tools_schema,
                    system_context,
                    turn_id,
                    quarantine_no_tools,
                ) {
                    Ok(mut local_resp) => {
                        local_resp.fallback_from_cloud_reason = Some(cloud_err);
                        return Ok(local_resp);
                    }
                    Err(ollama_err) => {
                        return Err(format!(
                            "Groq Cloud error ({cloud_err}). Local Ollama fallback also unavailable ({ollama_err})."
                        ));
                    }
                }
            }
        }
    }

    run_ollama_chat_turn(
        app,
        config,
        history,
        tools_schema,
        system_context,
        turn_id,
        quarantine_no_tools,
    )
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroqCoderResponse {
    pub html_code: String,
    pub raw_content: String,
    pub model_used: String,
    pub redacted_secrets_count: usize,
    pub redacted_categories: Vec<String>,
    pub used_fallback_local: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResult {
    pub ok: bool,
    pub message: String,
    pub models: Vec<String>,
}

/// Tests connectivity to Ollama (/api/tags) or an OpenAI-compatible / Groq endpoint.
pub fn test_llm_connection(provider: &str, base_url: &str, model: &str, api_key: Option<&str>) -> ConnectionTestResult {
    if provider == "ollama" {
        match http_request_json(base_url, "GET", "/api/tags", None, Duration::from_secs(4)) {
            Ok((200, body)) => {
                let models: Vec<String> = serde_json::from_str::<serde_json::Value>(&body)
                    .ok()
                    .and_then(|v| v.get("models").and_then(|m| m.as_array()).cloned())
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                    .collect();
                let found = model.trim().is_empty() || models.iter().any(|m| m == model.trim());
                ConnectionTestResult {
                    ok: true,
                    message: if found {
                        format!("Connected to Ollama ({} models available).", models.len())
                    } else {
                        format!("Connected to Ollama, but '{model}' is not pulled yet.")
                    },
                    models,
                }
            }
            Ok((code, body)) => ConnectionTestResult {
                ok: false,
                message: format!("Ollama HTTP {code}: {body}"),
                models: vec![],
            },
            Err(e) => ConnectionTestResult {
                ok: false,
                message: format!("Connection failed: {e}"),
                models: vec![],
            },
        }
    } else {
        let key = api_key.unwrap_or("").trim();
        if key.is_empty() {
            return ConnectionTestResult {
                ok: false,
                message: "Enter a Groq / OpenAI-compatible API key first.".to_string(),
                models: vec![],
            };
        }
        let payload = serde_json::json!({
            "endpoint": format!("{}/models", base_url.trim_end_matches('/')),
            "apiKey": key,
            "method": "GET"
        })
        .to_string();
        match run_windows_https_json(&payload) {
            Ok(val) => {
                let models: Vec<String> = val
                    .get("data")
                    .and_then(|d| d.as_array())
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .filter_map(|m| m.get("id").and_then(|id| id.as_str()).map(|s| s.to_string()))
                    .collect();
                ConnectionTestResult {
                    ok: true,
                    message: format!("Connected ({} remote models accessible).", models.len()),
                    models,
                }
            }
            Err(e) => ConnectionTestResult {
                ok: false,
                message: e,
                models: vec![],
            },
        }
    }
}

fn run_openai_compat_chat(
    base_url: &str,
    api_key: &str,
    model: &str,
    temperature: f32,
    top_p: f32,
    max_tokens: u32,
    system_prompt: &str,
    user_prompt: &str,
) -> Result<(String, Option<String>), String> {
    let endpoint = format!("{}/chat/completions", base_url.trim_end_matches('/'));
    let body_json = serde_json::json!({
        "model": model,
        "temperature": temperature,
        "top_p": top_p,
        "max_tokens": max_tokens,
        "messages": [
            {
                "role": "system",
                "content": system_prompt
            },
            {
                "role": "user",
                "content": user_prompt
            }
        ]
    })
    .to_string();

    let envelope = serde_json::json!({
        "endpoint": endpoint,
        "apiKey": api_key.trim(),
        "method": "POST",
        "bodyJson": body_json
    })
    .to_string();

    let resp_val = run_windows_https_json(&envelope)?;
    let raw_content = resp_val
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let finish_reason = resp_val
        .pointer("/choices/0/finish_reason")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    Ok((raw_content, finish_reason))
}

fn resolve_coder_route(config: &AssistantConfig) -> (&str, &str, bool) {
    let provider = config.coder_provider.trim().to_ascii_lowercase();
    let clean_model = config
        .widget_coder_model
        .trim()
        .strip_prefix("groq/")
        .unwrap_or(config.widget_coder_model.trim());

    if provider == "local-ollama" || clean_model == "local-ollama" || clean_model.is_empty() {
        return ("", "", false);
    }
    if provider != "groq" && !provider.is_empty() {
        if !config.coder_api_key.trim().is_empty() && !config.coder_base_url.trim().is_empty() {
            return (config.coder_base_url.trim(), config.coder_api_key.trim(), true);
        }
        return ("", "", false);
    }
    if !config.groq_api_key.trim().is_empty() {
        return (config.groq_base_url.trim(), config.groq_api_key.trim(), true);
    }
    if !config.coder_api_key.trim().is_empty() && !config.coder_base_url.trim().is_empty() {
        return (config.coder_base_url.trim(), config.coder_api_key.trim(), true);
    }
    ("", "", false)
}

/// Runs a secret-scanned Playground test prompt against Groq Cloud / OpenAI-compatible chat API
/// directly from Settings so the user can test any selected model before vibe-coding widgets.
pub fn run_groq_playground(config: &AssistantConfig, prompt: &str) -> Result<GroqCoderResponse, String> {
    let key = config.groq_api_key.trim();
    if key.is_empty() {
        return Err("Enter your Groq API key first.".to_string());
    }
    let clean_model = config
        .widget_coder_model
        .trim()
        .strip_prefix("groq/")
        .unwrap_or(config.widget_coder_model.trim());
    if clean_model.is_empty() || clean_model == "local-ollama" {
        return Err("Select a Groq cloud model (e.g. from Test Groq or the model picker) first.".to_string());
    }

    let scan = crate::guardrails::scrub_secrets_for_cloud(prompt);
    let (raw_content, _finish_reason) = run_openai_compat_chat(
        &config.groq_base_url,
        key,
        clean_model,
        config.temperature,
        config.top_p,
        config.max_tokens.clamp(512, 2048),
        "You are a concise Groq API playground assistant inside MilkyShell Settings. Respond clearly.",
        &scan.scrubbed_text,
    )?;
    Ok(GroqCoderResponse {
        html_code: extract_html_fence(&raw_content),
        raw_content,
        model_used: clean_model.to_string(),
        redacted_secrets_count: scan.redacted_count,
        redacted_categories: scan.categories,
        used_fallback_local: false,
    })
}

/// Runs a secret-scanned Playground test prompt against the dedicated Widget Coder provider
/// (Google Gemini OpenAI-compat, OpenRouter Free, Cerebras, Mistral, Groq, or Custom).
pub fn run_coder_playground(config: &AssistantConfig, prompt: &str) -> Result<GroqCoderResponse, String> {
    let clean_model = config
        .widget_coder_model
        .trim()
        .strip_prefix("groq/")
        .unwrap_or(config.widget_coder_model.trim());
    let (base_url, api_key, ok) = resolve_coder_route(config);
    if !ok {
        return Err(
            "Configure your selected Coding Provider API key & model first (or switch Coder Provider to Groq / Local Ollama)."
                .to_string(),
        );
    }

    let scan = crate::guardrails::scrub_secrets_for_cloud(prompt);
    let (raw_content, _finish_reason) = run_openai_compat_chat(
        base_url,
        api_key,
        clean_model,
        config.temperature,
        config.top_p,
        config.max_tokens.max(1024).min(4096),
        "You are a coding API verification assistant inside MilkyShell Settings. Respond concisely.",
        &scan.scrubbed_text,
    )?;
    Ok(GroqCoderResponse {
        html_code: extract_html_fence(&raw_content),
        raw_content,
        model_used: clean_model.to_string(),
        redacted_secrets_count: scan.redacted_count,
        redacted_categories: scan.categories,
        used_fallback_local: false,
    })
}

/// Rejects plaintext `http://` remote endpoints (MITM downgrade prevention).
/// Loopback (`127.0.0.1`, `localhost`, `[::1]`) is permitted over `http://` for local daemons only.
pub fn validate_https_cloud_url(endpoint: &str) -> Result<(), String> {
    let trimmed = endpoint.trim();
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("https://") {
        return Ok(());
    }
    if lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
    {
        return Ok(());
    }
    Err(format!(
        "Blocked insecure endpoint '{trimmed}': cloud requests require https:// TLS encryption."
    ))
}

/// Runs HTTPS GET/POST (and optional multipart WAV transcription) strictly through OS Windows
/// HttpClient over stdin JSON so API tokens never touch CLI arguments or disk files.
pub fn run_windows_https_json(request_envelope_json: &str) -> Result<serde_json::Value, String> {
    if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(request_envelope_json) {
        if let Some(ep) = parsed.get("endpoint").and_then(|v| v.as_str()) {
            validate_https_cloud_url(ep)?;
        }
    }
    #[cfg(target_os = "windows")]
    {
        let script = r#"
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
try {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor [System.Net.SecurityProtocolType]12288
} catch {
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
}
Add-Type -AssemblyName System.Net.Http
$raw = [Console]::In.ReadToEnd()
$reqObj = $raw | ConvertFrom-Json
$client = New-Object System.Net.Http.HttpClient
$client.Timeout = [TimeSpan]::FromSeconds(45)
$client.DefaultRequestHeaders.UserAgent.ParseAdd("MilkyShell/3.1.1")
$method = if ($reqObj.method) { [System.Net.Http.HttpMethod]::new($reqObj.method) } else { [System.Net.Http.HttpMethod]::Post }
$msg = New-Object System.Net.Http.HttpRequestMessage($method, $reqObj.endpoint)
if ($reqObj.apiKey) {
  $msg.Headers.Authorization = New-Object System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", $reqObj.apiKey)
}
if ($reqObj.multipartWavBase64) {
  $mp = New-Object System.Net.Http.MultipartFormDataContent
  $wavBytes = [Convert]::FromBase64String($reqObj.multipartWavBase64)
  $fileContent = New-Object System.Net.Http.ByteArrayContent -ArgumentList (,$wavBytes)
  $fileContent.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse("audio/wav")
  $mp.Add($fileContent, "file", "voice.wav")
  if ($reqObj.model) {
    $mp.Add((New-Object System.Net.Http.StringContent($reqObj.model, [System.Text.Encoding]::UTF8)), "model")
  }
  if ($reqObj.prompt) {
    $mp.Add((New-Object System.Net.Http.StringContent($reqObj.prompt, [System.Text.Encoding]::UTF8)), "prompt")
  }
  if ($reqObj.language) {
    $mp.Add((New-Object System.Net.Http.StringContent($reqObj.language, [System.Text.Encoding]::UTF8)), "language")
  }
  $fmt = if ($reqObj.responseFormat) { $reqObj.responseFormat } else { "json" }
  $mp.Add((New-Object System.Net.Http.StringContent($fmt, [System.Text.Encoding]::UTF8)), "response_format")
  $msg.Content = $mp
} elseif ($reqObj.bodyJson) {
  $msg.Content = New-Object System.Net.Http.StringContent($reqObj.bodyJson, [System.Text.Encoding]::UTF8, "application/json")
}
try {
  $resp = $client.SendAsync($msg).GetAwaiter().GetResult()
  $text = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
  $out = @{ status = [int]$resp.StatusCode; body = $text } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($out)
} catch {
  $msgs = New-Object System.Collections.Generic.List[string]
  $e = $_.Exception
  while ($null -ne $e) {
    if ($e.Message -and ($e.Message -notmatch '^Exception calling "GetResult"')) {
      [void]$msgs.Add($e.Message.Trim())
    }
    $e = $e.InnerException
  }
  $detail = if ($msgs.Count -gt 0) { ($msgs | Select-Object -Unique) -join " -> " } else { $_.Exception.Message }
  $err = @{ status = 0; error = $detail } | ConvertTo-Json -Compress
  [Console]::Out.WriteLine($err)
}
"#;
        let mut child = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed launching HTTPS bridge: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(request_envelope_json.as_bytes())
                .map_err(|e| format!("HTTPS bridge write error: {e}"))?;
        }
        let out = child
            .wait_with_output()
            .map_err(|e| format!("HTTPS bridge wait error: {e}"))?;
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let wrapper: serde_json::Value = serde_json::from_str(&text)
            .map_err(|_| format!("Unexpected HTTPS response: {}", String::from_utf8_lossy(&out.stderr)))?;
        let status = wrapper.get("status").and_then(|s| s.as_u64()).unwrap_or(0);
        if status == 0 {
            let err = wrapper
                .get("error")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown network error");
            return Err(err.to_string());
        }
        let body = wrapper.get("body").and_then(|b| b.as_str()).unwrap_or("");
        if status >= 400 {
            return Err(format!("Remote API HTTP {status}: {body}"));
        }
        serde_json::from_str::<serde_json::Value>(body)
            .map_err(|e| format!("Invalid remote JSON response: {e}"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = request_envelope_json;
        Err("Windows HTTPS bridge unsupported on non-Windows".to_string())
    }
}

fn strip_reasoning_tags(raw: &str) -> String {
    let mut cleaned = raw.trim().to_string();
    loop {
        let lower = cleaned.to_ascii_lowercase();
        let Some(start) = lower.find("<think>") else {
            break;
        };
        if let Some(rel_end) = lower[start + 7..].find("</think>") {
            let end = start + 7 + rel_end + 8;
            cleaned = format!("{}{}", &cleaned[..start], &cleaned[end..]);
        } else {
            // Unclosed <think>: keep anything after an HTML root tag if one exists inside
            let after = &cleaned[start + 7..];
            let after_lower = after.to_ascii_lowercase();
            if let Some(html_pos) = ["<!doctype", "<html"]
                .iter()
                .filter_map(|tag| after_lower.find(tag))
                .min()
            {
                cleaned = after[html_pos..].to_string();
            } else {
                cleaned = cleaned[..start].to_string();
            }
            break;
        }
    }
    cleaned.trim().to_string()
}

fn extract_html_fence(raw: &str) -> String {
    let stripped = strip_reasoning_tags(raw);
    let lower = stripped.to_ascii_lowercase();

    // 1. Prefer markdown code fences (case-insensitive), even when the closing fence
    //    was omitted due to token truncation (prevents falling back to intro prose).
    for marker in ["```html", "```htm", "```"] {
        if let Some(start) = lower.find(marker) {
            let after_marker = &stripped[start + marker.len()..];
            let after_header = if marker == "```" {
                if let Some(nl) = after_marker.find('\n') {
                    let first_line = after_marker[..nl].trim();
                    if !first_line.contains('<') && first_line.len() <= 24 {
                        &after_marker[nl + 1..]
                    } else {
                        after_marker
                    }
                } else {
                    after_marker
                }
            } else {
                after_marker.trim_start_matches(['\r', '\n'])
            };

            if let Some(end) = after_header.find("```") {
                return after_header[..end].trim().to_string();
            }
            // Unclosed fence (model stopped before writing closing ```): keep code after fence
            return after_header.trim().to_string();
        }
    }

    // 2. If bare prose preceded an HTML document/fragment without fences, slice cleanly from first root tag
    let root_pos = ["<!doctype", "<html", "<head", "<body", "<style", "<div", "<svg", "<canvas"]
        .iter()
        .filter_map(|tag| lower.find(tag))
        .min();
    if let Some(pos) = root_pos {
        let sliced = &stripped[pos..];
        let sliced_lower = sliced.to_ascii_lowercase();
        if let Some(close_html) = sliced_lower.rfind("</html>") {
            return sliced[..close_html + 7].trim().to_string();
        }
        return sliced.trim().to_string();
    }

    stripped
}

fn has_valid_widget_markup(html: &str) -> bool {
    let lower = html.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return false;
    }
    [
        "<!doctype",
        "<html",
        "<body",
        "<div",
        "<svg",
        "<canvas",
        "<main",
        "<section",
        "<style",
        "<script",
    ]
    .iter()
    .any(|tag| lower.contains(tag))
}

fn normalize_widget_html(extracted: &str) -> Result<String, String> {
    if !has_valid_widget_markup(extracted) {
        return Err(
            "Model returned explanation prose instead of HTML widget code. Pick a coding model (Gemini Flash, OpenRouter :free coder, openai/gpt-oss-120b, or qwen/qwen3-32b) or raise Max Tokens >= 4096."
                .to_string(),
        );
    }
    let mut out = extracted.trim().to_string();
    let lower = out.to_ascii_lowercase();
    // Auto-close truncated trailing blocks gracefully if output hit token cap near the end
    let open_script = lower.matches("<script").count();
    let close_script = lower.matches("</script>").count();
    if open_script > close_script {
        out.push_str("\n</script>");
    }
    let open_style = lower.matches("<style").count();
    let close_style = lower.matches("</style>").count();
    if open_style > close_style {
        out.push_str("\n</style>");
    }
    if lower.contains("<html") && !lower.contains("</html>") {
        if lower.contains("<body") && !lower.contains("</body>") {
            out.push_str("\n</body>");
        }
        out.push_str("\n</html>");
    }
    Ok(out)
}

fn generate_widget_via_ollama(
    config: &AssistantConfig,
    system_prompt: &str,
    prompt_body: &str,
    widget_max_tokens: u32,
    redacted_count: usize,
    redacted_categories: Vec<String>,
) -> Result<GroqCoderResponse, String> {
    let payload = serde_json::json!({
        "model": config.active_model,
        "stream": false,
        "think": config.think_enabled,
        "options": {
            "temperature": config.temperature,
            "top_p": config.top_p,
            "num_predict": widget_max_tokens
        },
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": prompt_body }
        ]
    })
    .to_string();

    let (status, raw_resp) = http_request_json(
        &config.ollama_base_url,
        "POST",
        "/api/chat",
        Some(&payload),
        Duration::from_secs(90),
    )?;
    if status >= 400 {
        return Err(format!("Local Ollama widget coder HTTP {status}: {raw_resp}"));
    }
    let parsed: serde_json::Value = serde_json::from_str(&raw_resp)
        .map_err(|e| format!("Invalid Ollama response: {e}"))?;
    let raw_content = parsed
        .pointer("/message/content")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let extracted = extract_html_fence(&raw_content);
    let html_code = normalize_widget_html(&extracted)?;
    Ok(GroqCoderResponse {
        html_code,
        raw_content,
        model_used: config.active_model.clone(),
        redacted_secrets_count: redacted_count,
        redacted_categories,
        used_fallback_local: true,
    })
}

pub fn get_offline_widget_starter(
    user_prompt: &str,
    template_hint: Option<&str>,
) -> GroqCoderResponse {
    let scan = crate::guardrails::scrub_secrets_for_cloud(user_prompt);
    let (arch, html) = crate::widget_rag::build_offline_starter_html(template_hint, &scan.scrubbed_text);
    GroqCoderResponse {
        html_code: html.to_string(),
        raw_content: html.to_string(),
        model_used: format!("offline-rag:{arch}"),
        redacted_secrets_count: scan.redacted_count,
        redacted_categories: scan.categories,
        used_fallback_local: true,
    }
}

/// Hybrid Router for Vibe-Coded Smartwatch Dock widgets:
/// Checks Hybrid Data-Zone rule (rejects sending personal local notes/mail),
/// runs the Rust Regex Secret Scanner BEFORE cloud inference, routes to the configured
/// Coding API (Gemini/OpenRouter/Cerebras/Mistral/Groq), and automatically falls back
/// to local Ollama when cloud coding is unconfigured or offline/unreachable.
pub fn generate_sandboxed_widget_html(
    config: &AssistantConfig,
    user_prompt: &str,
    existing_html: Option<&str>,
    slot_span: u8,
    template_hint: Option<&str>,
) -> Result<GroqCoderResponse, String> {
    let scan = crate::guardrails::scrub_secrets_for_cloud(user_prompt);
    let existing_scrubbed = existing_html
        .map(|h| crate::guardrails::scrub_secrets_for_cloud(h).scrubbed_text);

    let system_prompt = crate::widget_rag::build_widget_coder_system_prompt(
        slot_span,
        &config.custom_widget_guidelines,
        template_hint,
        &scan.scrubbed_text,
    );

    let mut prompt_body = format!("Build/update a widget for this request:\n{}", scan.scrubbed_text);
    if let Some(prev) = existing_scrubbed {
        prompt_body.push_str(&format!("\n\nExisting HTML to refine/fix (preserve or fix broken handlers/layout cleanly):\n```html\n{prev}\n```"));
    }

    let clean_coder_model = config
        .widget_coder_model
        .trim()
        .strip_prefix("groq/")
        .unwrap_or(config.widget_coder_model.trim())
        .to_string();

    let (base_url, api_key, use_cloud) = resolve_coder_route(config);
    let widget_max_tokens = config.max_tokens.max(4096);

    if use_cloud {
        match run_openai_compat_chat(
            base_url,
            api_key,
            &clean_coder_model,
            config.temperature,
            config.top_p,
            widget_max_tokens,
            &system_prompt,
            &prompt_body,
        ) {
            Ok((raw_content, finish_reason)) => {
                if raw_content.is_empty() {
                    return Err("Cloud coder returned an empty widget generation response".to_string());
                }
                let extracted = extract_html_fence(&raw_content);
                let html_code = normalize_widget_html(&extracted).map_err(|e| {
                    if finish_reason.as_deref() == Some("length") {
                        format!("{e} (Model stopped early at finish_reason=length before emitting HTML.)")
                    } else {
                        e
                    }
                })?;
                return Ok(GroqCoderResponse {
                    html_code,
                    raw_content,
                    model_used: clean_coder_model,
                    redacted_secrets_count: scan.redacted_count,
                    redacted_categories: scan.categories,
                    used_fallback_local: false,
                });
            }
            Err(cloud_err) => {
                // Automatic resilience: if cloud API is offline or unreachable, try local Ollama
                if let Ok(local_res) = generate_widget_via_ollama(
                    config,
                    &system_prompt,
                    &prompt_body,
                    widget_max_tokens,
                    scan.redacted_count,
                    scan.categories.clone(),
                ) {
                    return Ok(local_res);
                }
                return Err(format!(
                    "Cloud coder request failed ({cloud_err}). Local Ollama is also offline. Check internet/API settings or use an offline RAG starter."
                ));
            }
        }
    }

    generate_widget_via_ollama(
        config,
        &system_prompt,
        &prompt_body,
        widget_max_tokens,
        scan.redacted_count,
        scan.categories,
    )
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
    crate::db::clear_assistant_history_db()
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

    #[test]
    fn hard_blocks_sensitive_paths_and_shell_tools() {
        let cfg = AssistantConfig::default();
        let ssh = classify_tool_call(
            "safe_search_files",
            &serde_json::json!({ "query": "C:\\Users\\user\\.ssh\\id_rsa" }),
            &cfg,
        );
        assert_eq!(ssh.decision, "block");

        let env_arg = classify_tool_call(
            "safe_search_files",
            &serde_json::json!({ "query": "C:\\repo\\.env" }),
            &cfg,
        );
        assert_eq!(env_arg.decision, "block");

        let win_temp = classify_tool_call(
            "safe_search_files",
            &serde_json::json!({ "query": "C:\\Windows\\Temp" }),
            &cfg,
        );
        assert_eq!(win_temp.decision, "block");

        let ps = classify_tool_call(
            "run_powershell",
            &serde_json::json!({ "cmd": "Get-Process" }),
            &cfg,
        );
        assert_eq!(ps.decision, "block");
    }

    #[test]
    fn extracts_and_validates_widget_html_across_truncated_and_prose_responses() {
        // 1. Unclosed ```html fence after prose (exact failure case from truncated outputs)
        let truncated = "Here is your Hydration widget.\n```html\n<!DOCTYPE html><html><body><div>Water</div><script>const x=1;";
        let extracted = extract_html_fence(truncated);
        assert!(!extracted.starts_with("Here is your"));
        assert!(extracted.starts_with("<!DOCTYPE html>"));
        let normalized = normalize_widget_html(&extracted).expect("valid truncated HTML recovers cleanly");
        assert!(normalized.ends_with("</html>"));
        assert!(normalized.contains("</script>"));

        // 2. Reasoning <think> block + uppercase fence
        let think_sample = "<think>planning UI</think>\n```HTML\n<div>OK</div>\n```";
        let ex2 = extract_html_fence(think_sample);
        assert_eq!(ex2, "<div>OK</div>");
        assert!(normalize_widget_html(&ex2).is_ok());

        // 3. Plain text with zero HTML must fail cleanly instead of saving prose as a widget
        let plain_prose = "Sure, I can help build that hydration tracker once you clarify your target units.";
        let ex3 = extract_html_fence(plain_prose);
        assert!(normalize_widget_html(&ex3).is_err());
    }

    #[test]
    fn enforces_https_on_cloud_urls_and_allows_loopback() {
        assert!(validate_https_cloud_url("https://api.groq.com/openai/v1/chat/completions").is_ok());
        assert!(validate_https_cloud_url("http://127.0.0.1:11434/api/chat").is_ok());
        assert!(validate_https_cloud_url("http://localhost:8765/health").is_ok());
        assert!(validate_https_cloud_url("http://api.groq.com/openai/v1").is_err());
        assert!(validate_https_cloud_url("ftp://example.com").is_err());
    }

    #[test]
    fn yellow_gates_power_timer_and_email_draft_while_allowing_abort() {
        let cfg = AssistantConfig::default();
        assert_eq!(
            classify_tool_call("schedule_power_countdown", &serde_json::json!({ "action": "shutdown", "minutes": 60 }), &cfg).decision,
            "confirm"
        );
        assert_eq!(
            classify_tool_call("compose_email_draft", &serde_json::json!({ "to": "a@b.com", "subject": "Hi" }), &cfg).decision,
            "confirm"
        );
        assert_eq!(
            classify_tool_call("abort_power_countdown", &serde_json::json!({}), &cfg).decision,
            "allow"
        );
    }
}
