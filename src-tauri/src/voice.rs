use cpal::traits::{DeviceTrait, HostTrait};
use hound::{SampleFormat, WavSpec, WavWriter};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Cursor, Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use tauri::{AppHandle, Emitter};

static SIDECAR_PROCESS: OnceLock<Mutex<Option<Child>>> = OnceLock::new();

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
use windows::{
    core::{GUID, PWSTR},
    Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName,
    Win32::Media::Audio::{
        eCapture, eCommunications, eConsole, IAudioCaptureClient, IAudioClient, IMMDevice,
        IMMDeviceEnumerator, MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT,
        AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, DEVICE_STATE_ACTIVE, WAVEFORMATEX,
        WAVEFORMATEXTENSIBLE,
    },
    Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize,
        StructuredStorage::PropVariantClear, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ,
    },
    Win32::System::Variant::VT_LPWSTR,
    Win32::UI::Shell::PropertiesSystem::IPropertyStore,
};

const TARGET_SAMPLE_RATE: u32 = 16_000;
const FRAME_SAMPLES: usize = 320; // 20ms @ 16kHz
const PRE_ROLL_SAMPLES: usize = 12_000; // 0.75s pre-roll so "Wake..." is never clipped
const MAX_UTTERANCE_SAMPLES: usize = TARGET_SAMPLE_RATE as usize * 10; // 10s max clip
const MIN_UTTERANCE_SAMPLES: usize = TARGET_SAMPLE_RATE as usize / 4; // 250ms minimum valid speech

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioInputDeviceInfo {
    pub id: String,
    pub name: String,
    pub kind: String, // "bluetooth" | "headset" | "usb" | "driver" | "mic"
    pub is_default_console: bool,
    pub is_default_communications: bool,
    pub is_recommended: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTelemetryEvent {
    pub state: String, // "idle" | "listening" | "speech" | "armed" | "transcribing" | "ptt" | "error"
    pub rms: f32,
    pub peak: f32,
    pub device_id: String,
    pub device_name: String,
    pub device_kind: String,
    pub engine: String,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTranscriptEvent {
    pub kind: String, // "command" | "armed" | "dictating" | "heard"
    pub text: String,
    pub raw_text: String,
    pub wake_matched: bool,
    pub device_name: String,
    pub engine: String,
    pub confidence: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudFallbackEvent {
    pub stage: String, // "stt" | "llm"
    pub reason: String,
    pub switched_to: String,
    pub timestamp_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceListenerConfig {
    pub wake_word: String,
    pub wake_enabled: bool,
    pub audio_input_device_id: String,
    pub mic_gain: f32,
    pub voice_sidecar_url: String,
    #[serde(default)]
    pub personal_vocabulary: Vec<String>,
    #[serde(default)]
    pub ears_model: String,
    #[serde(default)]
    pub voice_model: String,
    #[serde(default)]
    pub ai_engine_mode: String,
    #[serde(default)]
    pub groq_base_url: String,
    #[serde(default)]
    pub groq_api_key: String,
    #[serde(default)]
    pub groq_stt_model: String,
}

impl Default for VoiceListenerConfig {
    fn default() -> Self {
        Self {
            wake_word: "Wake up Milky".to_string(),
            wake_enabled: true,
            audio_input_device_id: "auto".to_string(),
            mic_gain: 1.5,
            voice_sidecar_url: "http://127.0.0.1:8765".to_string(),
            personal_vocabulary: vec![
                "MilkyShell".to_string(),
                "MilkyWatch".to_string(),
                "Milky".to_string(),
                "dot".to_string(),
            ],
            ears_model: "faster-whisper-base-cpu".to_string(),
            voice_model: "windows-sapi".to_string(),
            ai_engine_mode: "offline".to_string(),
            groq_base_url: "https://api.groq.com/openai/v1".to_string(),
            groq_api_key: String::new(),
            groq_stt_model: "whisper-large-v3-turbo".to_string(),
        }
    }
}

fn norm_vocab_key(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

fn levenshtein_chars(a: &str, b: &str) -> usize {
    let va: Vec<char> = a.chars().collect();
    let vb: Vec<char> = b.chars().collect();
    if va == vb {
        return 0;
    }
    if va.is_empty() {
        return vb.len();
    }
    if vb.is_empty() {
        return va.len();
    }
    let mut prev: Vec<usize> = (0..=vb.len()).collect();
    for (i, &ca) in va.iter().enumerate() {
        let mut cur = vec![i + 1];
        for (j, &cb) in vb.iter().enumerate() {
            let cost = if ca == cb { 0 } else { 1 };
            let m = (prev[j + 1] + 1).min(cur[j] + 1).min(prev[j] + cost);
            cur.push(m);
        }
        prev = cur;
    }
    prev[vb.len()]
}

fn is_vocab_mishearing(candidate_key: &str, term_key: &str) -> bool {
    if candidate_key == term_key {
        return true;
    }
    if term_key.len() < 5 || candidate_key.len().abs_diff(term_key.len()) > 2 {
        return false;
    }
    let dist = levenshtein_chars(candidate_key, term_key);
    dist <= if term_key.len() >= 8 { 2 } else { 1 }
}

/// Deterministic Personal Vocabulary Enforcement (adapted from Larkyn's vocabulary.py):
/// replaces close phonetic / hyphenation / capitalization mis-transcriptions cleanly
/// with the exact canonical spelling in `terms` (longest phrases matched first).
pub fn enforce_personal_vocabulary(text: &str, terms: &[String]) -> String {
    let mut cleaned_terms: Vec<String> = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw in terms {
        let t = raw.trim();
        if !t.is_empty() && seen.insert(t.to_lowercase()) {
            cleaned_terms.push(t.to_string());
        }
    }
    if text.trim().is_empty() || cleaned_terms.is_empty() {
        return text.to_string();
    }
    cleaned_terms.sort_by(|a, b| {
        b.split_whitespace()
            .count()
            .cmp(&a.split_whitespace().count())
    });

    let mut out = text.to_string();
    for term in cleaned_terms {
        let term_key = norm_vocab_key(&term);
        if term_key.is_empty() {
            continue;
        }
        let max_words = term.split_whitespace().count().max(1) + 1;
        // Split into alternating alnum/non-alnum runs
        let mut tokens: Vec<String> = Vec::new();
        let mut cur = String::new();
        let mut cur_alnum = None::<bool>;
        for ch in out.chars() {
            let is_a = ch.is_ascii_alphanumeric();
            match cur_alnum {
                Some(prev) if prev == is_a => cur.push(ch),
                Some(_) => {
                    tokens.push(std::mem::take(&mut cur));
                    cur.push(ch);
                    cur_alnum = Some(is_a);
                }
                None => {
                    cur.push(ch);
                    cur_alnum = Some(is_a);
                }
            }
        }
        if !cur.is_empty() {
            tokens.push(cur);
        }

        let word_pos: Vec<usize> = tokens
            .iter()
            .enumerate()
            .filter_map(|(idx, tok)| {
                if tok.chars().all(|c| c.is_ascii_alphanumeric()) && !tok.is_empty() {
                    Some(idx)
                } else {
                    None
                }
            })
            .collect();

        let n = word_pos.len();
        let mut i = 0usize;
        while i < n {
            let mut matched = false;
            let max_w = max_words.min(n - i);
            for w in (1..=max_w).rev() {
                let span = &word_pos[i..i + w];
                let mut combined = String::new();
                for &p in span {
                    combined.push_str(&tokens[p]);
                }
                let cand_key = norm_vocab_key(&combined);
                if cand_key.len() < 3 {
                    continue;
                }
                if is_vocab_mishearing(&cand_key, &term_key) {
                    let start = span[0];
                    let end = span[span.len() - 1];
                    for slot in &mut tokens[start..=end] {
                        slot.clear();
                    }
                    tokens[start] = term.clone();
                    i += w;
                    matched = true;
                    break;
                }
            }
            if !matched {
                i += 1;
            }
        }
        out = tokens.concat();
    }
    out
}

/// Pure-Rust `cpal` input probe + `hound` WAV encoder for push-to-talk audio buffers.
pub fn encode_wav_with_hound(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let spec = WavSpec {
        channels: 1,
        sample_rate,
        bits_per_sample: 16,
        sample_format: SampleFormat::Int,
    };
    let mut cursor = Cursor::new(Vec::<u8>::with_capacity(44 + samples.len() * 2));
    if let Ok(mut writer) = WavWriter::new(&mut cursor, spec) {
        for &s in samples {
            let _ = writer.write_sample(s);
        }
        let _ = writer.finalize();
    }
    cursor.into_inner()
}

#[allow(dead_code)]
pub fn check_cpal_default_mic() -> Option<String> {
    cpal::default_host()
        .default_input_device()
        .and_then(|d| d.name().ok())
}

/// Speaks replies via configured local TTS sidecar (`piper` / `kokoro` CPU) with automatic
/// fallback to native Windows SAPI synthesis so replies work even without sidecar binaries.
pub fn speak_tts_reply(sidecar_url: &str, text: &str, voice_model: &str) -> Result<String, String> {
    let clean = text.trim();
    if clean.is_empty() {
        return Ok("empty".to_string());
    }
    // 1. Try local CPU TTS sidecar if available (Piper / Kokoro)
    if let Some(engine) = try_sidecar_speak(sidecar_url, clean, voice_model) {
        return Ok(engine);
    }

    // 2. Fallback cleanly to native Windows SAPI
    #[cfg(target_os = "windows")]
    {
        let script = "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = 1; $s.Speak([Console]::In.ReadToEnd())";
        let mut child = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed starting Windows SAPI TTS: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(clean.as_bytes());
        }
        let _ = child.wait();
        Ok("windows-sapi".to_string())
    }
    #[cfg(not(target_os = "windows"))]
    Ok("noop".to_string())
}

fn try_sidecar_speak(sidecar_url: &str, text: &str, voice_model: &str) -> Option<String> {
    let stripped = sidecar_url
        .trim()
        .strip_prefix("http://")
        .or_else(|| sidecar_url.trim().strip_prefix("https://"))
        .unwrap_or(sidecar_url.trim());
    let host_port = stripped.split('/').next().unwrap_or("127.0.0.1:8765");
    let resolved = if host_port.contains(':') {
        host_port.to_string()
    } else {
        format!("{host_port}:80")
    };
    let addr: SocketAddr = resolved.to_socket_addrs().ok()?.next()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(220)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(15)));

    let model_opt = if voice_model.trim().is_empty() || voice_model == "windows-sapi" {
        serde_json::Value::Null
    } else {
        serde_json::Value::String(voice_model.trim().to_string())
    };
    let body = serde_json::json!({
        "text": text,
        "voice_model": model_opt
    })
    .to_string();

    let header = format!(
        "POST /tts/speak HTTP/1.1\r\nHost: {resolved}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(header.as_bytes()).ok()?;
    stream.write_all(body.as_bytes()).ok()?;
    let _ = stream.flush();

    let mut raw_resp = String::new();
    stream.read_to_string(&mut raw_resp).ok()?;
    let (_, resp_body) = raw_resp.split_once("\r\n\r\n")?;
    if !raw_resp.lines().next()?.contains("200") {
        return None;
    }
    let val: serde_json::Value = serde_json::from_str(resp_body.trim()).ok()?;
    Some(
        val.get("engine")
            .and_then(|v| v.as_str())
            .unwrap_or("sidecar-tts")
            .to_string(),
    )
}

pub struct VoiceRuntime {
    config: Mutex<VoiceListenerConfig>,
    ptt_active: AtomicBool,
    tts_muted: AtomicBool,
    armed_until: Mutex<Option<Instant>>,
    dictation_buffer: Mutex<String>,
    models_activated: AtomicBool,
    stop_signal: AtomicBool,
    reselect_signal: AtomicBool,
    worker_running: AtomicBool,
    worker_lock: Mutex<()>,
    tts_cooldown_until: Mutex<Option<Instant>>,
}

impl VoiceRuntime {
    pub fn new() -> Self {
        Self {
            config: Mutex::new(VoiceListenerConfig::default()),
            ptt_active: AtomicBool::new(false),
            tts_muted: AtomicBool::new(false),
            armed_until: Mutex::new(None),
            dictation_buffer: Mutex::new(String::new()),
            models_activated: AtomicBool::new(false),
            stop_signal: AtomicBool::new(false),
            reselect_signal: AtomicBool::new(false),
            worker_running: AtomicBool::new(false),
            worker_lock: Mutex::new(()),
            tts_cooldown_until: Mutex::new(None),
        }
    }

    pub fn set_tts_speaking(&self, speaking: bool) {
        self.tts_muted.store(speaking, Ordering::SeqCst);
        if !speaking {
            if let Ok(mut guard) = self.tts_cooldown_until.lock() {
                *guard = Some(Instant::now() + Duration::from_millis(420));
            }
        }
    }

    pub fn is_tts_gated(&self) -> bool {
        if self.tts_muted.load(Ordering::SeqCst) {
            return true;
        }
        if let Ok(guard) = self.tts_cooldown_until.lock() {
            if let Some(until) = *guard {
                if Instant::now() < until {
                    return true;
                }
            }
        }
        false
    }

    pub fn arm_wake_window(&self, duration: Duration) {
        if let Ok(mut guard) = self.armed_until.lock() {
            *guard = Some(Instant::now() + duration);
        }
    }

    pub fn clear_dictation(&self) {
        if let Ok(mut guard) = self.armed_until.lock() {
            *guard = None;
        }
        if let Ok(mut buf) = self.dictation_buffer.lock() {
            buf.clear();
        }
    }

    pub fn set_dictation_buffer(&self, next: &str) -> String {
        if let Ok(mut buf) = self.dictation_buffer.lock() {
            *buf = next.trim().to_string();
            return buf.clone();
        }
        next.trim().to_string()
    }

    pub fn append_dictation(&self, chunk: &str) -> String {
        let piece = chunk.trim();
        if let Ok(mut buf) = self.dictation_buffer.lock() {
            if !piece.is_empty() {
                if !buf.is_empty() {
                    buf.push(' ');
                }
                buf.push_str(piece);
            }
            return buf.clone();
        }
        piece.to_string()
    }

    pub fn is_armed_active(&self) -> bool {
        if let Ok(guard) = self.armed_until.lock() {
            if let Some(until) = *guard {
                if Instant::now() <= until {
                    return true;
                }
            }
        }
        false
    }

    pub fn configure(self: &Arc<Self>, app: &AppHandle, next: VoiceListenerConfig) {
        let mut device_changed = false;
        if let Ok(mut guard) = self.config.lock() {
            device_changed = guard.audio_input_device_id != next.audio_input_device_id;
            *guard = next.clone();
        }
        if device_changed {
            self.reselect_signal.store(true, Ordering::SeqCst);
        }

        let should_run = next.wake_enabled || self.ptt_active.load(Ordering::SeqCst);
        if should_run {
            self.ensure_worker_started(app);
        } else {
            self.stop_signal.store(true, Ordering::SeqCst);
        }
    }

    pub fn set_ptt(self: &Arc<Self>, app: &AppHandle, active: bool) {
        self.ptt_active.store(active, Ordering::SeqCst);
        if active {
            self.ensure_worker_started(app);
        } else {
            let wake_on = self
                .config
                .lock()
                .map(|c| c.wake_enabled)
                .unwrap_or(false);
            if !wake_on {
                // Keep thread alive just long enough to finish transcribing the PTT buffer
                let rt = Arc::clone(self);
                thread::spawn(move || {
                    thread::sleep(Duration::from_millis(1600));
                    let still_needed = rt.ptt_active.load(Ordering::SeqCst)
                        || rt.config.lock().map(|c| c.wake_enabled).unwrap_or(false);
                    if !still_needed {
                        rt.stop_signal.store(true, Ordering::SeqCst);
                    }
                });
            }
        }
    }

    pub fn stop(&self) {
        self.ptt_active.store(false, Ordering::SeqCst);
        self.stop_signal.store(true, Ordering::SeqCst);
    }

    fn ensure_worker_started(self: &Arc<Self>, app: &AppHandle) {
        let _guard = self.worker_lock.lock();
        self.stop_signal.store(false, Ordering::SeqCst);
        if self.worker_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let runtime = Arc::clone(self);
        let app_handle = app.clone();
        thread::spawn(move || {
            run_capture_worker(runtime.clone(), app_handle.clone());
            runtime.worker_running.store(false, Ordering::SeqCst);
        });
    }
}

pub fn classify_audio_device_kind(name: &str) -> String {
    let lower = name.to_lowercase();
    if lower.contains("bluetooth")
        || lower.contains("hands-free")
        || lower.contains("hf audio")
        || lower.contains("bth")
        || lower.contains("airpods")
        || lower.contains("buds")
        || lower.contains("tws")
    {
        return "bluetooth".to_string();
    }
    if lower.contains("headset")
        || lower.contains("headphone")
        || lower.contains("earphone")
        || (lower.contains("realtek") && lower.contains("microphone") && !lower.contains("array"))
    {
        return "headset".to_string();
    }
    if lower.contains("usb")
        || lower.contains("maono")
        || lower.contains("blue ")
        || lower.contains("yeti")
        || lower.contains("rode")
        || lower.contains("hyperx")
        || lower.contains("fifine")
    {
        return "usb".to_string();
    }
    if lower.contains("array")
        || lower.contains("noise-cancelling")
        || lower.contains("asus")
        || lower.contains("intel")
        || lower.contains("realtek")
        || lower.contains("virtual")
    {
        return "driver".to_string();
    }
    "mic".to_string()
}

pub fn pick_preferred_device_index(
    devices: &[AudioInputDeviceInfo],
    requested_id: &str,
) -> Option<usize> {
    if devices.is_empty() {
        return None;
    }
    let req = requested_id.trim();
    if !req.is_empty() && !req.eq_ignore_ascii_case("auto") {
        if let Some(pos) = devices.iter().position(|d| d.id == req) {
            return Some(pos);
        }
    }

    // 1. Default Communications endpoint if it's a Bluetooth / wired headset / USB mic
    if let Some(pos) = devices.iter().position(|d| {
        d.is_default_communications
            && matches!(d.kind.as_str(), "bluetooth" | "headset" | "usb")
    }) {
        return Some(pos);
    }
    // 2. Default Console endpoint if it's a Bluetooth / wired headset / USB mic
    if let Some(pos) = devices.iter().position(|d| {
        d.is_default_console && matches!(d.kind.as_str(), "bluetooth" | "headset" | "usb")
    }) {
        return Some(pos);
    }
    // 3. Any active connected Bluetooth HFP / BLE headset mic
    if let Some(pos) = devices.iter().position(|d| d.kind == "bluetooth") {
        return Some(pos);
    }
    // 4. Any active wired 3.5mm/headset mic
    if let Some(pos) = devices.iter().position(|d| d.kind == "headset") {
        return Some(pos);
    }
    // 5. Default Communications or Console
    if let Some(pos) = devices.iter().position(|d| d.is_default_communications) {
        return Some(pos);
    }
    if let Some(pos) = devices.iter().position(|d| d.is_default_console) {
        return Some(pos);
    }
    Some(0)
}

#[cfg(target_os = "windows")]
unsafe fn read_pwstr_and_free(pw: PWSTR) -> String {
    if pw.is_null() {
        return String::new();
    }
    let s = pw.to_string().unwrap_or_default();
    CoTaskMemFree(Some(pw.0 as *const core::ffi::c_void));
    s
}

#[cfg(target_os = "windows")]
unsafe fn read_device_friendly_name(device: &IMMDevice) -> String {
    let Ok(store): Result<IPropertyStore, _> = device.OpenPropertyStore(STGM_READ) else {
        return "Microphone".to_string();
    };
    let Ok(mut pv) = store.GetValue(&PKEY_Device_FriendlyName) else {
        return "Microphone".to_string();
    };
    let name = if pv.Anonymous.Anonymous.vt == VT_LPWSTR {
        let p = pv.Anonymous.Anonymous.Anonymous.pwszVal;
        if !p.is_null() {
            p.to_string().unwrap_or_else(|_| "Microphone".to_string())
        } else {
            "Microphone".to_string()
        }
    } else {
        "Microphone".to_string()
    };
    let _ = PropVariantClear(&mut pv);
    name
}

pub fn list_audio_input_devices() -> Vec<AudioInputDeviceInfo> {
    #[cfg(target_os = "windows")]
    {
        unsafe {
            let com = CoInitializeEx(None, COINIT_MULTITHREADED);
            let mut out = Vec::new();
            if let Ok(enumerator) =
                CoCreateInstance::<_, IMMDeviceEnumerator>(&MMDeviceEnumerator, None, CLSCTX_ALL)
            {
                let console_id = enumerator
                    .GetDefaultAudioEndpoint(eCapture, eConsole)
                    .ok()
                    .and_then(|d| d.GetId().ok())
                    .map(|p| read_pwstr_and_free(p))
                    .unwrap_or_default();
                let comm_id = enumerator
                    .GetDefaultAudioEndpoint(eCapture, eCommunications)
                    .ok()
                    .and_then(|d| d.GetId().ok())
                    .map(|p| read_pwstr_and_free(p))
                    .unwrap_or_default();

                if let Ok(coll) = enumerator.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE) {
                    let count = coll.GetCount().unwrap_or(0);
                    for idx in 0..count {
                        let Ok(dev) = coll.Item(idx) else { continue };
                        let id = dev
                            .GetId()
                            .ok()
                            .map(|p| read_pwstr_and_free(p))
                            .unwrap_or_default();
                        if id.is_empty() {
                            continue;
                        }
                        let name = read_device_friendly_name(&dev);
                        let kind = classify_audio_device_kind(&name);
                        out.push(AudioInputDeviceInfo {
                            is_default_console: id == console_id,
                            is_default_communications: id == comm_id,
                            is_recommended: false,
                            id,
                            name,
                            kind,
                        });
                    }
                }
            }
            if let Some(rec_idx) = pick_preferred_device_index(&out, "auto") {
                if let Some(dev) = out.get_mut(rec_idx) {
                    dev.is_recommended = true;
                }
            }
            if com.is_ok() {
                CoUninitialize();
            }
            out
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Vec::new()
    }
}

pub fn encode_wav_pcm16(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36 + data_bytes;
    let byte_rate = sample_rate * 2;
    let mut wav = Vec::with_capacity(44 + data_bytes as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&riff_size.to_le_bytes());
    wav.extend_from_slice(b"WAVE");
    wav.extend_from_slice(b"fmt ");
    wav.extend_from_slice(&16u32.to_le_bytes()); // PCM subchunk size
    wav.extend_from_slice(&1u16.to_le_bytes()); // AudioFormat = 1 (PCM)
    wav.extend_from_slice(&1u16.to_le_bytes()); // NumChannels = 1
    wav.extend_from_slice(&sample_rate.to_le_bytes());
    wav.extend_from_slice(&byte_rate.to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes()); // BlockAlign
    wav.extend_from_slice(&16u16.to_le_bytes()); // BitsPerSample
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        wav.extend_from_slice(&s.to_le_bytes());
    }
    wav
}

/// Converts arbitrary PCM/Float multi-channel frame buffer into mono f32 [-1.0, 1.0].
pub fn convert_frames_to_mono_f32(
    bytes: &[u8],
    frames: usize,
    channels: usize,
    bits_per_sample: u16,
    is_float: bool,
) -> Vec<f32> {
    if frames == 0 || channels == 0 {
        return Vec::new();
    }
    let bytes_per_sample = (bits_per_sample / 8) as usize;
    let stride = channels * bytes_per_sample;
    if bytes.len() < frames * stride {
        return Vec::new();
    }

    let mut mono = Vec::with_capacity(frames);
    for f in 0..frames {
        let frame_off = f * stride;
        let mut sum = 0.0f32;
        let mut strongest = 0.0f32;
        for ch in 0..channels {
            let off = frame_off + ch * bytes_per_sample;
            let val = match (is_float, bits_per_sample) {
                (true, 32) => f32::from_le_bytes([
                    bytes[off],
                    bytes[off + 1],
                    bytes[off + 2],
                    bytes[off + 3],
                ]),
                (false, 16) => {
                    let s = i16::from_le_bytes([bytes[off], bytes[off + 1]]);
                    (s as f32) / 32768.0
                }
                (false, 24) => {
                    let b0 = bytes[off] as i32;
                    let b1 = (bytes[off + 1] as i32) << 8;
                    let b2 = ((bytes[off + 2] as i8) as i32) << 16;
                    ((b0 | b1 | b2) as f32) / 8_388_608.0
                }
                (false, 32) => {
                    let s = i32::from_le_bytes([
                        bytes[off],
                        bytes[off + 1],
                        bytes[off + 2],
                        bytes[off + 3],
                    ]);
                    (s as f32) / 2_147_483_648.0
                }
                _ => 0.0,
            };
            let clean = if val.is_finite() { val.clamp(-1.0, 1.0) } else { 0.0 };
            sum += clean;
            if clean.abs() > strongest.abs() {
                strongest = clean;
            }
        }
        // Many headset/Realtek drivers put mono mic exclusively on L channel with 0 on R.
        // Taking avg blended with strongest prevents -6dB loss on silent R channels.
        let avg = sum / (channels as f32);
        let sample = if channels > 1 && avg.abs() < strongest.abs() * 0.55 {
            strongest
        } else {
            avg
        };
        mono.push(sample.clamp(-1.0, 1.0));
    }
    mono
}

/// Linearly resamples mono f32 audio from `src_rate` to `16,000 Hz`.
pub fn resample_mono_to_16k(input: &[f32], src_rate: u32) -> Vec<f32> {
    if input.is_empty() || src_rate == 0 {
        return Vec::new();
    }
    if src_rate == TARGET_SAMPLE_RATE {
        return input.to_vec();
    }
    let ratio = (src_rate as f64) / (TARGET_SAMPLE_RATE as f64);
    let out_len = ((input.len() as f64) / ratio).round().max(1.0) as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let pos = (i as f64) * ratio;
        let idx = (pos.floor() as usize).min(input.len() - 1);
        let next_idx = (idx + 1).min(input.len() - 1);
        let frac = (pos - (idx as f64)) as f32;
        out.push(input[idx] * (1.0 - frac) + input[next_idx] * frac);
    }
    out
}

/// Ensures sub-floor static is never boosted 9x into false Whisper input,
/// while scaling clear headset/Bluetooth mics smoothly.
pub fn normalize_speech_pcm16(samples: &[i16]) -> Vec<i16> {
    if samples.is_empty() {
        return Vec::new();
    }
    let max_abs = samples
        .iter()
        .map(|s| (*s as i32).abs())
        .max()
        .unwrap_or(0) as f32;
    if max_abs < 350.0 {
        return samples.to_vec();
    }
    let target_peak = 22_000.0f32;
    let gain = (target_peak / max_abs).clamp(1.0, 6.0);
    samples
        .iter()
        .map(|&s| {
            let scaled = (s as f32) * gain;
            scaled.round().clamp(-32767.0, 32767.0) as i16
        })
        .collect()
}

/// Checks raw pre-normalized PCM buffer for sustained real vocal frames so fan static / hum
/// or single electrical clicks never trigger STT uploads or Whisper silence hallucinations.
pub fn has_plausible_speech_pcm(samples: &[i16], ambient_rms: f32) -> bool {
    if samples.len() < FRAME_SAMPLES * 6 {
        return false;
    }
    let frame_thresh = ambient_rms.max(0.012).mul_add(2.4, 0.0) ;
    let min_frame_rms = frame_thresh.max(0.016);
    let mut active_frames = 0usize;
    let mut peak_abs = 0i32;

    for chunk in samples.chunks_exact(FRAME_SAMPLES) {
        let mut sum_sq = 0.0f32;
        for &s in chunk {
            let a = (s as i32).abs();
            if a > peak_abs {
                peak_abs = a;
            }
            let norm = (s as f32) / 32768.0;
            sum_sq += norm * norm;
        }
        let rms = (sum_sq / (FRAME_SAMPLES as f32)).sqrt();
        if rms >= min_frame_rms {
            active_frames += 1;
        }
    }
    active_frames >= 6 && peak_abs >= 650
}

/// Detects common Whisper / noise hallucination loops (repeated tokens, multilingual static leakage,
/// or YouTube filler phrases) produced on silent or static clips.
pub fn is_whisper_hallucination(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return true;
    }
    // Non-ASCII diacritics / CJK / Cyrillic leakage in English command mode when ambient static plays
    if trimmed.chars().any(|c| !c.is_ascii() && !matches!(c, '’' | '‘' | '“' | '”' | '—' | '–' | '·')) {
        return true;
    }
    let lower = trimmed.to_lowercase();
    for spam in [
        "thank you for watching",
        "thanks for watching",
        "please subscribe",
        "like and subscribe",
        "amara.org",
        "mix with a little oil",
        "subtitles by",
        "transcribed by",
    ] {
        if lower.contains(spam) {
            return true;
        }
    }

    let words: Vec<String> = lower
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '\'')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    if words.is_empty() {
        return true;
    }

    // Check 3+ consecutive identical tokens (e.g. "Qwen, Qwen, Qwen" or "Nuk, Nuk, Nuk")
    let mut streak = 1usize;
    for pair in words.windows(2) {
        if pair[0] == pair[1] {
            streak += 1;
            if streak >= 3 {
                return true;
            }
        } else {
            streak = 1;
        }
    }

    // Check severely low lexical variety on medium/long hallucinated bursts
    if words.len() >= 8 {
        let mut uniq = std::collections::HashSet::new();
        for w in &words {
            uniq.insert(w.as_str());
        }
        if (uniq.len() as f32) / (words.len() as f32) < 0.45 {
            return true;
        }
    }
    false
}

