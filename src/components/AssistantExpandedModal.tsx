import { FormEvent, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  FileDown,
  Keyboard,
  Layers,
  Mic,
  Play,
  Plus,
  Power,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  DEFAULT_ASSISTANT_CONFIG,
  detectHardwareProfile,
  queryAuditLogs,
  runCoderPlayground,
  runGroqPlayground,
  testLlmConnection,
  triggerPanicRecovery,
} from "../lib/tauri";
import {
  AssistantConfig,
  AssistantMode,
  AssistantRuntimeStatus,
  AudioInputDeviceInfo,
  ChatMessageEntry,
  ConnectionTestResult,
  DetectedHardwareProfile,
  ToolCallAuditEntry,
  TrainingExportResult,
  UpdateCheckResult,
  VoiceTelemetryEvent,
} from "../types/shell";

type ModelPresetKey = "ultra-light" | "balanced-4gb" | "standard-8gb" | "power-24gb";

const MODEL_PRESETS: Record<
  ModelPresetKey,
  {
    label: string;
    activeModel: string;
    gamingCpuModel: string;
    earsModel: string;
    voiceModel: string;
    widgetCoderModel: string;
  }
> = {
  "ultra-light": {
    label: "Ultra-Light (1GB / CPU)",
    activeModel: "qwen3.5:0.8b",
    gamingCpuModel: "qwen3.5:0.8b",
    earsModel: "tiny.en-int8",
    voiceModel: "windows-sapi",
    widgetCoderModel: "local-ollama",
  },
  "balanced-4gb": {
    label: "Balanced (4GB RTX 3050)",
    activeModel: "qwen3.5:2b",
    gamingCpuModel: "qwen3.5:0.8b",
    earsModel: "base.en-int8",
    voiceModel: "piper-en_US",
    widgetCoderModel: "llama-3.1-8b-instant",
  },
  "standard-8gb": {
    label: "Standard (8GB VRAM)",
    activeModel: "qwen3:4b",
    gamingCpuModel: "qwen3.5:2b",
    earsModel: "small.en-int8",
    voiceModel: "kokoro-82m",
    widgetCoderModel: "llama-3.3-70b-versatile",
  },
  "power-24gb": {
    label: "Power (12–24GB VRAM)",
    activeModel: "qwen3:14b",
    gamingCpuModel: "qwen3:4b",
    earsModel: "medium.en-int8",
    voiceModel: "kokoro-82m",
    widgetCoderModel: "llama-3.3-70b-versatile",
  },
};

const EARS_OPTIONS = [
  "tiny.en-int8",
  "base.en-int8",
  "small.en-int8",
  "medium.en-int8",
];
const VOICE_OPTIONS = ["windows-sapi", "piper-en_US", "kokoro-82m"];
const WIDGET_CODER_OPTIONS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "qwen/qwen3-coder:free",
  "deepseek/deepseek-r1:free",
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
  "qwen/qwen3-32b",
  "qwen-3-32b",
  "codestral-latest",
  "llama-3.3-70b-versatile",
  "llama-3.1-8b-instant",
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "local-ollama",
];

type CoderProviderId =
  | "gemini"
  | "openrouter"
  | "cerebras"
  | "mistral"
  | "groq"
  | "local-ollama"
  | "custom";

const CODER_PROVIDER_PRESETS: Record<
  Exclude<CoderProviderId, "custom">,
  {
    label: string;
    short: string;
    baseUrl: string;
    defaultModel: string;
    models: string[];
    hint: string;
  }
> = {
  gemini: {
    label: "Google Gemini AI Studio (Free · 1M ctx)",
    short: "Gemini Free",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    models: ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"],
    hint: "Best free coding tier (~10–15 RPM, up to 1,500 RPD on Flash via OpenAI-compatible API).",
  },
  openrouter: {
    label: "OpenRouter Free Tier (:free)",
    short: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "qwen/qwen3-coder:free",
    models: [
      "qwen/qwen3-coder:free",
      "deepseek/deepseek-r1:free",
      "meta-llama/llama-3.3-70b-instruct:free",
    ],
    hint: "Unified API for rotated open-weights :free coding models (~20 RPM / 50 RPD free).",
  },
  cerebras: {
    label: "Cerebras Inference (High-Speed)",
    short: "Cerebras",
    baseUrl: "https://api.cerebras.ai/v1",
    defaultModel: "qwen-3-32b",
    models: ["qwen-3-32b", "llama-3.3-70b", "llama3.1-8b"],
    hint: "Extremely fast inference for Qwen & Llama open weights.",
  },
  mistral: {
    label: "Mistral AI (Codestral / Devstral)",
    short: "Mistral",
    baseUrl: "https://api.mistral.ai/v1",
    defaultModel: "codestral-latest",
    models: ["codestral-latest", "devstral-small-latest", "mistral-small-latest"],
    hint: "Experimentation free tier supporting Codestral & Devstral coding models.",
  },
  groq: {
    label: "Groq Cloud (Reuse Groq Key)",
    short: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b",
    models: [
      "openai/gpt-oss-120b",
      "openai/gpt-oss-20b",
      "qwen/qwen3.8-27b",
      "qwen/qwen3-32b",
      "llama-3.3-70b-versatile",
      "llama-3.1-8b-instant",
    ],
    hint: "Routes widget coding using your existing Groq API key (avoid whisper/prompt-guard/orpheus/safeguard).",
  },
  "local-ollama": {
    label: "Local Ollama Only (Offline)",
    short: "Local Ollama",
    baseUrl: "",
    defaultModel: "local-ollama",
    models: ["local-ollama"],
    hint: "Runs strictly offline on your GPU/CPU Ollama model.",
  },
};

function isNonCodingUtilityModel(modelId: string): boolean {
  const m = modelId.toLowerCase();
  return (
    m.includes("whisper") ||
    m.includes("orpheus") ||
    m.includes("prompt-guard") ||
    m.includes("safeguard") ||
    m.includes("tts")
  );
}