/// Returns `(wake_matched, command_remainder)` supporting both exact wake words
/// and common Bluetooth/accented ASR variants for "Wake up Milky" / "Wake up Daddy".
pub fn extract_wake_and_command(raw: &str, configured_wake: &str) -> (bool, String) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (false, String::new());
    }

    let cleaned_punct = trimmed
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c.is_whitespace() || c == '\'' || c == '-' {
                c
            } else {
                ' '
            }
        })
        .collect::<String>();
    let tokens: Vec<String> = cleaned_punct
        .split_whitespace()
        .map(|t| t.to_lowercase())
        .collect();
    if tokens.is_empty() {
        return (false, String::new());
    }

    let raw_words: Vec<&str> = trimmed.split_whitespace().collect();

    // Check configured custom wake phrase exact token prefix first
    let cfg_tokens: Vec<String> = configured_wake
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_lowercase())
        .collect();

    let mut patterns: Vec<Vec<&str>> = vec![
        vec!["wake", "up", "milky"],
        vec!["wakeup", "milky"],
        vec!["wake", "u", "milky"],
        vec!["wake", "you", "milky"],
        vec!["wake", "up", "milki"],
        vec!["wake", "up", "milk"],
        vec!["wake", "up", "daddy"],
        vec!["wakeup", "daddy"],
        vec!["wake", "u", "daddy"],
        vec!["wake", "you", "daddy"],
        vec!["wake", "up", "daddy's"],
        vec!["hey", "milky"],
        vec!["hey", "daddy"],
        vec!["ok", "milky"],
        vec!["ok", "daddy"],
        vec!["hey", "wake", "up", "milky"],
        vec!["hey", "wake", "up", "daddy"],
    ];

    let cfg_refs: Vec<String> = cfg_tokens;
    let cfg_slice: Vec<&str> = cfg_refs.iter().map(|s| s.as_str()).collect();
    if !cfg_slice.is_empty() {
        patterns.insert(0, cfg_slice);
    }

    // Check start of utterance (optionally allowing leading "hey" / "ok")
    let start_offsets = if matches!(tokens.first().map(|s| s.as_str()), Some("hey" | "ok" | "okay"))
    {
        vec![0usize, 1usize]
    } else {
        vec![0usize]
    };

    for &offset in &start_offsets {
        if offset >= tokens.len() {
            continue;
        }
        for pat in &patterns {
            if tokens.len() >= offset + pat.len() {
                let slice = &tokens[offset..offset + pat.len()];
                if slice.iter().zip(pat.iter()).all(|(a, b)| a == b) {
                    let drop_count = (offset + pat.len()).min(raw_words.len());
                    let rest = raw_words[drop_count..]
                        .join(" ")
                        .trim_start_matches(|c: char| ",.:;!?- ".contains(c))
                        .trim()
                        .to_string();
                    return (true, rest);
                }
            }
        }
    }

    // Fallback: flexible "wake up <any word>" (or "wakeup <any>" / "wake u <any>" / "wake you <any>")
    for &offset in &start_offsets {
        if offset >= tokens.len() {
            continue;
        }
        let rem_tokens = &tokens[offset..];
        let matched_len = if rem_tokens.len() >= 3
            && rem_tokens[0] == "wake"
            && matches!(rem_tokens[1].as_str(), "up" | "u" | "you")
            && !rem_tokens[2].is_empty()
        {
            Some(offset + 3)
        } else if rem_tokens.len() >= 2
            && rem_tokens[0] == "wakeup"
            && !rem_tokens[1].is_empty()
        {
            Some(offset + 2)
        } else {
            None
        };
        if let Some(drop_count) = matched_len {
            let safe_drop = drop_count.min(raw_words.len());
            let rest = raw_words[safe_drop..]
                .join(" ")
                .trim_start_matches(|c: char| ",.:;!?- ".contains(c))
                .trim()
                .to_string();
            return (true, rest);
        }
    }

    // Fallback check when custom configured wake word starts inside short noise artifact
    let lower = trimmed.to_lowercase();
    for phrase in [
        configured_wake.trim().to_lowercase(),
        "wake up milky".to_string(),
        "wakeup milky".to_string(),
        "wake up daddy".to_string(),
        "wakeup daddy".to_string(),
        "wake u daddy".to_string(),
        "wake u milky".to_string(),
    ] {
        if phrase.is_empty() {
            continue;
        }
        if let Some(idx) = lower.find(&phrase) {
            if idx <= 12 {
                let after = trimmed[idx + phrase.len()..]
                    .trim_start_matches(|c: char| ",.:;!?- ".contains(c))
                    .trim()
                    .to_string();
                return (true, after);
            }
        }
    }

    (false, trimmed.to_string())
}

/// Detects trailing voice submit cue ("dot" / "full stop" / "dot.") and returns `(clean_prompt, has_dot)`.
pub fn detect_and_strip_dot_cue(raw: &str) -> (String, bool) {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return (String::new(), false);
    }
    let no_trail_punct = trimmed
        .trim_end_matches(|c: char| ".!?,;: ".contains(c))
        .trim();
    let lower = no_trail_punct.to_lowercase();

    for suffix in [" full stop", " fullstop", " dot"] {
        if lower == suffix.trim() {
            return (String::new(), true);
        }
        if lower.ends_with(suffix) {
            let cutoff = no_trail_punct.len() - suffix.len();
            let clean = no_trail_punct[..cutoff]
                .trim_end_matches(|c: char| ",.;:!?- ".contains(c))
                .trim()
                .to_string();
            return (clean, true);
        }
    }
    (trimmed.to_string(), false)
}

pub fn is_voice_cancel_cue(raw: &str) -> bool {
    let lower = raw
        .trim()
        .trim_end_matches(|c: char| ".!?, ".contains(c))
        .to_lowercase();
    matches!(
        lower.as_str(),
        "cancel" | "never mind" | "nevermind" | "stop listening" | "clear prompt" | "abort"
    )
}

struct SapiWorker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    last_wake_word: String,
}