const DESKTOP_TOOL_GUIDE = [
  {
    widget: "AI Watch & Hands-Free Voice",
    summary: "Voice wake-up ('Wake up Milky' / 'Wake up Daddy'), push-to-talk hotkey, CPU int8 Whisper STT, spoken TTS replies & time/vitals lookup.",
    tools: ["get_time_and_date", "get_system_vitals", "set_assistant_mode", "/time", "/vitals"],
    tips: [
      "Say 'Wake up Milky' or 'Wake up Daddy' to auto-start Ollama and issue commands hands-free.",
      "Press your Push-to-Talk hotkey (e.g. Ctrl+Win) to speak any command directly without the wake prefix.",
      "Add custom names/acronyms in Personal Vocabulary so Whisper never mangles spelling.",
    ],
    examplePrompt: "What is today's date, time, and GPU VRAM usage?",
  },
  {
    widget: "Sticky Notes Hub & Calendar Reminders",
    summary: "Create, edit, search (FTS5), pin, pop-out floating cards, attach/paste/drop images into notes, manage reminders, and click the Blue dot to swap to Quarantined Mail.",
    tools: ["create_note", "update_note", "delete_note", "list_sticky_notes", "search_notes", "create_reminder", "list_reminders", "delete_reminder"],
    tips: [
      "Paste screenshots with Ctrl+V inside any note, drop image files, or click the Image icon to attach.",
      "Click the Blue dot beside 'Sticky Notes Hub' to open Quarantined Gmail; click the Green dot to return.",
    ],
    examplePrompt: "/note Build Review | Check voice wake word and Groq playground",
  },
  {
    widget: "Bottom Dock, Start Menu & Win+X",
    summary: "Launch or pin Windows apps to the bottom dock, manage windows, view Copy/Move/Extract/Download progress, and open the right-click Win+X Power User Menu.",
    tools: ["open_app", "pin_app_to_bottom_dock", "unpin_app_from_bottom_dock", "list_installed_apps"],
    tips: [
      "Right-click the Start button for the full Win+X menu (Device Manager, Terminal, Task Manager, Settings, Disk Mgmt, Run, Sleep/Restart).",
      "Top-right Eye icon right after the clock hides or restores the native Windows taskbar cleanly.",
    ],
    examplePrompt: "Pin calculator and notepad to the bottom dock",
  },
  {
    widget: "Window Management & Desktop Layouts",
    summary: "List, focus, minimize, close, and auto-tile open OS windows cleanly, or relocate/hide MilkyShell desktop widgets via SQLite layout.",
    tools: ["list_open_windows", "focus_window", "tile_windows", "minimize_window", "close_window", "show_desktop", "move_widget", "switch_layout"],
    tips: [
      "Tile modes: 'grid', 'side-by-side', and 'focus'. Moving widgets updates layout.json without modifying code.",
    ],
    examplePrompt: "/tile grid",
  },
  {
    widget: "Quick Settings, Wi-Fi, Bluetooth & Notifications",
    summary: "Adjust volume, mute, monitor brightness, scan/connect Wi-Fi profiles, view paired Bluetooth devices, toggle Night Light/Hotspot/Energy Saver/Airplane/Captions, and read Windows toasts.",
    tools: ["set_volume", "toggle_mute", "set_brightness", "toggle_wifi", "toggle_bluetooth", "list_windows_notifications"],
    tips: [
      "Click '>' next to Wi-Fi or Bluetooth in the bottom dock Quick Settings to switch networks or devices inline.",
    ],
    examplePrompt: "Set system volume to 45 and list my Windows notifications",
  },
  {
    widget: "DOG (Sandboxed Vibe-Code Deck) & Space Dock",
    summary: "Generate isolated <iframe sandbox='allow-scripts'> micro-apps (1x Square left/pair or 2x Full Horizontal Rectangle), save data via One-Way Data Diode SQLite storage, and launch web workspace groups.",
    tools: ["widget_storage_read", "widget_storage_write", "launch_space_dock", "/space"],
    tips: [
      "Swipe 4 ways inside DOG: vertical wheel/trackpad scrolls Top/Bottom; horizontal swipe or PgUp/PgDn flips Left/Right pages.",
      "Every generated card stays offline (connect-src 'none') unless toggled ON, with 3-version Rollback Vault & Kill/Reset button.",
    ],
    examplePrompt: "/space Dev & Research",
  },
  {
    widget: "Quarantined Gmail & Safe File / Temp Tools",
    summary: "Read-only Gmail inspection (tools: [] forced in Rust during summarization), append-only file search/creation inside allowlisted folders, and silent 24h %TEMP% cleanup.",
    tools: ["summarize_gmail_inbox", "safe_search_files", "safe_create_files", "clean_old_temp_files", "/gmail", "/clean"],
    tips: [
      "Global Panic Hotkey Ctrl+Alt+Shift+Esc immediately unloads GPU VRAM, restores display gamma, restores the native taskbar, and launches explorer.exe.",
      "Red safety tier permanently blocks PowerShell/CMD execution, .ssh, .env, cookies, and C:\\Windows system paths.",
    ],
    examplePrompt: "/clean",
  },
];

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const PHASES_PLAN = [
  {
    phase: "Phase 1",
    title: "Workshop & GPU Verify",
    detail: "Ollama + NVIDIA RTX 3050 4 GB VRAM + Qwen3.5-2B / 0.8B",
    status: "Integrated",
  },
  {
    phase: "Phase 2",
    title: "Local Brain & Memory",
    detail: "Loopback /api/chat streaming + persistent chat store",
    status: "Integrated",
  },
  {
    phase: "Phase 3",
    title: "Hands (Desktop + UI Tools)",
    detail: "Win32 local time + 34 OS & MilkyShell UI tool handlers",
    status: "Integrated",
  },
  {
    phase: "Phase 4",
    title: "Safety Gate & Audit Log",
    detail: "Allowlist, Yes/No prompt & assistant_audit.jsonl",
    status: "Integrated",
  },
  {
    phase: "Phase 5",
    title: "Ears (Native WASAPI + STT)",
    detail: "Auto Bluetooth/Earphone/Driver WASAPI + SAPI & Whisper Sidecar",
    status: "Integrated",
  },
  {
    phase: "Phase 6",
    title: "Voice (TTS)",
    detail: "Windows speech output + anti-echo gating & piper-tts bridge",
    status: "Integrated",
  },
  {
    phase: "Phase 7",
    title: "Hands-Free Wake & Modes",
    detail: "Continuous Wake up Milky/Daddy VAD listener + Gaming 0G VRAM",
    status: "Integrated",
  },
  {
    phase: "Phase 8",
    title: "Make It Yours (QLoRA & RAG)",
    detail: "1-click training_data.jsonl export + Sticky Notes search",
    status: "Integrated",
  },
];