impl SapiWorker {
    fn spawn(wake_word: &str) -> Result<Self, String> {
        #[cfg(target_os = "windows")]
        {
            let script = r#"
Add-Type -AssemblyName System.Speech
if ([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers().Count -eq 0) {
  [Console]::Out.WriteLine('NO_RECOGNIZERS')
  [Console]::Out.Flush()
  exit 2
}
$rec = $null
try {
  $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine ([System.Globalization.CultureInfo]::GetCultureInfo('en-US'))
} catch {
  $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine
}
if ($null -eq $rec) {
  [Console]::Out.WriteLine('NO_RECOGNIZERS')
  [Console]::Out.Flush()
  exit 2
}
$gWake = $null
$gWakeOnly = $null
function Load-Wake([string]$w) {
  if ($null -ne $script:gWake) {
    try { $rec.UnloadGrammar($script:gWake) } catch {}
  }
  if ($null -ne $script:gWakeOnly) {
    try { $rec.UnloadGrammar($script:gWakeOnly) } catch {}
  }
  $phrases = New-Object System.Collections.Generic.List[string]
  foreach ($p in @('Wake up Milky','Wake up Daddy',$w)) {
    if ($p -and -not $phrases.Contains($p.Trim())) { $phrases.Add($p.Trim()) }
  }
  $choices = New-Object System.Speech.Recognition.Choices ($phrases.ToArray())
  $gbCmd = New-Object System.Speech.Recognition.GrammarBuilder
  $gbCmd.Append($choices)
  $gbCmd.AppendDictation()
  $g1 = New-Object System.Speech.Recognition.Grammar $gbCmd
  $g1.Name = 'WakeCmd'
  $rec.LoadGrammar($g1)
  $gbOnly = New-Object System.Speech.Recognition.GrammarBuilder $choices
  $g2 = New-Object System.Speech.Recognition.Grammar $gbOnly
  $g2.Name = 'WakeOnly'
  $rec.LoadGrammar($g2)
  $script:gWake = $g1
  $script:gWakeOnly = $g2
}
$cmds = New-Object System.Speech.Recognition.Choices @(
  'what is the date and time',
  'read the date and time',
  'what is today date',
  'what time is it',
  'what day is today',
  'tell me the date and time',
  'show system vitals',
  'tile windows grid',
  'tile windows side by side',
  'show desktop',
  'open calculator',
  'open notepad',
  'open terminal',
  'pin calculator to dock',
  'list calendar events'
)
$rec.LoadGrammar((New-Object System.Speech.Recognition.Grammar (New-Object System.Speech.Recognition.GrammarBuilder $cmds)))
$rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
Load-Wake 'Wake up Milky'
[Console]::Out.WriteLine('READY')
[Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $parts = $line.Split('|', 3)
  if ($parts.Length -lt 3) {
    [Console]::Out.WriteLine('{"ok":false,"text":"","confidence":0}')
    [Console]::Out.Flush()
    continue
  }
  $w = $parts[1]
  $wav = $parts[2]
  if ($w -and $w.Trim().Length -gt 0) {
    try { Load-Wake $w } catch {}
  }
  try {
    $rec.SetInputToWaveFile($wav)
    $texts = New-Object System.Collections.Generic.List[string]
    $bestConf = 0.0
    while ($true) {
      $res = $rec.Recognize()
      if ($null -eq $res) { break }
      if ($res.Text) { $texts.Add($res.Text) }
      if ($res.Confidence -gt $bestConf) { $bestConf = [double]$res.Confidence }
    }
    $rec.SetInputToNull()
    $joined = ($texts -join ' ').Trim()
    $payload = @{ ok = $true; text = $joined; confidence = [math]::Round($bestConf, 3) } | ConvertTo-Json -Compress
    [Console]::Out.WriteLine($payload)
  } catch {
    try { $rec.SetInputToNull() } catch {}
    [Console]::Out.WriteLine('{"ok":false,"text":"","confidence":0}')
  }
  [Console]::Out.Flush()
}
"#;
            let mut cmd = Command::new("powershell.exe");
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW);

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed starting SAPI speech engine: {e}"))?;
            let stdin = child.stdin.take().ok_or("Missing SAPI stdin")?;
            let stdout_raw = child.stdout.take().ok_or("Missing SAPI stdout")?;
            let mut stdout = BufReader::new(stdout_raw);
            let mut ready = String::new();
            let _ = stdout.read_line(&mut ready);
            if !ready.contains("READY") {
                let _ = child.kill();
                return Err("SAPI worker failed to become ready".to_string());
            }
            Ok(Self {
                child,
                stdin,
                stdout,
                last_wake_word: wake_word.to_string(),
            })
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = wake_word;
            Err("Windows SAPI unsupported on non-Windows".to_string())
        }
    }

    fn recognize_wav(&mut self, wake_word: &str, wav_path: &PathBuf) -> Result<(String, f32), String> {
        let send_wake = if wake_word == self.last_wake_word {
            ""
        } else {
            self.last_wake_word = wake_word.to_string();
            wake_word
        };
        let clean_wake = send_wake.replace(['|', '\r', '\n'], " ");
        let path_str = wav_path.to_string_lossy().replace(['|', '\r', '\n'], "");
        writeln!(self.stdin, "RECOG|{clean_wake}|{path_str}")
            .map_err(|e| format!("SAPI write error: {e}"))?;
        let _ = self.stdin.flush();

        let mut line = String::new();
        let n = self
            .stdout
            .read_line(&mut line)
            .map_err(|e| format!("SAPI read error: {e}"))?;
        if n == 0 {
            return Err("SAPI worker EOF".to_string());
        }
        let val: serde_json::Value =
            serde_json::from_str(line.trim()).unwrap_or_else(|_| serde_json::json!({}));
        let text = val
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let conf = val
            .get("confidence")
            .and_then(|v| v.as_f64())
            .unwrap_or(0.0) as f32;
        Ok((text, conf))
    }
}

impl Drop for SapiWorker {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn parse_sidecar_host_port(sidecar_url: &str) -> String {
    let stripped = sidecar_url
        .trim()
        .strip_prefix("http://")
        .or_else(|| sidecar_url.trim().strip_prefix("https://"))
        .unwrap_or(sidecar_url.trim());
    let host_port = stripped.split('/').next().unwrap_or("127.0.0.1:8765");
    if host_port.contains(':') {
        host_port.to_string()
    } else {
        format!("{host_port}:80")
    }
}

fn is_loopback_host_port(host_port: &str) -> bool {
    let host = host_port.split(':').next().unwrap_or("");
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

pub fn is_sidecar_healthy(sidecar_url: &str) -> bool {
    let resolved = parse_sidecar_host_port(sidecar_url);
    let Ok(mut addrs) = resolved.to_socket_addrs() else {
        return false;
    };
    let Some(addr) = addrs.next() else {
        return false;
    };
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(180)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(400)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
    let req = format!("GET /health HTTP/1.1\r\nHost: {resolved}\r\nConnection: close\r\n\r\n");
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    resp.contains("200")
}

fn resolve_sidecar_python_and_script() -> Option<(PathBuf, PathBuf)> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        if let Some(p) = cwd.parent() {
            roots.push(p.to_path_buf());
            if let Some(gp) = p.parent() {
                roots.push(gp.to_path_buf());
            }
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        for anc in exe.ancestors().skip(1).take(5) {
            roots.push(anc.to_path_buf());
        }
    }

    for root in roots {
        let dir = root.join("assistant-sidecar");
        let script = dir.join("server.py");
        if script.exists() {
            let venv_py = dir.join(".venv").join("Scripts").join("python.exe");
            let py = if venv_py.exists() {
                venv_py
            } else {
                PathBuf::from("python")
            };
            return Some((py, script));
        }
    }
    None
}

pub fn ensure_voice_sidecar_started(sidecar_url: &str) -> bool {
    let resolved = parse_sidecar_host_port(sidecar_url);
    if !is_loopback_host_port(&resolved) {
        return false;
    }
    if is_sidecar_healthy(sidecar_url) {
        return true;
    }
    let lock = SIDECAR_PROCESS.get_or_init(|| Mutex::new(None));
    let Ok(mut guard) = lock.lock() else {
        return false;
    };
    if let Some(child) = guard.as_mut() {
        if let Ok(None) = child.try_wait() {
            return true;
        }
    }
    let Some((py, script)) = resolve_sidecar_python_and_script() else {
        return false;
    };
    let mut cmd = Command::new(&py);
    if let Some(parent) = script.parent() {
        cmd.current_dir(parent);
    }
    cmd.arg(&script)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(child) = cmd.spawn() {
        *guard = Some(child);
        return true;
    }
    false
}

pub fn stop_voice_sidecar() {
    if let Some(lock) = SIDECAR_PROCESS.get() {
        if let Ok(mut guard) = lock.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

fn encode_query_param(input: &str) -> String {
    input
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            b' ' => "%20".to_string(),
            other => format!("%{other:02X}"),
        })
        .collect()
}

fn try_sidecar_transcribe_bytes(
    sidecar_url: &str,
    wake_word: &str,
    model_size: &str,
    wav_bytes: &[u8],
) -> Option<String> {
    let resolved = parse_sidecar_host_port(sidecar_url);
    let addr: SocketAddr = resolved.to_socket_addrs().ok()?.next()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(320)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(4)));

    let encoded_wake = encode_query_param(wake_word);
    let encoded_model = encode_query_param(if model_size.trim().is_empty() { "base.en" } else { model_size.trim() });

    let header = format!(
        "POST /stt/transcribe_bytes?wake_word={encoded_wake}&model_size={encoded_model} HTTP/1.1\r\nHost: {resolved}\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        wav_bytes.len()
    );
    stream.write_all(header.as_bytes()).ok()?;
    stream.write_all(wav_bytes).ok()?;
    stream.flush().ok()?;

    let mut raw_resp = String::new();
    stream.read_to_string(&mut raw_resp).ok()?;
    let (_, body) = raw_resp.split_once("\r\n\r\n")?;
    let status_ok = raw_resp.lines().next()?.contains("200");
    if !status_ok {
        return None;
    }
    let json_val: serde_json::Value = serde_json::from_str(body.trim()).ok()?;
    Some(
        json_val
            .get("text")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string(),
    )
}

fn emit_telemetry(app: &AppHandle, ev: VoiceTelemetryEvent) {
    let _ = app.emit_to("desktop-canvas", "milkyshell:voice-level", ev);
}

#[cfg(target_os = "windows")]
struct OpenedWasapiCapture {
    device_id: String,
    device_name: String,
    device_kind: String,
    audio_client: IAudioClient,
    capture_client: IAudioCaptureClient,
    sample_rate: u32,
    channels: usize,
    bits_per_sample: u16,
    is_float: bool,
    mix_format_ptr: Option<*mut WAVEFORMATEX>,
}