interface AssistantExpandedModalProps {
  initialTab: "chat" | "guide" | "resources" | "safety" | "phases";
  config: AssistantConfig;
  messages: ChatMessageEntry[];
  toolLogs: ToolCallAuditEntry[];
  runtimeStatus: AssistantRuntimeStatus | null;
  pullProgressLabel: string | null;
  audioDevices: AudioInputDeviceInfo[];
  voiceTelemetry: VoiceTelemetryEvent;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;
  updateStatusMsg: string | null;
  onClose: () => void;
  onSendPrompt?: (prompt: string) => Promise<void>;
  onUpdateConfig: (patch: Partial<AssistantConfig>) => void;
  onSetMode: (mode: AssistantMode) => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  onRefreshAudioDevices: () => Promise<void>;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
  onStartOllama: () => Promise<void>;
  onUnloadVram: () => Promise<void>;
  onPullModel: (model: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onExportTraining: () => Promise<TrainingExportResult>;
}

export function AssistantExpandedModal({
  initialTab,
  config,
  messages,
  toolLogs,
  runtimeStatus,
  pullProgressLabel,
  audioDevices,
  voiceTelemetry,
  appVersion,
  updateInfo,
  updateStatusMsg,
  onClose,
  onSendPrompt,
  onUpdateConfig,
  onSetMode,
  onRefreshStatus,
  onRefreshAudioDevices,
  onCheckUpdates,
  onInstallUpdate,
  onStartOllama,
  onUnloadVram,
  onPullModel,
  onClearHistory,
  onExportTraining,
}: AssistantExpandedModalProps) {
  const [tab, setTab] = useState<"chat" | "guide" | "resources" | "safety" | "phases">(
    initialTab
  );
  const [newAllowApp, setNewAllowApp] = useState("");
  const [newAllowDir, setNewAllowDir] = useState("");
  const [newVocabWord, setNewVocabWord] = useState("");
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [detectedHw, setDetectedHw] = useState<DetectedHardwareProfile | null>(
    null
  );
  const [detectBusy, setDetectBusy] = useState(false);
  const [ollamaTest, setOllamaTest] = useState<ConnectionTestResult | null>(null);
  const [groqTest, setGroqTest] = useState<ConnectionTestResult | null>(null);
  const [coderTest, setCoderTest] = useState<ConnectionTestResult | null>(null);
  const [testingProvider, setTestingProvider] = useState<string | null>(null);
  const [playgroundPrompt, setPlaygroundPrompt] = useState(
    "Reply with a 1-sentence greeting confirming Groq model connectivity."
  );
  const [playgroundBusy, setPlaygroundBusy] = useState(false);
  const [playgroundResult, setPlaygroundResult] = useState<{
    ok: boolean;
    latencyMs: number;
    modelUsed?: string;
    output: string;
    redactedCount?: number;
  } | null>(null);
  const [coderPlaygroundPrompt, setCoderPlaygroundPrompt] = useState(
    "Return a tiny <div>OK</div> HTML badge confirming coding model connectivity."
  );
  const [coderPlaygroundBusy, setCoderPlaygroundBusy] = useState(false);
  const [coderPlaygroundResult, setCoderPlaygroundResult] = useState<{
    ok: boolean;
    latencyMs: number;
    modelUsed?: string;
    output: string;
    redactedCount?: number;
  } | null>(null);
  const [recordingHotkey, setRecordingHotkey] = useState(false);
  const [showGroqKey, setShowGroqKey] = useState(false);
  const [showCoderKey, setShowCoderKey] = useState(false);
  const [auditSearch, setAuditSearch] = useState("");
  const [sqliteLogs, setSqliteLogs] = useState<ToolCallAuditEntry[]>([]);
  const [auditBusy, setAuditBusy] = useState(false);

  const hw = runtimeStatus?.hardware;

  useEffect(() => {
    if (!recordingHotkey) return;
    let peakCombo = "";
    const buildCombo = (e: KeyboardEvent) => {
      const parts: string[] = [];
      if (e.ctrlKey || e.key === "Control") parts.push("Ctrl");
      if (e.altKey || e.key === "Alt") parts.push("Alt");
      if (e.shiftKey || e.key === "Shift") parts.push("Shift");
      if (e.metaKey || e.key === "Meta" || e.key === "OS") parts.push("Win");
      const rawKey = e.key;
      const isModifierOnly =
        rawKey === "Control" ||
        rawKey === "Alt" ||
        rawKey === "Shift" ||
        rawKey === "Meta" ||
        rawKey === "OS";
      if (!isModifierOnly && rawKey) {
        parts.push(rawKey === " " ? "Space" : rawKey.length === 1 ? rawKey.toUpperCase() : rawKey);
      }
      return parts.join("+");
    };
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingHotkey(false);
        return;
      }
      const combo = buildCombo(e);
      if (combo.length > peakCombo.length) {
        peakCombo = combo;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (peakCombo) {
        onUpdateConfig({ pttHotkey: peakCombo });
      }
      setRecordingHotkey(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [onUpdateConfig, recordingHotkey]);

  const loadSqliteAuditLogs = async (search = auditSearch) => {
    setAuditBusy(true);
    try {
      const rows = await queryAuditLogs(150, search.trim() || undefined);
      setSqliteLogs(rows);
    } catch {
      setSqliteLogs([]);
    } finally {
      setAuditBusy(false);
    }
  };

  useEffect(() => {
    if (tab === "safety") {
      void loadSqliteAuditLogs();
    }
  }, [tab]);

  const applyPreset = (presetKey: ModelPresetKey) => {
    const p = MODEL_PRESETS[presetKey];
    onUpdateConfig({
      modelPreset: presetKey,
      activeModel: p.activeModel,
      gamingCpuModel: p.gamingCpuModel,
      earsModel: p.earsModel,
      voiceModel: p.voiceModel,
      widgetCoderModel: p.widgetCoderModel,
    });
  };

  const handleAutoDetectHardware = async (applyAfter = true) => {
    setDetectBusy(true);
    try {
      const profile = await detectHardwareProfile();
      setDetectedHw(profile);
      if (applyAfter && profile.recommendedPreset in MODEL_PRESETS) {
        applyPreset(profile.recommendedPreset as ModelPresetKey);
      }
    } finally {
      setDetectBusy(false);
    }
  };

  const handleTestProvider = async (provider: "ollama" | "groq" | "coder") => {
    setTestingProvider(provider);
    try {
      if (provider === "ollama") {
        const res = await testLlmConnection(
          "ollama",
          config.ollamaBaseUrl,
          config.activeModel
        );
        setOllamaTest(res);
      } else if (provider === "groq") {
        const coderModel = (config.widgetCoderModel || "openai/gpt-oss-120b").replace(
          /^groq\//i,
          ""
        );
        const res = await testLlmConnection(
          "groq",
          config.groqBaseUrl || "https://api.groq.com/openai/v1",
          coderModel,
          config.groqApiKey || ""
        );
        setGroqTest(res);
      } else {
        const activeProv = (config.coderProvider || "groq") as CoderProviderId;
        const baseUrl =
          activeProv === "groq"
            ? config.groqBaseUrl || "https://api.groq.com/openai/v1"
            : config.coderBaseUrl || "https://generativelanguage.googleapis.com/v1beta/openai";
        const key = activeProv === "groq" ? config.groqApiKey || "" : config.coderApiKey || "";
        const res = await testLlmConnection(
          "coder",
          baseUrl,
          (config.widgetCoderModel || "").replace(/^groq\//i, ""),
          key
        );
        setCoderTest(res);
      }
    } finally {
      setTestingProvider(null);
    }
  };

  const handleRunCoderPlayground = async () => {
    if (!coderPlaygroundPrompt.trim()) return;
    setCoderPlaygroundBusy(true);
    const t0 = performance.now();
    try {
      const res = await runCoderPlayground(config, coderPlaygroundPrompt.trim());
      setCoderPlaygroundResult({
        ok: true,
        latencyMs: Math.round(performance.now() - t0),
        modelUsed: res.modelUsed,
        output: res.htmlCode || res.rawContent,
        redactedCount: res.redactedSecretsCount,
      });
    } catch (err) {
      setCoderPlaygroundResult({
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        output: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCoderPlaygroundBusy(false);
    }
  };

  const handleRunPlayground = async () => {
    if (!playgroundPrompt.trim()) return;
    setPlaygroundBusy(true);
    const t0 = performance.now();
    try {
      const normalizedCfg = {
        ...config,
        widgetCoderModel: (config.widgetCoderModel || "llama-3.1-8b-instant").replace(/^groq\//i, ""),
      };
      const res = await runGroqPlayground(normalizedCfg, playgroundPrompt.trim());
      setPlaygroundResult({
        ok: true,
        latencyMs: Math.round(performance.now() - t0),
        modelUsed: res.modelUsed,
        output: res.rawContent || res.htmlCode,
        redactedCount: res.redactedSecretsCount,
      });
    } catch (err) {
      setPlaygroundResult({
        ok: false,
        latencyMs: Math.round(performance.now() - t0),
        output: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPlaygroundBusy(false);
    }
  };

  const handleAddAllowDir = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAllowDir.trim();
    if (!trimmed) return;
    const existing = config.allowlistedDirectories ?? [];
    if (!existing.includes(trimmed)) {
      onUpdateConfig({ allowlistedDirectories: [...existing, trimmed] });
    }
    setNewAllowDir("");
  };

  const handleAddVocab = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newVocabWord.trim();
    if (!trimmed) return;
    const existing = config.personalVocabulary ?? [];
    if (!existing.includes(trimmed)) {
      onUpdateConfig({ personalVocabulary: [...existing, trimmed] });
    }
    setNewVocabWord("");
  };

  const handleAddAllowApp = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newAllowApp.trim();
    if (!trimmed) return;
    if (!config.allowlistedApps.includes(trimmed)) {
      onUpdateConfig({
        allowlistedApps: [...config.allowlistedApps, trimmed],
      });
    }
    setNewAllowApp("");
  };

  const handleExport = async () => {
    const res = await onExportTraining();
    setExportStatus(`Exported ${res.recordCount} turn(s) to ${res.path}`);
  };

  return (
    <motion.div
      data-milk-modal="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 80,
        background: "rgba(8, 11, 22, 0.56)",
        backdropFilter: "blur(10px)",
        WebkitBackdropFilter: "blur(10px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 8 }}
        transition={SPRING_SPEC}
        onClick={(e) => e.stopPropagation()}
        className="glossy-panel-dark"
        style={{
          width: "min(860px, 92vw)",
          height: "min(590px, 84vh)",
          borderRadius: 26,
          padding: 20,
          display: "flex",
          flexDirection: "column",
          gap: 14,
          overflow: "hidden",
        }}
      >
        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <Sparkles size={17} color="#a5b4fc" />
            <div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 15, fontWeight: 720 }}>
                  MilkyWatch AI Cockpit
                </span>
                <span
                  style={{
                    fontSize: 9.5,
                    fontWeight: 700,
                    fontFamily: "var(--font-mono)",
                    padding: "2px 7px",
                    borderRadius: 999,
                    background: "rgba(94, 124, 255, 0.34)",
                    border: "1px solid rgba(165, 180, 252, 0.45)",
                  }}
                >
                  v{appVersion}
                </span>
              </div>
              <div
                style={{
                  fontSize: 11,
                  color: "rgba(255,255,255,0.62)",
                  fontFamily: "var(--font-mono)",
                }}
              >
                {hw?.gpuName ?? "NVIDIA GPU"} ·{" "}
                {hw ? `${hw.vramUsedMb}/${hw.vramTotalMb} MB VRAM` : "--"} ·{" "}
                {runtimeStatus?.ollamaRunning ? "Ollama Online" : "Ollama Offline"}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              onClick={() => void onRefreshStatus()}
              style={pillBtn(false)}
            >
              <RefreshCw size={12} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close cockpit"
              style={pillBtn(false)}
            >
              <X size={13} />
            </button>
          </div>
        </div>

        {/* Navigation Pills */}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {(
            [
              { id: "chat", label: "Trace & Prompt", icon: <Layers size={12} /> },
              {
                id: "guide",
                label: "Desktop Tools & Guide",
                icon: <BookOpen size={12} />,
              },
              {
                id: "resources",
                label: "Resources & Groq",
                icon: <Cpu size={12} />,
              },
              {
                id: "safety",
                label: "Safety Gate & Allowlist",
                icon: <ShieldCheck size={12} />,
              },
              {
                id: "phases",
                label: "8-Phase Plan & Export",
                icon: <FileDown size={12} />,
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              style={pillBtn(tab === item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div
          className="milk-scroll"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: 12,
            paddingRight: 4,
          }}
        >
          {tab === "chat" && (
            <>
              <div style={cardBoxStyle}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  Personalization System Prompt
                </div>
                <textarea
                  value={config.customSystemPrompt}
                  onChange={(e) =>
                    onUpdateConfig({ customSystemPrompt: e.target.value })
                  }
                  rows={3}
                  style={{
                    width: "100%",
                    borderRadius: 12,
                    border: "1px solid rgba(255,255,255,0.2)",
                    background: "rgba(0,0,0,0.3)",
                    color: "#ffffff",
                    padding: 10,
                    fontSize: 12,
                    resize: "vertical",
                    outline: "none",
                  }}
                />
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    marginTop: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ thinkEnabled: !config.thinkEnabled })
                    }
                    style={pillBtn(config.thinkEnabled)}
                  >
                    <span>
                      Qwen Think Mode: {config.thinkEnabled ? "ON" : "FAST OFF"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onClearHistory()}
                    style={pillBtn(false)}
                  >
                    <Trash2 size={12} />
                    <span>Clear History</span>
                  </button>
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                  Recent Turns &amp; Tool Trace ({messages.length} msgs ·{" "}
                  {toolLogs.length} tool calls)
                </div>
                {messages.length === 0 ? (
                  <div style={{ fontSize: 12, opacity: 0.65 }}>
                    No messages yet. Use the AI Watch card below Web Shortcuts to
                    chat or invoke desktop commands.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {messages.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          padding: "8px 10px",
                          borderRadius: 12,
                          background:
                            m.role === "user"
                              ? "rgba(94,124,255,0.2)"
                              : "rgba(255,255,255,0.06)",
                          border: "1px solid rgba(255,255,255,0.12)",
                          fontSize: 12,
                        }}
                      >
                        <div
                          style={{
                            fontSize: 10,
                            fontFamily: "var(--font-mono)",
                            opacity: 0.65,
                            marginBottom: 3,
                          }}
                        >
                          {m.role.toUpperCase()} · {m.modelUsed}
                        </div>
                        <div>{m.content}</div>
                        {m.toolCalls.map((tc) => (
                          <div
                            key={tc.id}
                            style={{
                              marginTop: 5,
                              fontSize: 11,
                              fontFamily: "var(--font-mono)",
                              color: "#bfdbfe",
                            }}
                          >
                            [{tc.status}] {tc.name}({JSON.stringify(tc.arguments)}
                            ) -&gt; {tc.summary}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {tab === "resources" && (
            <>
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Resource Mode &amp; VRAM Budget (4 GB Ceiling)
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                      Active loads GPU 2B (~2.5 GB VRAM) · Gaming unloads GPU to
                      0 GB and uses 0.8B on CPU · Idle unloads everything.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(["idle", "active", "gaming"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => void onSetMode(m)}
                        style={pillBtn(config.mode === m)}
                      >
                        {m.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Phase 3: Hardware Auto-Detect + Combined Presets + 4-Slot Architecture */}
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Hardware Auto-Detect, Presets &amp; 4-Slot Models
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      {detectedHw
                        ? `${detectedHw.cpuBrand} (${detectedHw.physicalCores}C/${detectedHw.logicalCores}T) · ${(detectedHw.ramTotalMb / 1024).toFixed(1)} GB RAM · ${detectedHw.gpuName} (${detectedHw.vramTotalMb} MB via ${detectedHw.detectionBackend}) -> ${detectedHw.recommendedSummary}`
                        : "Detects CPU cores, system RAM, and GPU VRAM via NVML/DXGI to pick a safe preset."}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      disabled={detectBusy}
                      onClick={() => void handleAutoDetectHardware(true)}
                      style={pillBtn(Boolean(detectedHw))}
                    >
                      <Cpu size={11} />
                      <span>{detectBusy ? "Detecting..." : "1-Click Auto-Detect"}</span>
                    </button>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
                  {(Object.keys(MODEL_PRESETS) as ModelPresetKey[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => applyPreset(key)}
                      style={pillBtn((config.modelPreset || "balanced-4gb") === key)}
                    >
                      {MODEL_PRESETS[key].label}
                    </button>
                  ))}
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Slot 1 · Ears (CPU STT)</span>
                    <select
                      value={config.earsModel || "base.en-int8"}
                      onChange={(e) => onUpdateConfig({ earsModel: e.target.value })}
                      style={inputStyle}
                    >
                      {EARS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt} style={{ background: "#141826" }}>
                          faster-whisper {opt}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={fieldLabel}>
                    <span>Slot 2 · Brain (Tool LLM)</span>
                    <input
                      type="text"
                      value={config.activeModel}
                      onChange={(e) => onUpdateConfig({ activeModel: e.target.value })}
                      style={inputStyle}
                    />
                  </label>

                  <label style={fieldLabel}>
                    <span>Slot 3 · Voice (CPU TTS)</span>
                    <select
                      value={config.voiceModel || "windows-sapi"}
                      onChange={(e) => onUpdateConfig({ voiceModel: e.target.value })}
                      style={inputStyle}
                    >
                      {VOICE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt} style={{ background: "#141826" }}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={fieldLabel}>
                    <span>Slot 4 · Widget Coder Model</span>
                    <input
                      type="text"
                      list="groq-coder-models"
                      value={(config.widgetCoderModel || "openai/gpt-oss-120b").replace(/^groq\//i, "")}
                      onChange={(e) => onUpdateConfig({ widgetCoderModel: e.target.value })}
                      placeholder="gemini-2.5-flash / openai/gpt-oss-120b"
                      style={inputStyle}
                    />
                    <datalist id="groq-coder-models">
                      {Array.from(
                        new Set([
                          ...(coderTest?.models ?? []),
                          ...(groqTest?.models ?? []).filter((m) => !isNonCodingUtilityModel(m)),
                          ...WIDGET_CODER_OPTIONS,
                        ])
                      ).map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  </label>
                </div>

                {/* Larkyn-Style Sampling & Live Connection Test */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr 1fr auto",
                    gap: 8,
                    alignItems: "end",
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Temperature ({(config.temperature ?? 0.2).toFixed(2)})</span>
                    <input
                      type="range"
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={config.temperature ?? 0.2}
                      onChange={(e) =>
                        onUpdateConfig({ temperature: Number(e.target.value) })
                      }
                    />
                  </label>
                  <label style={fieldLabel}>
                    <span>Top-P ({(config.topP ?? 0.9).toFixed(2)})</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={config.topP ?? 0.9}
                      onChange={(e) => onUpdateConfig({ topP: Number(e.target.value) })}
                    />
                  </label>
                  <label style={fieldLabel}>
                    <span>Max Tokens (4096+ min for DOG HTML)</span>
                    <input
                      type="number"
                      min={128}
                      max={16384}
                      step={256}
                      value={config.maxTokens ?? 4096}
                      onChange={(e) =>
                        onUpdateConfig({ maxTokens: Math.max(256, Number(e.target.value) || 4096) })
                      }
                      style={inputStyle}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={testingProvider === "ollama"}
                    onClick={() => void handleTestProvider("ollama")}
                    style={pillBtn(Boolean(ollamaTest?.ok))}
                  >
                    <RefreshCw size={11} />
                    <span>{testingProvider === "ollama" ? "Testing..." : "Test Ollama"}</span>
                  </button>
                </div>
                {ollamaTest && (
                  <div
                    style={{
                      marginTop: 7,
                      fontSize: 11,
                      color: ollamaTest.ok ? "#86efac" : "#fca5a5",
                    }}
                  >
                    {ollamaTest.message}
                    {ollamaTest.models.length > 0
                      ? ` (${ollamaTest.models.slice(0, 5).join(", ")})`
                      : ""}
                  </div>
                )}
              </div>

              {/* Dedicated Free-Tier Coding Provider (Gemini / OpenRouter / Cerebras / Mistral) — Keeps Groq Intact Separately */}
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Dedicated DOG Coding Provider (Gemini · OpenRouter · Cerebras · Mistral · Groq · Ollama)
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      Choose a dedicated free coding API for DOG HTML generation while keeping Groq below completely separate for audio/future workflows.
                    </div>
                  </div>
                  {(config.coderProvider || "groq") !== "local-ollama" && (
                    <button
                      type="button"
                      disabled={testingProvider === "coder"}
                      onClick={() => void handleTestProvider("coder")}
                      style={pillBtn(Boolean(coderTest?.ok))}
                    >
                      <span>{testingProvider === "coder" ? "Testing..." : "Test Coder API"}</span>
                    </button>
                  )}
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  {(Object.keys(CODER_PROVIDER_PRESETS) as Exclude<CoderProviderId, "custom">[]).map((pid) => {
                    const p = CODER_PROVIDER_PRESETS[pid];
                    const active = (config.coderProvider || "groq") === pid;
                    return (
                      <button
                        key={pid}
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            coderProvider: pid,
                            coderBaseUrl: pid === "groq" ? config.coderBaseUrl : p.baseUrl,
                            widgetCoderModel: p.defaultModel,
                          })
                        }
                        style={pillBtn(active)}
                      >
                        {p.short}
                      </button>
                    );
                  })}
                </div>

                {((config.coderProvider || "groq") in CODER_PROVIDER_PRESETS) && (
                  <div style={{ fontSize: 11, opacity: 0.76, marginBottom: 8 }}>
                    {CODER_PROVIDER_PRESETS[(config.coderProvider || "groq") as Exclude<CoderProviderId, "custom">].hint}
                  </div>
                )}

                {(config.coderProvider || "groq") !== "groq" &&
                  (config.coderProvider || "groq") !== "local-ollama" && (
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: 8,
                        marginBottom: 8,
                      }}
                    >
                      <label style={fieldLabel}>
                        <span>Coder API Key (Saved Locally)</span>
                        <div style={{ display: "flex", gap: 6 }}>
                          <input
                            type={showCoderKey ? "text" : "password"}
                            value={config.coderApiKey || ""}
                            onChange={(e) => onUpdateConfig({ coderApiKey: e.target.value })}
                            placeholder="AIza... / sk-or-... / csk-..."
                            style={{ ...inputStyle, flex: 1 }}
                          />
                          <button
                            type="button"
                            onClick={() => setShowCoderKey((v) => !v)}
                            style={pillBtn(false)}
                          >
                            {showCoderKey ? "Hide" : "Show"}
                          </button>
                        </div>
                      </label>

                      <label style={fieldLabel}>
                        <span>Coder OpenAI-Compatible Base URL</span>
                        <input
                          type="text"
                          value={config.coderBaseUrl || ""}
                          onChange={(e) => onUpdateConfig({ coderBaseUrl: e.target.value })}
                          placeholder="https://generativelanguage.googleapis.com/v1beta/openai"
                          style={inputStyle}
                        />
                      </label>
                    </div>
                  )}

                {coderTest && (
                  <div style={{ marginBottom: 8 }}>
                    <div
                      style={{
                        fontSize: 11,
                        color: coderTest.ok ? "#86efac" : "#fca5a5",
                        marginBottom: coderTest.models.length > 0 ? 6 : 0,
                      }}
                    >
                      {coderTest.message}
                    </div>
                    {coderTest.models.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                        {coderTest.models
                          .filter((m) => !isNonCodingUtilityModel(m))
                          .slice(0, 12)
                          .map((m) => (
                            <button
                              key={m}
                              type="button"
                              onClick={() => onUpdateConfig({ widgetCoderModel: m })}
                              style={pillBtn(config.widgetCoderModel === m)}
                            >
                              {m}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                <div
                  style={{
                    borderRadius: 12,
                    padding: 10,
                    background: "rgba(0,0,0,0.24)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                      Coding Provider Playground Test ({(config.coderProvider || "groq").toUpperCase()} · {config.widgetCoderModel || "local-ollama"})
                    </span>
                    <button
                      type="button"
                      disabled={coderPlaygroundBusy}
                      onClick={() => void handleRunCoderPlayground()}
                      style={pillBtn(true)}
                    >
                      <Play size={10} />
                      <span>{coderPlaygroundBusy ? "Running..." : "Test Coder"}</span>
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={coderPlaygroundPrompt}
                    onChange={(e) => setCoderPlaygroundPrompt(e.target.value)}
                    style={{ ...inputStyle, resize: "vertical" }}
                  />
                  {coderPlaygroundResult && (
                    <div
                      className="milk-scroll"
                      style={{
                        maxHeight: 110,
                        overflowY: "auto",
                        borderRadius: 8,
                        padding: 8,
                        background: coderPlaygroundResult.ok
                          ? "rgba(34, 197, 94, 0.12)"
                          : "rgba(239, 68, 68, 0.16)",
                        border: coderPlaygroundResult.ok
                          ? "1px solid rgba(74, 222, 128, 0.35)"
                          : "1px solid rgba(248, 113, 113, 0.45)",
                        fontSize: 11,
                        fontFamily: "var(--font-mono)",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {coderPlaygroundResult.ok
                        ? `[OK · ${coderPlaygroundResult.modelUsed} · ${coderPlaygroundResult.latencyMs}ms · scrubbed ${coderPlaygroundResult.redactedCount ?? 0}]\n${coderPlaygroundResult.output}`
                        : `[Error · ${coderPlaygroundResult.latencyMs}ms]\n${coderPlaygroundResult.output}`}
                    </div>
                  )}
                </div>

                {/* Hardcoded Coding Guidelines + Local Keyword RAG Templates */}
                <div
                  style={{
                    marginTop: 8,
                    borderRadius: 12,
                    padding: 10,
                    background: "rgba(0,0,0,0.2)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <div>
                      <div style={{ fontSize: 11.5, fontWeight: 700 }}>
                        Hardcoded DOG Engineering Rules &amp; Nothing-OS / SVG RAG Templates
                      </div>
                      <div style={{ fontSize: 10.5, opacity: 0.72 }}>
                        Every DOG prompt automatically injects slot dimensions (1x vs 2x), non-overlapping Grid/Flex guidelines, your custom rules below, and the matching Hydration SVG / Timer / Nothing-OS starter template + <code>window.MilkyWidget</code> persistence.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          customWidgetGuidelines:
                            DEFAULT_ASSISTANT_CONFIG.customWidgetGuidelines,
                        })
                      }
                      style={pillBtn(false)}
                    >
                      Reset Default
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={
                      config.customWidgetGuidelines ??
                      DEFAULT_ASSISTANT_CONFIG.customWidgetGuidelines ??
                      ""
                    }
                    onChange={(e) =>
                      onUpdateConfig({ customWidgetGuidelines: e.target.value })
                    }
                    style={{
                      ...inputStyle,
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      resize: "vertical",
                    }}
                  />
                </div>
              </div>

              {/* Groq Hybrid Router & Read-Only Gmail Client Config */}
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Groq Cloud (Kept Dedicated · Secret Scanner) &amp; Quarantined Gmail OAuth
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      Personal data (Gmail, Calendar, Notes, Files) stays local on Ollama. Coding-capable Groq models: <code>openai/gpt-oss-120b</code>, <code>openai/gpt-oss-20b</code>, <code>qwen/qwen3.8-27b</code>. (Audio/Guard models like whisper/orpheus/prompt-guard/safeguard are skipped for UI coding.)
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={testingProvider === "groq"}
                    onClick={() => void handleTestProvider("groq")}
                    style={pillBtn(Boolean(groqTest?.ok))}
                  >
                    <span>{testingProvider === "groq" ? "Testing..." : "Test Groq"}</span>
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Groq API Key (gsk_...)</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <input
                        type={showGroqKey ? "text" : "password"}
                        value={config.groqApiKey || ""}
                        onChange={(e) => onUpdateConfig({ groqApiKey: e.target.value })}
                        placeholder="gsk_..."
                        style={{ ...inputStyle, flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowGroqKey((v) => !v)}
                        style={pillBtn(false)}
                      >
                        {showGroqKey ? "Hide" : "Show"}
                      </button>
                    </div>
                  </label>

                  <label style={fieldLabel}>
                    <span>Groq Coding Model ID (pick coding model or type exact ID)</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      <select
                        value={
                          Array.from(
                            new Set([
                              ...(groqTest?.models ?? []).filter((m) => !isNonCodingUtilityModel(m)),
                              "openai/gpt-oss-120b",
                              "openai/gpt-oss-20b",
                              "qwen/qwen3.8-27b",
                              "qwen/qwen3-32b",
                              "llama-3.3-70b-versatile",
                              "llama-3.1-8b-instant",
                            ])
                          ).includes((config.widgetCoderModel || "").replace(/^groq\//i, ""))
                            ? (config.widgetCoderModel || "").replace(/^groq\//i, "")
                            : ""
                        }
                        onChange={(e) => {
                          if (e.target.value) {
                            onUpdateConfig({ widgetCoderModel: e.target.value, coderProvider: "groq" });
                          }
                        }}
                        style={{ ...inputStyle, width: 170 }}
                      >
                        <option value="" style={{ background: "#141826" }}>
                          -- Coding Model --
                        </option>
                        {Array.from(
                          new Set([
                            ...(groqTest?.models ?? []).filter((m) => !isNonCodingUtilityModel(m)),
                            "openai/gpt-oss-120b",
                            "openai/gpt-oss-20b",
                            "qwen/qwen3.8-27b",
                            "qwen/qwen3-32b",
                            "llama-3.3-70b-versatile",
                            "llama-3.1-8b-instant",
                          ])
                        ).map((opt) => (
                          <option key={opt} value={opt} style={{ background: "#141826" }}>
                            {opt}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={(config.widgetCoderModel || "openai/gpt-oss-120b").replace(/^groq\//i, "")}
                        onChange={(e) => onUpdateConfig({ widgetCoderModel: e.target.value })}
                        placeholder="openai/gpt-oss-120b"
                        style={{ ...inputStyle, flex: 1 }}
                      />
                    </div>
                  </label>

                  <label style={fieldLabel}>
                    <span>Groq Base URL</span>
                    <input
                      type="text"
                      value={config.groqBaseUrl || "https://api.groq.com/openai/v1"}
                      onChange={(e) => onUpdateConfig({ groqBaseUrl: e.target.value })}
                      style={inputStyle}
                    />
                  </label>

                  <label style={fieldLabel}>
                    <span>Gmail OAuth Client ID (Desktop Loopback · gmail.readonly)</span>
                    <input
                      type="text"
                      value={config.gmailClientId || ""}
                      onChange={(e) => onUpdateConfig({ gmailClientId: e.target.value })}
                      placeholder="123456-abc.apps.googleusercontent.com"
                      style={inputStyle}
                    />
                  </label>
                </div>

                {groqTest && (
                  <div style={{ marginBottom: 8 }}>
                    <div
                      style={{
                        fontSize: 11,
                        color: groqTest.ok ? "#86efac" : "#fca5a5",
                        marginBottom: groqTest.models.length > 0 ? 6 : 0,
                      }}
                    >
                      {groqTest.message}
                    </div>
                    {groqTest.models.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                        {groqTest.models.slice(0, 16).map((m) => {
                          const nonCoding = isNonCodingUtilityModel(m);
                          return (
                            <button
                              key={m}
                              type="button"
                              disabled={nonCoding}
                              title={
                                nonCoding
                                  ? "Audio / Guard model (cannot generate HTML code)"
                                  : "Use this model for Groq & Coding"
                              }
                              onClick={() =>
                                onUpdateConfig({ widgetCoderModel: m, coderProvider: "groq" })
                              }
                              style={{
                                ...pillBtn(
                                  (config.widgetCoderModel || "").replace(/^groq\//i, "") === m
                                ),
                                opacity: nonCoding ? 0.42 : 1,
                                cursor: nonCoding ? "not-allowed" : "pointer",
                              }}
                            >
                              {m}
                              {nonCoding ? " [Audio/Guard]" : ""}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Inline Groq Playground Test */}
                <div
                  style={{
                    borderRadius: 12,
                    padding: 10,
                    background: "rgba(0,0,0,0.24)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <span style={{ fontSize: 11.5, fontWeight: 700 }}>
                      Groq Cloud Playground Test
                    </span>
                    <button
                      type="button"
                      disabled={playgroundBusy}
                      onClick={() => void handleRunPlayground()}
                      style={pillBtn(true)}
                    >
                      <Play size={10} />
                      <span>{playgroundBusy ? "Running..." : "Run Playground"}</span>
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={playgroundPrompt}
                    onChange={(e) => setPlaygroundPrompt(e.target.value)}
                    placeholder="Test prompt sent through Secret Scanner to the selected Groq model..."
                    style={{ ...inputStyle, resize: "vertical" }}
                  />
                  {playgroundResult && (
                    <div
                      className="milk-scroll"
                      style={{
                        maxHeight: 120,
                        overflowY: "auto",
                        borderRadius: 8,
                        padding: 8,
                        background: playgroundResult.ok
                          ? "rgba(34, 197, 94, 0.12)"
                          : "rgba(239, 68, 68, 0.16)",
                        border: playgroundResult.ok
                          ? "1px solid rgba(74, 222, 128, 0.35)"
                          : "1px solid rgba(248, 113, 113, 0.45)",
                        fontSize: 11,
                        fontFamily: "var(--font-mono)",
                        whiteSpace: "pre-wrap",
                      }}
                    >
                      {playgroundResult.ok
                        ? `[OK · ${playgroundResult.modelUsed} · ${playgroundResult.latencyMs}ms · scrubbed ${playgroundResult.redactedCount ?? 0}]\n${playgroundResult.output}`
                        : `[Error · ${playgroundResult.latencyMs}ms]\n${playgroundResult.output}`}
                    </div>
                  )}
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 8,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    Local Ollama Models &amp; Pulling
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      onClick={() => void onStartOllama()}
                      style={pillBtn(false)}
                    >
                      <Power size={12} />
                      <span>Start Ollama</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onUnloadVram()}
                      style={pillBtn(false)}
                    >
                      <span>Unload VRAM</span>
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 10,
                    marginBottom: 10,
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Active GPU Model</span>
                    <input
                      type="text"
                      value={config.activeModel}
                      onChange={(e) =>
                        onUpdateConfig({ activeModel: e.target.value })
                      }
                      style={inputStyle}
                    />
                  </label>
                  <label style={fieldLabel}>
                    <span>Gaming CPU Model</span>
                    <input
                      type="text"
                      value={config.gamingCpuModel}
                      onChange={(e) =>
                        onUpdateConfig({ gamingCpuModel: e.target.value })
                      }
                      style={inputStyle}
                    />
                  </label>
                </div>

                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    onClick={() => void onPullModel("qwen3.5:2b")}
                    style={pillBtn(false)}
                  >
                    <Download size={12} />
                    <span>Pull qwen3.5:2b (~2.0 GB)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onPullModel("qwen3.5:0.8b")}
                    style={pillBtn(false)}
                  >
                    <Download size={12} />
                    <span>Pull qwen3.5:0.8b (~0.7 GB)</span>
                  </button>
                </div>

                {pullProgressLabel && (
                  <div
                    style={{
                      marginTop: 8,
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      color: "#93c5fd",
                    }}
                  >
                    {pullProgressLabel}
                  </div>
                )}

                {runtimeStatus && runtimeStatus.installedModels.length > 0 && (
                  <div
                    style={{
                      marginTop: 10,
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 6,
                    }}
                  >
                    {runtimeStatus.installedModels.map((m) => (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() =>
                          onUpdateConfig({ activeModel: m.name })
                        }
                        style={pillBtn(config.activeModel === m.name)}
                      >
                        <span>
                          {m.name} ({m.sizeMb} MB{m.isLoaded ? " · LOADED" : ""})
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Wake Word (openWakeWord · Phase 7)
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      &ldquo;Wake up Milky&rdquo; gives cleaner acoustic uniqueness
                      &amp; fewer accidental TV/YouTube false wakes than &ldquo;Wake up Daddy&rdquo;.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({ wakeEnabled: !config.wakeEnabled })
                    }
                    style={pillBtn(config.wakeEnabled)}
                  >
                    {config.wakeEnabled ? "Wake ON" : "Wake OFF"}
                  </button>
                </div>

                <div
                  style={{
                    display: "flex",
                    gap: 8,
                    flexWrap: "wrap",
                    alignItems: "center",
                  }}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({
                        wakeWord: "Wake up Milky",
                        wakeEnabled: true,
                      })
                    }
                    style={pillBtn(/milky/i.test(config.wakeWord))}
                  >
                    Wake up Milky (Recommended)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({
                        wakeWord: "Wake up Daddy",
                        wakeEnabled: true,
                      })
                    }
                    style={pillBtn(/daddy/i.test(config.wakeWord))}
                  >
                    Wake up Daddy
                  </button>
                  <input
                    type="text"
                    value={config.wakeWord}
                    onChange={(e) =>
                      onUpdateConfig({ wakeWord: e.target.value })
                    }
                    aria-label="Custom wake phrase"
                    style={{ ...inputStyle, flex: 1, minWidth: 160 }}
                  />
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Microphone Routing &amp; Voice Level (Bluetooth / Earphones / Drivers)
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      Auto-follow prefers connected Bluetooth headsets &amp; wired earphones via Windows WASAPI, or pin a specific audio device below.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onRefreshAudioDevices()}
                    style={pillBtn(false)}
                  >
                    <RefreshCw size={11} />
                    <span>Refresh Mics</span>
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1.4fr 1fr",
                    gap: 10,
                    alignItems: "end",
                  }}
                >
                  <label style={fieldLabel}>
                    <span>Active Capture Device ({audioDevices.length} found)</span>
                    <select
                      aria-label="Cockpit audio device selector"
                      value={config.audioInputDeviceId || "auto"}
                      onChange={(e) =>
                        onUpdateConfig({ audioInputDeviceId: e.target.value })
                      }
                      style={{ ...inputStyle, cursor: "pointer" }}
                    >
                      <option value="auto" style={{ background: "#121728" }}>
                        Auto (Bluetooth / Wired Headset Priority)
                      </option>
                      {audioDevices.map((dev) => (
                        <option
                          key={dev.id}
                          value={dev.id}
                          style={{ background: "#121728" }}
                        >
                          [{dev.kind.toUpperCase()}] {dev.name}
                          {dev.isRecommended ? " (Recommended)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label style={fieldLabel}>
                    <span>
                      Mic Boost Gain: {(config.micGain ?? 1.5).toFixed(1)}x
                    </span>
                    <input
                      type="range"
                      min={0.8}
                      max={4.0}
                      step={0.1}
                      value={config.micGain ?? 1.5}
                      onChange={(e) =>
                        onUpdateConfig({ micGain: Number(e.target.value) })
                      }
                      className="milk-slider"
                      style={{ width: "100%" }}
                    />
                  </label>
                </div>

                <div
                  style={{
                    marginTop: 8,
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    fontSize: 11,
                    fontFamily: "var(--font-mono)",
                  }}
                >
                  <span style={{ opacity: 0.78 }}>
                    Live Input ({voiceTelemetry.state}): {voiceTelemetry.deviceName}
                  </span>
                  <div
                    style={{
                      flex: 1,
                      height: 6,
                      borderRadius: 999,
                      background: "rgba(255,255,255,0.14)",
                      overflow: "hidden",
                    }}
                  >
                    <div
                      style={{
                        height: "100%",
                        width: `${Math.min(100, Math.round(voiceTelemetry.rms * 100))}%`,
                        background:
                          voiceTelemetry.state === "speech" ||
                          voiceTelemetry.state === "armed"
                            ? "#38bdf8"
                            : "#4ade80",
                        transition: "width 0.08s linear",
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* Larkyn-Style Push-to-Talk Hotkey Recorder & Personal Vocabulary */}
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                    marginBottom: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                      <Mic size={13} />
                      <span>Push-to-Talk Hotkey &amp; Personal Vocabulary</span>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      Supports modifier-only combos (e.g. Ctrl+Win). Fullscreen gaming anti-overlay keeps floating pills off unless explicitly enabled.
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    {(["hold", "toggle"] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onUpdateConfig({ pttBehavior: mode })}
                        style={pillBtn((config.pttBehavior || "hold") === mode)}
                      >
                        {mode === "hold" ? "Hold to Talk" : "Toggle Press"}
                      </button>
                    ))}
                  </div>
                </div>

                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
                  <button
                    type="button"
                    onClick={() => setRecordingHotkey((v) => !v)}
                    style={pillBtn(recordingHotkey)}
                  >
                    <Keyboard size={11} />
                    <span>
                      {recordingHotkey
                        ? "Press keys (or Esc to cancel)..."
                        : `Hotkey: ${config.pttHotkey || "Ctrl+Win"} (Click to Record)`}
                    </span>
                  </button>
                  {["Ctrl+Win", "Ctrl+Shift+Space", "Alt+Space", "F9"].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onUpdateConfig({ pttHotkey: preset })}
                      style={pillBtn((config.pttHotkey || "Ctrl+Win") === preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: 7,
                    fontSize: 11.5,
                    cursor: "pointer",
                    marginBottom: 10,
                    color: "rgba(255,255,255,0.88)",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(config.allowFullscreenPttPill)}
                    onChange={(e) =>
                      onUpdateConfig({ allowFullscreenPttPill: e.target.checked })
                    }
                  />
                  <span>Allow Push-to-Talk Pill Overlay in Fullscreen Apps/Games (default OFF)</span>
                </label>

                <form onSubmit={handleAddVocab} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                  <input
                    type="text"
                    value={newVocabWord}
                    onChange={(e) => setNewVocabWord(e.target.value)}
                    placeholder="Personal vocabulary term (e.g. MilkyShell, Milky, Ollama, Groq)"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button type="submit" style={pillBtn(true)}>
                    <Plus size={12} />
                    <span>Add Term</span>
                  </button>
                </form>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(config.personalVocabulary ?? []).map((term) => (
                    <span
                      key={term}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 9px",
                        borderRadius: 999,
                        background: "rgba(56,189,248,0.16)",
                        border: "1px solid rgba(56,189,248,0.34)",
                        fontSize: 11,
                      }}
                    >
                      <span>{term}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            personalVocabulary: (config.personalVocabulary ?? []).filter(
                              (w) => w !== term
                            ),
                          })
                        }
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "rgba(255,255,255,0.72)",
                          cursor: "pointer",
                          padding: 0,
                          display: "flex",
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      MilkyShell Version &amp; Auto-Update (v{appVersion})
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.72 }}>
                      {updateStatusMsg ||
                        (updateInfo?.updateAvailable
                          ? `New release v${updateInfo.latestVersion} available on GitHub`
                          : `Installed build v${appVersion} — checks GitHub Releases automatically`)}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateConfig({
                          autoCheckUpdates: !config.autoCheckUpdates,
                        })
                      }
                      style={pillBtn(config.autoCheckUpdates)}
                    >
                      Auto-Check: {config.autoCheckUpdates ? "ON" : "OFF"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onCheckUpdates()}
                      style={pillBtn(false)}
                    >
                      <RefreshCw size={11} />
                      <span>Check Updates</span>
                    </button>
                    {updateInfo?.updateAvailable && updateInfo.downloadUrl && (
                      <button
                        type="button"
                        onClick={() => void onInstallUpdate()}
                        style={pillBtn(true)}
                      >
                        <Download size={11} />
                        <span>Update to v{updateInfo.latestVersion}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {tab === "safety" && (
            <>
              <div
                style={{
                  ...cardBoxStyle,
                  background: "rgba(248,113,113,0.09)",
                  border: "1px solid rgba(248,113,113,0.3)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                      <AlertTriangle size={13} color="#fca5a5" />
                      <span>Panic Recovery &amp; 3-Tier Rust Gate</span>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.78 }}>
                      Global hotkey <code>Ctrl+Alt+Shift+Esc</code> immediately unloads VRAM, restores gamma &amp; native taskbar, and spawns explorer.exe. Red tier blocks <code>.ssh</code>, <code>.env</code>, PowerShell/CMD &amp; browser cookies permanently.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void triggerPanicRecovery()}
                    style={{
                      ...pillBtn(false),
                      background: "rgba(239,68,68,0.28)",
                      borderColor: "rgba(248,113,113,0.65)",
                    }}
                  >
                    <ShieldAlert size={12} />
                    <span>Panic Restore Taskbar</span>
                  </button>
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Safety Gate Allowlist (Phase 4)
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                      Only listed executables/schemes auto-run; everything else
                      and all destructive actions pause for Yes/No confirmation.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateConfig({
                        safetyMode:
                          config.safetyMode === "strict" ? "allowlist" : "strict",
                      })
                    }
                    style={pillBtn(config.safetyMode === "strict")}
                  >
                    <span>
                      Policy:{" "}
                      {config.safetyMode === "strict"
                        ? "Strict (Ask All)"
                        : "Allowlist"}
                    </span>
                  </button>
                </div>

                <form
                  onSubmit={handleAddAllowApp}
                  style={{ display: "flex", gap: 8, marginBottom: 10 }}
                >
                  <input
                    type="text"
                    value={newAllowApp}
                    onChange={(e) => setNewAllowApp(e.target.value)}
                    placeholder="Add allowed exe or scheme (e.g. code.exe, spotify.exe)"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button type="submit" style={pillBtn(true)}>
                    <Plus size={12} />
                    <span>Add</span>
                  </button>
                </form>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {config.allowlistedApps.map((app) => (
                    <span
                      key={app}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "4px 9px",
                        borderRadius: 999,
                        background: "rgba(255,255,255,0.12)",
                        border: "1px solid rgba(255,255,255,0.2)",
                        fontSize: 11,
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      <span>{app}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            allowlistedApps: config.allowlistedApps.filter(
                              (x) => x !== app
                            ),
                          })
                        }
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "rgba(255,255,255,0.7)",
                          cursor: "pointer",
                          padding: 0,
                          display: "flex",
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 4 }}>
                  Allowlisted Directories (Append-Only File Search &amp; Create)
                </div>
                <div style={{ fontSize: 11, opacity: 0.72, marginBottom: 8 }}>
                  Only listed folders can be searched or hold new OpenOptions::create_new(true) files (.txt, .md, .json, .html, .csv).
                </div>
                <form
                  onSubmit={handleAddAllowDir}
                  style={{ display: "flex", gap: 8, marginBottom: 8 }}
                >
                  <input
                    type="text"
                    value={newAllowDir}
                    onChange={(e) => setNewAllowDir(e.target.value)}
                    placeholder="Add allowlisted folder (e.g. C:\\Users\\user\\Documents)"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button type="submit" style={pillBtn(true)}>
                    <Plus size={12} />
                    <span>Allow Folder</span>
                  </button>
                </form>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {(config.allowlistedDirectories ?? []).map((dir) => (
                    <span
                      key={dir}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        padding: "3px 9px",
                        borderRadius: 999,
                        background: "rgba(255,255,255,0.1)",
                        border: "1px solid rgba(255,255,255,0.18)",
                        fontSize: 11,
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      <span>{dir}</span>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateConfig({
                            allowlistedDirectories: (
                              config.allowlistedDirectories ?? []
                            ).filter((d) => d !== dir),
                          })
                        }
                        style={{
                          border: "none",
                          background: "transparent",
                          color: "rgba(255,255,255,0.7)",
                          cursor: "pointer",
                          padding: 0,
                          display: "flex",
                        }}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              </div>

              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    SQLite Action Audit Logs ({(sqliteLogs.length > 0 ? sqliteLogs : toolLogs).length})
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
                      <Search
                        size={11}
                        style={{ position: "absolute", left: 9, opacity: 0.65 }}
                      />
                      <input
                        type="text"
                        value={auditSearch}
                        onChange={(e) => {
                          const v = e.target.value;
                          setAuditSearch(v);
                          void loadSqliteAuditLogs(v);
                        }}
                        placeholder="Search tool or summary..."
                        style={{ ...inputStyle, paddingLeft: 26, width: 180 }}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={auditBusy}
                      onClick={() => void loadSqliteAuditLogs()}
                      style={pillBtn(false)}
                    >
                      <RefreshCw size={11} />
                      <span>{auditBusy ? "..." : "Refresh"}</span>
                    </button>
                  </div>
                </div>

                <div
                  style={{
                    maxHeight: 190,
                    overflowY: "auto",
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                  }}
                >
                  {(sqliteLogs.length > 0 ? sqliteLogs : toolLogs).length === 0 ? (
                    <div style={{ fontSize: 11, opacity: 0.65 }}>
                      No audited AI tool actions recorded yet.
                    </div>
                  ) : (
                    (sqliteLogs.length > 0 ? sqliteLogs : toolLogs)
                      .slice(0, 60)
                      .map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            borderRadius: 10,
                            padding: "6px 9px",
                            background: "rgba(0,0,0,0.24)",
                            border: "1px solid rgba(255,255,255,0.1)",
                            fontSize: 11,
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 8,
                            alignItems: "center",
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 650, fontFamily: "var(--font-mono)" }}>
                              {entry.toolName}{" "}
                              <span style={{ opacity: 0.65 }}>
                                · {entry.riskTier.toUpperCase()}
                              </span>
                            </div>
                            <div
                              style={{
                                opacity: 0.78,
                                whiteSpace: "nowrap",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                              }}
                            >
                              {entry.summary}
                            </div>
                          </div>
                          <span
                            style={{
                              flexShrink: 0,
                              fontSize: 10,
                              padding: "2px 7px",
                              borderRadius: 999,
                              background:
                                entry.verdict === "executed" || entry.verdict === "confirmed"
                                  ? "rgba(74,222,128,0.18)"
                                  : "rgba(248,113,113,0.2)",
                              color:
                                entry.verdict === "executed" || entry.verdict === "confirmed"
                                  ? "#86efac"
                                  : "#fca5a5",
                            }}
                          >
                            {entry.verdict}
                          </span>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </>
          )}

          {tab === "guide" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={cardBoxStyle}>
                <div style={{ fontSize: 13.5, fontWeight: 720, marginBottom: 4 }}>
                  Complete Desktop &amp; Widget Tool Guide
                </div>
                <div style={{ fontSize: 11.5, opacity: 0.78 }}>
                  Every MilkyShell widget and OS control below can be invoked directly via AI Watch text chat, slash shortcuts, or voice wake commands (<code>{config.wakeWord}</code> / <code>Wake up Daddy</code>).
                </div>
              </div>

              {DESKTOP_TOOL_GUIDE.map((section) => (
                <div key={section.widget} style={cardBoxStyle}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      flexWrap: "wrap",
                      marginBottom: 6,
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 720, color: "#93c5fd" }}>
                      {section.widget}
                    </div>
                    {onSendPrompt && (
                      <button
                        type="button"
                        onClick={() => {
                          void onSendPrompt(section.examplePrompt);
                          onClose();
                        }}
                        style={pillBtn(true)}
                      >
                        <Play size={10} />
                        <span>Try: {section.examplePrompt}</span>
                      </button>
                    )}
                  </div>
                  <div style={{ fontSize: 11.5, opacity: 0.88, marginBottom: 7 }}>
                    {section.summary}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 5,
                      marginBottom: 7,
                    }}
                  >
                    {section.tools.map((t) => (
                      <code
                        key={t}
                        style={{
                          fontSize: 10.5,
                          padding: "2px 7px",
                          borderRadius: 6,
                          background: "rgba(96, 205, 255, 0.14)",
                          border: "1px solid rgba(96, 205, 255, 0.3)",
                          color: "#bae6fd",
                        }}
                      >
                        {t}
                      </code>
                    ))}
                  </div>
                  <ul
                    style={{
                      margin: 0,
                      paddingLeft: 18,
                      fontSize: 11,
                      lineHeight: 1.48,
                      color: "rgba(255,255,255,0.74)",
                    }}
                  >
                    {section.tips.map((tip) => (
                      <li key={tip}>{tip}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {tab === "phases" && (
            <>
              <div style={cardBoxStyle}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    marginBottom: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      Phase 8 Dataset Export &amp; Python Sidecar (`assistant-sidecar/`)
                    </div>
                    <div style={{ fontSize: 11.5, opacity: 0.72 }}>
                      Export verified chat + tool-call pairs into JSONL for
                      Qwen3.5 Unsloth QLoRA fine-tuning, or launch Python STT/TTS
                      on port 8765.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExport()}
                    style={pillBtn(true)}
                  >
                    <FileDown size={13} />
                    <span>Export QLoRA JSONL</span>
                  </button>
                </div>
                {exportStatus && (
                  <div
                    style={{
                      fontSize: 11,
                      fontFamily: "var(--font-mono)",
                      color: "#86efac",
                    }}
                  >
                    {exportStatus}
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 8,
                }}
              >
                {PHASES_PLAN.map((p) => (
                  <div key={p.phase} style={cardBoxStyle}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: 3,
                      }}
                    >
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 750,
                          color: "#a5b4fc",
                        }}
                      >
                        {p.phase} · {p.title}
                      </span>
                      <span
                        style={{
                          fontSize: 9.5,
                          fontWeight: 700,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background:
                            p.status === "Integrated"
                              ? "rgba(34,197,94,0.22)"
                              : "rgba(245,158,11,0.24)",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        <CheckCircle2 size={10} />
                        {p.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 11, opacity: 0.78 }}>{p.detail}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

const cardBoxStyle: React.CSSProperties = {
  borderRadius: 16,
  padding: 13,
  background: "rgba(255,255,255,0.06)",
  border: "1px solid rgba(255,255,255,0.14)",
};

const fieldLabel: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  fontSize: 11,
  color: "rgba(255,255,255,0.78)",
};

const inputStyle: React.CSSProperties = {
  borderRadius: 10,
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(0,0,0,0.3)",
  color: "#ffffff",
  padding: "7px 10px",
  fontSize: 12,
  fontFamily: "var(--font-mono)",
  outline: "none",
};

function pillBtn(active: boolean): React.CSSProperties {
  return {
    border: active
      ? "1px solid rgba(165, 180, 252, 0.7)"
      : "1px solid rgba(255,255,255,0.2)",
    background: active ? "rgba(94, 124, 255, 0.44)" : "rgba(255,255,255,0.1)",
    color: "#ffffff",
    borderRadius: 999,
    padding: "5px 11px",
    fontSize: 11,
    fontWeight: 650,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  };
}