#[cfg(target_os = "windows")]
impl Drop for OpenedWasapiCapture {
    fn drop(&mut self) {
        unsafe {
            let _ = self.audio_client.Stop();
            if let Some(ptr) = self.mix_format_ptr.take() {
                if !ptr.is_null() {
                    CoTaskMemFree(Some(ptr as *const core::ffi::c_void));
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_GUID: GUID =
    GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);

#[cfg(target_os = "windows")]
unsafe fn open_wasapi_capture(requested_id: &str) -> Result<OpenedWasapiCapture, String> {
    let devices = list_audio_input_devices();
    let idx = pick_preferred_device_index(&devices, requested_id)
        .ok_or_else(|| "No active microphone or headset audio input detected".to_string())?;
    let dev_info = devices[idx].clone();

    let enumerator: IMMDeviceEnumerator =
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
            .map_err(|e| format!("Audio enumerator error: {e}"))?;
    let wide_id: Vec<u16> = dev_info.id.encode_utf16().chain(std::iter::once(0)).collect();
    let device = enumerator
        .GetDevice(PWSTR(wide_id.as_ptr() as *mut u16))
        .map_err(|e| format!("Audio device '{}' unavailable: {e}", dev_info.name))?;

    let audio_client: IAudioClient = device
        .Activate(CLSCTX_ALL, None)
        .map_err(|e| format!("Failed opening audio client for '{}': {e}", dev_info.name))?;

    let buffer_100ns = 10_000_000i64; // 1 second ring buffer
    let wanted_16k = WAVEFORMATEX {
        wFormatTag: 1, // WAVE_FORMAT_PCM
        nChannels: 1,
        nSamplesPerSec: TARGET_SAMPLE_RATE,
        nAvgBytesPerSec: TARGET_SAMPLE_RATE * 2,
        nBlockAlign: 2,
        wBitsPerSample: 16,
        cbSize: 0,
    };

    let mut mix_ptr: Option<*mut WAVEFORMATEX> = None;
    let (sample_rate, channels, bits_per_sample, is_float) = if audio_client
        .Initialize(
            AUDCLNT_SHAREMODE_SHARED,
            AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
            buffer_100ns,
            0,
            &wanted_16k,
            None,
        )
        .is_ok()
    {
        (TARGET_SAMPLE_RATE, 1usize, 16u16, false)
    } else {
        let fmt_ptr = audio_client
            .GetMixFormat()
            .map_err(|e| format!("GetMixFormat failed: {e}"))?;
        mix_ptr = Some(fmt_ptr);
        let fmt = std::ptr::read_unaligned(fmt_ptr);
        let tag = fmt.wFormatTag;
        let is_flt = if tag == 3 {
            true
        } else if tag == 0xFFFE {
            let ext = std::ptr::read_unaligned(fmt_ptr as *const WAVEFORMATEXTENSIBLE);
            let subfmt = ext.SubFormat;
            subfmt == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT_GUID
        } else {
            false
        };
        audio_client
            .Initialize(AUDCLNT_SHAREMODE_SHARED, 0, buffer_100ns, 0, fmt_ptr, None)
            .map_err(|e| format!("WASAPI shared init failed on '{}': {e}", dev_info.name))?;
        (
            fmt.nSamplesPerSec,
            fmt.nChannels.max(1) as usize,
            fmt.wBitsPerSample,
            is_flt,
        )
    };

    let capture_client: IAudioCaptureClient = audio_client
        .GetService()
        .map_err(|e| format!("IAudioCaptureClient unavailable: {e}"))?;
    audio_client
        .Start()
        .map_err(|e| format!("WASAPI Start failed: {e}"))?;

    Ok(OpenedWasapiCapture {
        device_id: dev_info.id,
        device_name: dev_info.name,
        device_kind: dev_info.kind,
        audio_client,
        capture_client,
        sample_rate,
        channels,
        bits_per_sample,
        is_float,
        mix_format_ptr: mix_ptr,
    })
}

fn try_groq_whisper_transcribe(
    base_url: &str,
    api_key: &str,
    stt_model: &str,
    wav_bytes: &[u8],
) -> Result<String, String> {
    let model = if stt_model.trim().is_empty() {
        "whisper-large-v3-turbo"
    } else {
        stt_model.trim()
    };
    let endpoint = format!("{}/audio/transcriptions", base_url.trim_end_matches('/'));
    // Deliberately omit custom prompt keywords ("Milky/Ollama/Qwen") so Whisper never echoes
    // prompt words on low-SNR silence, and request verbose_json for no_speech_prob gating.
    let envelope = serde_json::json!({
        "endpoint": endpoint,
        "apiKey": api_key.trim(),
        "multipartWavBase64": BASE64.encode(wav_bytes),
        "model": model,
        "language": "en",
        "responseFormat": "verbose_json",
    })
    .to_string();
    let json = crate::assistant::run_windows_https_json(&envelope)?;
    if let Some(segs) = json.get("segments").and_then(|s| s.as_array()) {
        if !segs.is_empty() {
            let mut kept = Vec::new();
            for seg in segs {
                let no_speech = seg
                    .get("no_speech_prob")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(0.0);
                let comp = seg
                    .get("compression_ratio")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(1.0);
                let logprob = seg
                    .get("avg_logprob")
                    .and_then(|v| v.as_f64())
                    .unwrap_or(-0.3);
                if no_speech > 0.50 || comp > 2.2 || logprob < -1.05 {
                    continue;
                }
                if let Some(txt) = seg.get("text").and_then(|v| v.as_str()) {
                    let clean = txt.trim();
                    if !clean.is_empty() {
                        kept.push(clean.to_string());
                    }
                }
            }
            return Ok(kept.join(" ").trim().to_string());
        }
    }
    Ok(json
        .get("text")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string())
}

fn emit_cloud_fallback(app: &AppHandle, stage: &str, reason: String, switched_to: &str) {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let _ = app.emit_to(
        "desktop-canvas",
        "milkyshell:cloud-fallback",
        CloudFallbackEvent {
            stage: stage.to_string(),
            reason,
            switched_to: switched_to.to_string(),
            timestamp_ms: ts,
        },
    );
}

fn transcribe_and_dispatch(
    runtime: &Arc<VoiceRuntime>,
    app: &AppHandle,
    sapi_opt: &mut Option<SapiWorker>,
    sapi_unavailable: &mut bool,
    samples: Vec<i16>,
    device_name: &str,
    device_kind: &str,
    device_id: &str,
    cfg: &VoiceListenerConfig,
    from_ptt: bool,
    from_armed: bool,
    ambient_rms: f32,
) {
    if !from_ptt && !has_plausible_speech_pcm(&samples, ambient_rms) {
        return;
    }

    let normalized = normalize_speech_pcm16(&samples);
    let wav_bytes = if normalized.is_empty() {
        encode_wav_pcm16(&normalized, TARGET_SAMPLE_RATE)
    } else {
        let hound_wav = encode_wav_with_hound(&normalized, TARGET_SAMPLE_RATE);
        if hound_wav.len() >= 44 {
            hound_wav
        } else {
            encode_wav_pcm16(&normalized, TARGET_SAMPLE_RATE)
        }
    };

    emit_telemetry(
        app,
        VoiceTelemetryEvent {
            state: "transcribing".to_string(),
            rms: 0.0,
            peak: 0.0,
            device_id: device_id.to_string(),
            device_name: device_name.to_string(),
            device_kind: device_kind.to_string(),
            engine: if cfg.ai_engine_mode == "online" && !cfg.groq_api_key.trim().is_empty() {
                format!("Groq STT ({})", if cfg.groq_stt_model.is_empty() { "whisper-large-v3-turbo" } else { &cfg.groq_stt_model })
            } else {
                "Local Processing".to_string()
            },
            error_message: None,
        },
    );

    let mut online_stt_attempted = false;
    let groq_result = if cfg.ai_engine_mode == "online" && !cfg.groq_api_key.trim().is_empty() {
        online_stt_attempted = true;
        Some(try_groq_whisper_transcribe(
            &cfg.groq_base_url,
            &cfg.groq_api_key,
            &cfg.groq_stt_model,
            &wav_bytes,
        ))
    } else {
        None
    };

    let (raw_text, engine, conf) = if let Some(Ok(txt)) = groq_result.as_ref() {
        if !txt.trim().is_empty() && !is_whisper_hallucination(txt) {
            let stt_name = if cfg.groq_stt_model.trim().is_empty() {
                "whisper-large-v3-turbo"
            } else {
                cfg.groq_stt_model.trim()
            };
            (txt.clone(), format!("Groq ({stt_name})"), 0.96)
        } else {
            return;
        }
    } else {
        if let Some(Err(groq_err)) = groq_result {
            emit_cloud_fallback(app, "stt", groq_err, "Local Whisper / SAPI");
        } else if online_stt_attempted {
            emit_cloud_fallback(
                app,
                "stt",
                "Groq Whisper returned an empty transcript".to_string(),
                "Local Whisper / SAPI",
            );
        }
        if let Some(sidecar_txt) = try_sidecar_transcribe_bytes(
            &cfg.voice_sidecar_url,
            "",
            &cfg.ears_model,
            &wav_bytes,
        ) {
            if is_whisper_hallucination(&sidecar_txt) {
                return;
            }
            (sidecar_txt, format!("Whisper ({})", cfg.ears_model), 0.92)
        } else {
            let spawned_sidecar = ensure_voice_sidecar_started(&cfg.voice_sidecar_url);
            if !*sapi_unavailable {
                let wav_path = std::env::temp_dir().join("milkyshell_voice_utt.wav");
                if fs::write(&wav_path, &wav_bytes).is_ok() {
                    if sapi_opt.is_none() {
                        match SapiWorker::spawn(&cfg.wake_word) {
                            Ok(worker) => *sapi_opt = Some(worker),
                            Err(_) => *sapi_unavailable = true,
                        }
                    }
                    let mut recognized = (String::new(), 0.0f32);
                    if let Some(worker) = sapi_opt.as_mut() {
                        match worker.recognize_wav(&cfg.wake_word, &wav_path) {
                            Ok(res) => recognized = res,
                            Err(_) => {
                                *sapi_opt = None;
                            }
                        }
                    }
                    let _ = fs::remove_file(&wav_path);
                    if !recognized.0.is_empty() {
                        (recognized.0, "Windows SAPI (Native)".to_string(), recognized.1)
                    } else {
                        if *sapi_unavailable {
                            emit_telemetry(
                                app,
                                VoiceTelemetryEvent {
                                    state: "error".to_string(),
                                    rms: 0.0,
                                    peak: 0.0,
                                    device_id: device_id.to_string(),
                                    device_name: device_name.to_string(),
                                    device_kind: device_kind.to_string(),
                                    engine: "STT Booting".to_string(),
                                    error_message: Some(if spawned_sidecar {
                                        "Starting Whisper voice sidecar on 127.0.0.1:8765...".to_string()
                                    } else {
                                        "Voice sidecar offline & Windows SAPI unavailable".to_string()
                                    }),
                                },
                            );
                        }
                        return;
                    }
                } else {
                    return;
                }
            } else {
                emit_telemetry(
                    app,
                    VoiceTelemetryEvent {
                        state: "error".to_string(),
                        rms: 0.0,
                        peak: 0.0,
                        device_id: device_id.to_string(),
                        device_name: device_name.to_string(),
                        device_kind: device_kind.to_string(),
                        engine: "STT Booting".to_string(),
                        error_message: Some(if spawned_sidecar {
                            "Starting Whisper voice sidecar on 127.0.0.1:8765...".to_string()
                        } else {
                            "Voice sidecar offline & Windows SAPI unavailable".to_string()
                        }),
                    },
                );
                return;
            }
        }
    };

    let raw_trimmed = raw_text.trim().to_string();
    if raw_trimmed.is_empty() {
        return;
    }
    let clean_raw = enforce_personal_vocabulary(&raw_trimmed, &cfg.personal_vocabulary);

    let (wake_hit, remainder) = extract_wake_and_command(&clean_raw, &cfg.wake_word);

    // Push-to-Talk: sends directly upon release (also strips optional trailing "dot")
    if from_ptt {
        let base_text = if wake_hit && !remainder.is_empty() {
            remainder
        } else {
            clean_raw.clone()
        };
        let (clean_cmd, _) = detect_and_strip_dot_cue(&base_text);
        if !clean_cmd.is_empty() {
            runtime.clear_dictation();
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "command".to_string(),
                    text: clean_cmd,
                    raw_text: clean_raw,
                    wake_matched: wake_hit,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
        }
        return;
    }

    // Two-stage flow:
    // Stage 1: First wake word (bare "wake up <word>") warms/activates all models & arms 30s dictation window.
    // Stage 2: Subsequent wake word + prompt (or speaking while armed) accumulates text and auto-sends on trailing "dot".
    if wake_hit {
        let was_activated = runtime.models_activated.swap(true, Ordering::SeqCst);
        if remainder.is_empty() {
            runtime.clear_dictation();
            runtime.arm_wake_window(Duration::from_secs(30));
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "armed".to_string(),
                    text: String::new(),
                    raw_text: clean_raw,
                    wake_matched: true,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
            return;
        }

        if is_voice_cancel_cue(&remainder) {
            runtime.clear_dictation();
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "heard".to_string(),
                    text: "Voice prompt cancelled.".to_string(),
                    raw_text: clean_raw,
                    wake_matched: true,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
            return;
        }

        let (stripped, has_dot) = detect_and_strip_dot_cue(&remainder);
        if has_dot {
            let final_cmd = if stripped.is_empty() {
                runtime.append_dictation("")
            } else {
                let prev = runtime.append_dictation("");
                if !was_activated || prev.is_empty() {
                    stripped
                } else {
                    runtime.append_dictation(&stripped)
                }
            };
            runtime.clear_dictation();
            if !final_cmd.is_empty() {
                let _ = app.emit_to(
                    "desktop-canvas",
                    "milkyshell:voice-transcript",
                    VoiceTranscriptEvent {
                        kind: "command".to_string(),
                        text: final_cmd,
                        raw_text: clean_raw,
                        wake_matched: true,
                        device_name: device_name.to_string(),
                        engine,
                        confidence: conf,
                    },
                );
            }
        } else {
            let buffered = if was_activated {
                runtime.set_dictation_buffer(&stripped)
            } else {
                runtime.set_dictation_buffer(&stripped)
            };
            runtime.arm_wake_window(Duration::from_secs(30));
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "dictating".to_string(),
                    text: buffered,
                    raw_text: clean_raw,
                    wake_matched: true,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
        }
        return;
    }

    if from_armed {
        if is_voice_cancel_cue(&clean_raw) {
            runtime.clear_dictation();
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "heard".to_string(),
                    text: "Voice prompt cancelled.".to_string(),
                    raw_text: clean_raw,
                    wake_matched: false,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
            return;
        }
        let (stripped, has_dot) = detect_and_strip_dot_cue(&clean_raw);
        let combined = runtime.append_dictation(&stripped);
        if has_dot {
            runtime.clear_dictation();
            if !combined.is_empty() {
                let _ = app.emit_to(
                    "desktop-canvas",
                    "milkyshell:voice-transcript",
                    VoiceTranscriptEvent {
                        kind: "command".to_string(),
                        text: combined,
                        raw_text: clean_raw,
                        wake_matched: true,
                        device_name: device_name.to_string(),
                        engine,
                        confidence: conf,
                    },
                );
            }
        } else {
            runtime.arm_wake_window(Duration::from_secs(30));
            let _ = app.emit_to(
                "desktop-canvas",
                "milkyshell:voice-transcript",
                VoiceTranscriptEvent {
                    kind: "dictating".to_string(),
                    text: combined,
                    raw_text: clean_raw,
                    wake_matched: true,
                    device_name: device_name.to_string(),
                    engine,
                    confidence: conf,
                },
            );
        }
        return;
    }

    let _ = app.emit_to(
        "desktop-canvas",
        "milkyshell:voice-transcript",
        VoiceTranscriptEvent {
            kind: "heard".to_string(),
            text: clean_raw.clone(),
            raw_text: clean_raw,
            wake_matched: false,
            device_name: device_name.to_string(),
            engine,
            confidence: conf,
        },
    );
}

fn run_capture_worker(runtime: Arc<VoiceRuntime>, app: AppHandle) {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (runtime, app);
        return;
    }

    #[cfg(target_os = "windows")]
    unsafe {
        let com = CoInitializeEx(None, COINIT_MULTITHREADED);
        let mut sapi_worker: Option<SapiWorker> = None;
        let mut sapi_unavailable = false;
        if let Ok(cfg) = runtime.config.lock().map(|g| g.clone()) {
            let _ = ensure_voice_sidecar_started(&cfg.voice_sidecar_url);
        }

        while !runtime.stop_signal.load(Ordering::SeqCst) {
            let cfg = runtime
                .config
                .lock()
                .map(|g| g.clone())
                .unwrap_or_default();
            if !cfg.wake_enabled && !runtime.ptt_active.load(Ordering::SeqCst) {
                break;
            }
            runtime.reselect_signal.store(false, Ordering::SeqCst);

            let capture = match open_wasapi_capture(&cfg.audio_input_device_id) {
                Ok(c) => c,
                Err(err) => {
                    emit_telemetry(
                        &app,
                        VoiceTelemetryEvent {
                            state: "error".to_string(),
                            rms: 0.0,
                            peak: 0.0,
                            device_id: String::new(),
                            device_name: "No Microphone".to_string(),
                            device_kind: "mic".to_string(),
                            engine: "WASAPI".to_string(),
                            error_message: Some(err),
                        },
                    );
                    thread::sleep(Duration::from_millis(1200));
                    continue;
                }
            };

            let mut pre_roll: VecDeque<i16> = VecDeque::with_capacity(PRE_ROLL_SAMPLES + FRAME_SAMPLES);
            let mut utt_buf: Vec<i16> = Vec::new();
            let mut in_speech = false;
            let mut ptt_was_on = false;
            let mut silence_frames = 0u32;
            let mut onset_frames = 0u32;
            let mut ambient_rms = 0.008f32;
            let mut hp_prev_in = 0.0f32;
            let mut hp_prev_out = 0.0f32;
            let mut pending_16k: Vec<f32> = Vec::with_capacity(2048);
            let mut last_telemetry = Instant::now();
            let mut last_device_poll = Instant::now();
            let mut err_streak = 0u32;

            'stream_loop: while !runtime.stop_signal.load(Ordering::SeqCst) {
                if runtime.reselect_signal.load(Ordering::SeqCst) {
                    break 'stream_loop;
                }

                let cur_cfg = runtime
                    .config
                    .lock()
                    .map(|g| g.clone())
                    .unwrap_or_default();
                let ptt_now = runtime.ptt_active.load(Ordering::SeqCst);
                if !cur_cfg.wake_enabled && !ptt_now && !in_speech {
                    break 'stream_loop;
                }

                // Periodically re-check if Windows connected Bluetooth headset or wired earphones
                if !in_speech
                    && !ptt_now
                    && cur_cfg.audio_input_device_id.eq_ignore_ascii_case("auto")
                    && last_device_poll.elapsed() > Duration::from_secs(2)
                {
                    last_device_poll = Instant::now();
                    let list = list_audio_input_devices();
                    if let Some(best_idx) = pick_preferred_device_index(&list, "auto") {
                        if list[best_idx].id != capture.device_id {
                            break 'stream_loop;
                        }
                    }
                }

                // Drain WASAPI packets
                let mut got_packet = true;
                while got_packet {
                    let packet_frames = match capture.capture_client.GetNextPacketSize() {
                        Ok(n) => {
                            err_streak = 0;
                            n
                        }
                        Err(_) => {
                            err_streak += 1;
                            if err_streak > 4 {
                                break 'stream_loop;
                            }
                            break;
                        }
                    };
                    if packet_frames == 0 {
                        got_packet = false;
                        continue;
                    }

                    let mut data_ptr: *mut u8 = std::ptr::null_mut();
                    let mut num_frames = 0u32;
                    let mut flags = 0u32;
                    if capture
                        .capture_client
                        .GetBuffer(&mut data_ptr, &mut num_frames, &mut flags, None, None)
                        .is_err()
                    {
                        break 'stream_loop;
                    }

                    if (flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32)) != 0 || data_ptr.is_null() {
                        let silence_len =
                            ((num_frames as f64) * (TARGET_SAMPLE_RATE as f64) / (capture.sample_rate.max(8000) as f64)).round() as usize;
                        pending_16k.resize(pending_16k.len() + silence_len, 0.0);
                    } else {
                        let byte_count =
                            (num_frames as usize) * capture.channels * ((capture.bits_per_sample / 8) as usize);
                        let raw_slice = std::slice::from_raw_parts(data_ptr, byte_count);
                        let mono = convert_frames_to_mono_f32(
                            raw_slice,
                            num_frames as usize,
                            capture.channels,
                            capture.bits_per_sample,
                            capture.is_float,
                        );
                        let resampled = resample_mono_to_16k(&mono, capture.sample_rate);
                        pending_16k.extend_from_slice(&resampled);
                    }
                    let _ = capture.capture_client.ReleaseBuffer(num_frames);
                }

                // Handle manual PTT start/stop transitions
                if ptt_now && !ptt_was_on {
                    ptt_was_on = true;
                    in_speech = true;
                    silence_frames = 0;
                    utt_buf.clear();
                    for &s in &pre_roll {
                        utt_buf.push(s);
                    }
                } else if !ptt_now && ptt_was_on {
                    ptt_was_on = false;
                    in_speech = false;
                    if utt_buf.len() >= MIN_UTTERANCE_SAMPLES / 2 {
                        let captured = std::mem::take(&mut utt_buf);
                        transcribe_and_dispatch(
                            &runtime,
                            &app,
                            &mut sapi_worker,
                            &mut sapi_unavailable,
                            captured,
                            &capture.device_name,
                            &capture.device_kind,
                            &capture.device_id,
                            &cur_cfg,
                            true,
                            false,
                            ambient_rms,
                        );
                    }
                    utt_buf.clear();
                }

                // Process 20ms frames at 16kHz
                let gain = cur_cfg.mic_gain.clamp(0.5, 4.0);
                while pending_16k.len() >= FRAME_SAMPLES {
                    let frame: Vec<f32> = pending_16k.drain(..FRAME_SAMPLES).collect();
                    let mut frame_i16 = Vec::with_capacity(FRAME_SAMPLES);
                    let mut sum_sq = 0.0f32;
                    let mut max_peak = 0.0f32;

                    for raw_x in frame {
                        // Gentle 65 Hz high-pass filter to remove hum & wind rumble
                        let hp = raw_x - hp_prev_in + 0.974 * hp_prev_out;
                        hp_prev_in = raw_x;
                        hp_prev_out = hp;
                        let g = (hp * gain).clamp(-1.0, 1.0);
                        sum_sq += g * g;
                        if g.abs() > max_peak {
                            max_peak = g.abs();
                        }
                        frame_i16.push((g * 32767.0).round() as i16);
                    }

                    let rms = (sum_sq / (FRAME_SAMPLES as f32)).sqrt();
                    let gated = runtime.is_tts_gated();

                    // Maintain rolling pre-roll ring buffer
                    for &s in &frame_i16 {
                        if pre_roll.len() >= PRE_ROLL_SAMPLES {
                            pre_roll.pop_front();
                        }
                        pre_roll.push_back(s);
                    }

                    if gated && !ptt_now {
                        if in_speech {
                            in_speech = false;
                            utt_buf.clear();
                        }
                        onset_frames = 0;
                        continue;
                    }

                    let thresh = (ambient_rms * 3.15).clamp(0.016, 0.12);
                    let is_voiced = rms > thresh;

                    if ptt_now {
                        utt_buf.extend_from_slice(&frame_i16);
                        if utt_buf.len() >= MAX_UTTERANCE_SAMPLES {
                            runtime.ptt_active.store(false, Ordering::SeqCst);
                        }
                    } else if !in_speech {
                        if !is_voiced {
                            ambient_rms = (ambient_rms * 0.96 + rms * 0.04).clamp(0.004, 0.055);
                            onset_frames = 0;
                        } else {
                            onset_frames += 1;
                            if onset_frames >= 4 {
                                in_speech = true;
                                onset_frames = 0;
                                silence_frames = 0;
                                utt_buf.clear();
                                for &s in &pre_roll {
                                    utt_buf.push(s);
                                }
                            }
                        }
                    } else {
                        utt_buf.extend_from_slice(&frame_i16);
                        if is_voiced {
                            silence_frames = 0;
                        } else {
                            silence_frames += 1;
                        }

                        let end_pause_frames = if runtime.is_armed_active() { 45 } else { 32 }; // 900ms armed, 640ms wake
                        if silence_frames >= end_pause_frames || utt_buf.len() >= MAX_UTTERANCE_SAMPLES {
                            in_speech = false;
                            silence_frames = 0;
                            if utt_buf.len() >= MIN_UTTERANCE_SAMPLES {
                                let captured = std::mem::take(&mut utt_buf);
                                let armed_used = runtime.is_armed_active();
                                transcribe_and_dispatch(
                                    &runtime,
                                    &app,
                                    &mut sapi_worker,
                                    &mut sapi_unavailable,
                                    captured,
                                    &capture.device_name,
                                    &capture.device_kind,
                                    &capture.device_id,
                                    &cur_cfg,
                                    false,
                                    armed_used,
                                    ambient_rms,
                                );
                            } else {
                                utt_buf.clear();
                            }
                        }
                    }

                    if last_telemetry.elapsed() >= Duration::from_millis(95) {
                        last_telemetry = Instant::now();
                        let state = if ptt_now {
                            "ptt"
                        } else if runtime.is_armed_active() {
                            "armed"
                        } else if in_speech {
                            "speech"
                        } else {
                            "listening"
                        };
                        emit_telemetry(
                            &app,
                            VoiceTelemetryEvent {
                                state: state.to_string(),
                                rms: (rms * 3.5).min(1.0),
                                peak: max_peak,
                                device_id: capture.device_id.clone(),
                                device_name: capture.device_name.clone(),
                                device_kind: capture.device_kind.clone(),
                                engine: "Windows WASAPI".to_string(),
                                error_message: None,
                            },
                        );
                    }
                }

                thread::sleep(Duration::from_millis(18));
            }
        }

        emit_telemetry(
            &app,
            VoiceTelemetryEvent {
                state: "idle".to_string(),
                rms: 0.0,
                peak: 0.0,
                device_id: String::new(),
                device_name: "Paused".to_string(),
                device_kind: "mic".to_string(),
                engine: "WASAPI".to_string(),
                error_message: None,
            },
        );
        if com.is_ok() {
            CoUninitialize();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_bluetooth_headsets_wired_earphones_and_drivers() {
        assert_eq!(
            classify_audio_device_kind("Headset (AirPods Pro Hands-Free AG Audio)"),
            "bluetooth"
        );
        assert_eq!(
            classify_audio_device_kind("Microphone (Realtek(R) Audio)"),
            "headset"
        );
        assert_eq!(
            classify_audio_device_kind("Microphone Array (Realtek(R) Audio)"),
            "driver"
        );
        assert_eq!(
            classify_audio_device_kind("AI Noise-cancelling Input (ASUS Utility)"),
            "driver"
        );
        assert_eq!(
            classify_audio_device_kind("Microphone (Maono AI Microphone USB)"),
            "usb"
        );
    }

    #[test]
    fn auto_prefers_bluetooth_or_headset_over_system_driver() {
        let devs = vec![
            AudioInputDeviceInfo {
                id: "drv-1".to_string(),
                name: "AI Noise-cancelling Input (ASUS Utility)".to_string(),
                kind: "driver".to_string(),
                is_default_console: true,
                is_default_communications: false,
                is_recommended: false,
            },
            AudioInputDeviceInfo {
                id: "bt-1".to_string(),
                name: "Headset (Boat Nirvana Hands-Free AG Audio)".to_string(),
                kind: "bluetooth".to_string(),
                is_default_console: false,
                is_default_communications: true,
                is_recommended: false,
            },
        ];
        assert_eq!(pick_preferred_device_index(&devs, "auto"), Some(1));
        assert_eq!(pick_preferred_device_index(&devs, "drv-1"), Some(0));
        assert_eq!(pick_preferred_device_index(&devs, "unplugged-id"), Some(1));
    }

    #[test]
    fn converts_and_resamples_stereo_float_audio_with_silent_right_channel() {
        // 4 stereo float32 frames: L has 0.5 signal, R is silent 0.0 -> must preserve 0.5 signal
        let mut bytes = Vec::new();
        for _ in 0..4 {
            bytes.extend_from_slice(&0.5f32.to_le_bytes());
            bytes.extend_from_slice(&0.0f32.to_le_bytes());
        }
        let mono = convert_frames_to_mono_f32(&bytes, 4, 2, 32, true);
        assert_eq!(mono.len(), 4);
        assert!((mono[0] - 0.5).abs() < 0.01);

        let resampled = resample_mono_to_16k(&vec![0.25f32; 480], 48_000);
        assert_eq!(resampled.len(), 160);
    }

    #[test]
    fn encodes_valid_pcm16_wav_header() {
        let wav = encode_wav_pcm16(&[0, 1000, -1000], 16_000);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(wav.len(), 44 + 6);
    }

    #[test]
    fn wake_matcher_handles_commands_armed_and_phonetic_slips() {
        assert_eq!(
            extract_wake_and_command("Wake up Milky, what is the date and time", "Wake up Milky"),
            (true, "what is the date and time".to_string())
        );
        assert_eq!(
            extract_wake_and_command("Wake up Milky", "Wake up Milky"),
            (true, "".to_string())
        );
        assert_eq!(
            extract_wake_and_command("wake up milki open calculator", "Wake up Milky"),
            (true, "open calculator".to_string())
        );
        assert_eq!(
            extract_wake_and_command("Wake up Daddy, pin notepad", "Wake up Daddy"),
            (true, "pin notepad".to_string())
        );
        assert_eq!(
            extract_wake_and_command("just random youtube audio", "Wake up Milky"),
            (false, "just random youtube audio".to_string())
        );
        assert_eq!(
            extract_wake_and_command("Wake up Jarvis open notepad dot", "Wake up Milky"),
            (true, "open notepad dot".to_string())
        );
        assert_eq!(
            extract_wake_and_command("hey wake up Friday", "Wake up Milky"),
            (true, "".to_string())
        );
    }

    #[test]
    fn dot_cue_detector_strips_trailing_dot_and_preserves_middle_words() {
        assert_eq!(
            detect_and_strip_dot_cue("create a note buy milk dot."),
            ("create a note buy milk".to_string(), true)
        );
        assert_eq!(
            detect_and_strip_dot_cue("set brightness to 60 dot"),
            ("set brightness to 60".to_string(), true)
        );
        assert_eq!(
            detect_and_strip_dot_cue("dot"),
            ("".to_string(), true)
        );
        assert_eq!(
            detect_and_strip_dot_cue("dot matrix printer status"),
            ("dot matrix printer status".to_string(), false)
        );
    }

    #[test]
    fn enforces_personal_vocabulary_deterministically() {
        let vocab = vec![
            "MilkyShell".to_string(),
            "PostgreSQL".to_string(),
            "eClinicalWorks".to_string(),
        ];
        let fixed = enforce_personal_vocabulary(
            "Open milki shell and check e clinical works query",
            &vocab,
        );
        assert!(fixed.contains("MilkyShell"));
        assert!(fixed.contains("eClinicalWorks"));
        let _ = check_cpal_default_mic();
    }

    #[test]
    fn rejects_silence_noise_and_whisper_hallucination_loops() {
        let low_static = vec![120i16; 320 * 12];
        assert!(!has_plausible_speech_pcm(&low_static, 0.008));

        let real_voice: Vec<i16> = (0..(320 * 10))
            .map(|i| (((i as f32) * 0.25).sin() * 4500.0) as i16)
            .collect();
        assert!(has_plausible_speech_pcm(&real_voice, 0.008));

        assert!(is_whisper_hallucination(
            "Ollama, Qwen, Qwen, Qwen, Qwen, Qwen. Mix with a little oil"
        ));
        assert!(is_whisper_hallucination("S. I če? Nuk, Nuk, Nuk, Nuk"));
        assert!(!is_whisper_hallucination("Wake up Milky create a note skip dot"));
    }

    #[test]
    fn enumerates_windows_audio_devices_cleanly() {
        let devs = list_audio_input_devices();
        for d in &devs {
            assert!(!d.id.is_empty());
            assert!(!d.name.is_empty());
        }
    }
}
