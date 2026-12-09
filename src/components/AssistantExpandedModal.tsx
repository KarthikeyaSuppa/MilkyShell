import { FormEvent, useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  FileDown,
  HardDrive,
  HelpCircle,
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
  Wand2,
  X,
  Zap,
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
  CloudFallbackEvent,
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
    widget: "AI Watch, Online Groq & 2-Stage Voice",
    summary:
      "Use Offline Local Ollama or Online Groq Pipeline (whisper-large-v3-turbo STT + openai/gpt-oss-120b tools). Stage 1 wake warms all models; Stage 2 ends with 'dot' to auto-send without clicking.",
    tools: ["get_time_and_date", "get_system_vitals", "set_assistant_mode", "/time", "/vitals"],
    tips: [
      "Stage 1: Say 'Wake up <any word>' (e.g. 'Wake up Milky' or 'Wake up Jarvis') to turn on the AI models & mic session.",
      "Stage 2: Speak your request and finish by saying 'dot' — your prompt submits automatically without pressing Send.",
    ],
    examplePrompt: "Wake up Jarvis set brightness to 70 and volume to 50 dot",
  },
  {
    widget: "Sticky Notes Hub, Quick Mail Draft & Calendar",
    summary:
      "Create/edit/pin/search notes, attach or paste screenshots (right-click note for Image/Pin/Pop-out/Delete), manage Calendar reminders, or draft emails directly into Gmail Compose.",
    tools: [
      "create_sticky_note",
      "update_sticky_note",
      "delete_sticky_note",
      "add_calendar_reminder",
      "update_calendar_reminder",
      "compose_email_draft",
    ],
    tips: [
      "Right-click any note inside Hub or popped-out floating card to Insert Image, Pin, Pop Out, or Delete.",
      "Blue dot beside 'Sticky Notes Hub' swaps to Quick Gmail Draft Composer; Green dot swaps back to Notes.",
    ],
    examplePrompt: "Draft an email to Alex about tomorrow 3pm project sync",
  },
  {
    widget: "Shutdown / Sleep Timers, Brightness, Audio & Win+X",
    summary:
      "Schedule or cancel Windows shutdown/sleep timers (shutdown -s -t / shutdown -a), adjust brightness and volume, toggle Wi-Fi/Bluetooth, pin Dock apps, and tile windows.",
    tools: [
      "schedule_power_countdown",
      "abort_power_countdown",
      "set_brightness",
      "set_volume",
      "open_app",
      "pin_app_to_bottom_dock",
      "tile_windows",
    ],
    tips: [
      "Top-middle Power button also opens the interactive Countdown Timer modal for instant Shutdown / Force / Sleep scheduling.",
      "Right-click Start for the full Win+X menu, and use the Top-Right Eye icon beside Clock to hide/restore Windows Taskbar.",
    ],
    examplePrompt: "Schedule shutdown in 60 minutes",
  },
  {
    widget: "DOG (Sandboxed Vibe-Code Deck) & Space Dock",
    summary:
      "Generate isolated <iframe sandbox='allow-scripts'> micro-apps (1x Square left/pair or 2x Wide Rectangle) guided by Nothing-OS RAG templates, Data Diode SQLite storage, and Space Dock workspaces.",
    tools: ["widget_storage_read", "widget_storage_write", "launch_space_dock", "/space"],
    tips: [
      "Swipe 4 ways inside DOG (trackpad top/bottom or PgUp/PgDn left/right). Use the Wand button on any card to Refine with AI.",
      "If offline with no AI running, click 'Use Offline Starter' inside Vibe-Code to install verified Bottle / Timer / Counter widgets.",
    ],
    examplePrompt: "/space Dev & Research",
  },
  {
    widget: "Safety Gate, File Vault & Panic Recovery",
    summary:
      "3-Tier Rust Gate: Green tools auto-run, Yellow tools (timers, delete note/event, compose email) pause for Yes/No confirmation, and Red tier blocks shells & .ssh/.env paths forever.",
    tools: ["safe_search_files", "safe_create_files", "clean_old_temp_files", "/clean"],
    tips: [
      "Global Panic Hotkey Ctrl+Alt+Shift+Esc unloads VRAM, restores gamma & native taskbar, and launches explorer.exe.",
      "Remote cloud endpoints strictly enforce https:// TLS (rejecting http:// MITM downgrades) and scrub secrets before sending.",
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
  cloudTransitionNotice?: CloudFallbackEvent | null;
  aiOnlineReady?: boolean;
  appVersion: string;
  updateInfo: UpdateCheckResult | null;
  updateStatusMsg: string | null;
  onClose: () => void;
  onSendPrompt?: (prompt: string) => Promise<void>;
  onUpdateConfig: (patch: Partial<AssistantConfig>) => void;
  onSetMode: (mode: AssistantMode) => Promise<void>;
  onStartAllAiModels?: (mode?: "online" | "offline") => Promise<void>;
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
  cloudTransitionNotice,
  aiOnlineReady,
  appVersion,
  updateInfo,
  updateStatusMsg,
  onClose,
  onSendPrompt,
  onUpdateConfig,
  onSetMode,
  onStartAllAiModels,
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
  const [settingsSection, setSettingsSection] = useState<
    "engine" | "voice" | "coder" | "system"
  >("engine");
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
              {/* Clean Visual Settings Sub-Navigation */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  gap: 8,
                }}
              >
                {(
                  [
                    {
                      id: "engine",
                      title: "Online & Groq",
                      sub: config.aiEngineMode === "online" ? "Cloud Active" : "Local Active",
                      icon: <Cloud size={15} color="#7dd3fc" />,
                    },
                    {
                      id: "voice",
                      title: "Voice & Dot",
                      sub: config.wakeEnabled ? "Wake Ready" : "Wake Paused",
                      icon: <Mic size={15} color="#86efac" />,
                    },
                    {
                      id: "coder",
                      title: "DOG Coder",
                      sub: (config.coderProvider || "groq").toUpperCase(),
                      icon: <Wand2 size={15} color="#c4b5fd" />,
                    },
                    {
                      id: "system",
                      title: "Local & Updates",
                      sub: `v${appVersion}`,
                      icon: <Cpu size={15} color="#fcd34d" />,
                    },
                  ] as const
                ).map((sec) => {
                  const active = settingsSection === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => setSettingsSection(sec.id)}
                      style={{
                        borderRadius: 14,
                        padding: "10px 12px",
                        border: active
                          ? "1px solid rgba(125, 211, 252, 0.72)"
                          : "1px solid rgba(255,255,255,0.14)",
                        background: active
                          ? "linear-gradient(145deg, rgba(59, 130, 246, 0.25), rgba(30, 41, 59, 0.55))"
                          : "rgba(255,255,255,0.05)",
                        color: "#ffffff",
                        cursor: "pointer",
                        display: "flex",
                        alignItems: "center",
                        gap: 9,
                        textAlign: "left",
                      }}
                    >
                      <div
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 9,
                          background: "rgba(0,0,0,0.32)",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          flexShrink: 0,
                        }}
                      >
                        {sec.icon}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 720, whiteSpace: "nowrap" }}>
                          {sec.title}
                        </div>
                        <div
                          style={{
                            fontSize: 10,
                            opacity: 0.72,
                            fontFamily: "var(--font-mono)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {sec.sub}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {settingsSection === "engine" && (
                <>
                  {/* Dual Mode Visual Switch Cards + Unified Start */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr 1fr",
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        ...cardBoxStyle,
                        border:
                          config.aiEngineMode === "online"
                            ? "1.5px solid rgba(56, 189, 248, 0.85)"
                            : "1px solid rgba(255,255,255,0.14)",
                        background:
                          config.aiEngineMode === "online"
                            ? "rgba(14, 165, 233, 0.16)"
                            : "rgba(255,255,255,0.04)",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div style={iconBadge("#0284c7")}>
                            <Cloud size={16} color="#ffffff" />
                          </div>
                          <div>
                            <div style={{ fontSize: 13.5, fontWeight: 750 }}>Online Mode (Groq Cloud)</div>
                            <div style={{ fontSize: 11, opacity: 0.78 }}>
                              Fastest voice + accurate tool execution
                            </div>
                          </div>
                        </div>
                        <span style={statusDotBadge(config.aiEngineMode === "online" && Boolean(aiOnlineReady), config.aiEngineMode === "online" ? "SELECTED" : "OFF")}>
                          {config.aiEngineMode === "online" ? (aiOnlineReady ? "READY" : "SELECTED") : "STANDBY"}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, lineHeight: 1.45, color: "rgba(255,255,255,0.78)" }}>
                        <strong>What it does:</strong> Sends spoken utterances to <code>whisper-large-v3-turbo</code> and runs Notes, Calendar, Timers, Brightness, Audio &amp; Email Drafts via <code>{config.groqChatModel || "openai/gpt-oss-120b"}</code> over TLS HTTPS.
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void (onStartAllAiModels
                            ? onStartAllAiModels("online")
                            : onUpdateConfig({ aiEngineMode: "online" }))
                        }
                        style={{
                          ...pillBtn(config.aiEngineMode === "online"),
                          justifyContent: "center",
                          padding: "8px 12px",
                          background: "rgba(14, 165, 233, 0.35)",
                        }}
                      >
                        <Zap size={13} />
                        <span>Use Online &amp; Start Groq Models</span>
                      </button>
                    </div>

                    <div
                      style={{
                        ...cardBoxStyle,
                        border:
                          config.aiEngineMode !== "online"
                            ? "1.5px solid rgba(74, 222, 128, 0.85)"
                            : "1px solid rgba(255,255,255,0.14)",
                        background:
                          config.aiEngineMode !== "online"
                            ? "rgba(22, 163, 74, 0.16)"
                            : "rgba(255,255,255,0.04)",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "space-between",
                        gap: 10,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div style={iconBadge("#15803d")}>
                            <HardDrive size={16} color="#ffffff" />
                          </div>
                          <div>
                            <div style={{ fontSize: 13.5, fontWeight: 750 }}>Offline Mode (Local Ollama)</div>
                            <div style={{ fontSize: 11, opacity: 0.78 }}>
                              100% private &amp; offline automatic fallback
                            </div>
                          </div>
                        </div>
                        <span style={statusDotBadge(Boolean(runtimeStatus?.ollamaRunning), runtimeStatus?.ollamaRunning ? "RUNNING" : "OFFLINE")}>
                          {runtimeStatus?.ollamaRunning ? "RUNNING" : "SLEEPING"}
                        </span>
                      </div>
                      <div style={{ fontSize: 11, lineHeight: 1.45, color: "rgba(255,255,255,0.78)" }}>
                        <strong>What it does:</strong> Keeps voice and LLM strictly on your laptop (<code>{config.activeModel}</code> + local Whisper/SAPI). Also acts as automatic fallback if Online mode loses internet.
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void (onStartAllAiModels
                            ? onStartAllAiModels("offline")
                            : onStartOllama())
                        }
                        style={{
                          ...pillBtn(config.aiEngineMode !== "online"),
                          justifyContent: "center",
                          padding: "8px 12px",
                          background: "rgba(34, 197, 94, 0.32)",
                        }}
                      >
                        <Power size={13} />
                        <span>Use Offline &amp; Start Ollama</span>
                      </button>
                    </div>
                  </div>

                  {/* Cloud Fallback Transition & Diagnostics Box */}
                  {(cloudTransitionNotice || config.lastCloudTransitionReason) && (
                    <div
                      style={{
                        ...cardBoxStyle,
                        background: "rgba(245, 158, 11, 0.12)",
                        border: "1px solid rgba(251, 191, 36, 0.45)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 720, color: "#fde68a" }}>
                          <AlertTriangle size={14} />
                          <span>Cloud Fallback Diagnostics (Exact Reason Why Online Mode Switched to Local)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onUpdateConfig({ lastCloudTransitionReason: "", lastCloudTransitionAt: 0 })}
                          style={pillBtn(false)}
                        >
                          Clear Log
                        </button>
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          fontFamily: "var(--font-mono)",
                          padding: "7px 9px",
                          borderRadius: 9,
                          background: "rgba(0,0,0,0.34)",
                          color: "#fef3c7",
                          whiteSpace: "pre-wrap",
                          wordBreak: "break-word",
                        }}
                      >
                        {config.lastCloudTransitionReason || cloudTransitionNotice?.reason}
                        {(config.lastCloudTransitionAt || cloudTransitionNotice?.timestampMs)
                          ? `\nRecorded: ${new Date(config.lastCloudTransitionAt || cloudTransitionNotice?.timestampMs || Date.now()).toLocaleString()}`
                          : ""}
                      </div>
                      <div style={{ fontSize: 10.5, color: "rgba(255,255,255,0.75)" }}>
                        Fix checklist: verify Wi-Fi/DNS reachability, confirm your <code>gsk_...</code> API key &amp; HTTPS Base URL below, or keep Offline mode until updated.
                      </div>
                    </div>
                  )}

                  {/* Visual Groq Cloud Pipeline Config & Playground */}
                  <div style={cardBoxStyle}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        marginBottom: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <ShieldCheck size={16} color="#86efac" />
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 700 }}>
                            Groq 2-Model Online Pipeline (Voice STT &rarr; Desktop Tool LLM)
                          </div>
                          <div style={{ fontSize: 11, opacity: 0.74 }}>
                            Protected against MITM via strict TLS 1.2/1.3 HTTPS verification + in-memory token piping + secret redaction.
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={testingProvider === "groq"}
                        onClick={() => void handleTestProvider("groq")}
                        style={pillBtn(Boolean(groqTest?.ok))}
                      >
                        <RefreshCw size={11} />
                        <span>{testingProvider === "groq" ? "Testing..." : "Verify Groq & Load Models"}</span>
                      </button>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
                      <label style={fieldLabel}>
                        <SettingLabel title="Groq API Key (gsk_...)" hint="Stored locally in %LOCALAPPDATA%; never pushed to GitHub." />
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
                        <SettingLabel title="Groq Base URL (Strict HTTPS)" hint="Must start with https:// so plain http:// MITM downgrades are blocked." />
                        <input
                          type="text"
                          value={config.groqBaseUrl || "https://api.groq.com/openai/v1"}
                          onChange={(e) => onUpdateConfig({ groqBaseUrl: e.target.value })}
                          style={inputStyle}
                        />
                      </label>

                      <label style={fieldLabel}>
                        <SettingLabel title="Groq Speech-to-Text Model" hint="whisper-large-v3-turbo gives ~250ms accuracy for wake up & dot cues." />
                        <select
                          value={config.groqSttModel || "whisper-large-v3-turbo"}
                          onChange={(e) => onUpdateConfig({ groqSttModel: e.target.value })}
                          style={inputStyle}
                        >
                          <option value="whisper-large-v3-turbo" style={{ background: "#141826" }}>
                            whisper-large-v3-turbo (Recommended Fast)
                          </option>
                          <option value="whisper-large-v3" style={{ background: "#141826" }}>
                            whisper-large-v3 (Maximum Accuracy)
                          </option>
                        </select>
                      </label>

                      <label style={fieldLabel}>
                        <SettingLabel title="Groq Main Assistant & Tools Model" hint="Runs Notes, Calendar, Email Draft, Shutdown/Sleep Timers, Brightness & Audio." />
                        <div style={{ display: "flex", gap: 6 }}>
                          <select
                            value={config.groqChatModel || "openai/gpt-oss-120b"}
                            onChange={(e) => onUpdateConfig({ groqChatModel: e.target.value })}
                            style={{ ...inputStyle, flex: 1 }}
                          >
                            {Array.from(
                              new Set([
                                ...(groqTest?.models ?? []).filter((m) => !isNonCodingUtilityModel(m)),
                                "openai/gpt-oss-120b",
                                "openai/gpt-oss-20b",
                                "qwen/qwen3.8-27b",
                                "qwen/qwen3-32b",
                                "llama-3.3-70b-versatile",
                              ])
                            ).map((opt) => (
                              <option key={opt} value={opt} style={{ background: "#141826" }}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      </label>
                    </div>

                    {groqTest && (
                      <div
                        style={{
                          marginBottom: 8,
                          padding: "7px 10px",
                          borderRadius: 10,
                          background: groqTest.ok ? "rgba(34,197,94,0.12)" : "rgba(239,68,68,0.14)",
                          border: groqTest.ok ? "1px solid rgba(74,222,128,0.35)" : "1px solid rgba(248,113,113,0.4)",
                          fontSize: 11,
                          color: groqTest.ok ? "#86efac" : "#fca5a5",
                        }}
                      >
                        {groqTest.message}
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
                          Live Groq Connectivity Playground
                        </span>
                        <button
                          type="button"
                          disabled={playgroundBusy}
                          onClick={() => void handleRunPlayground()}
                          style={pillBtn(true)}
                        >
                          <Play size={10} />
                          <span>{playgroundBusy ? "Testing..." : "Run Quick Test"}</span>
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={playgroundPrompt}
                        onChange={(e) => setPlaygroundPrompt(e.target.value)}
                        style={{ ...inputStyle, resize: "vertical" }}
                      />
                      {playgroundResult && (
                        <div
                          className="milk-scroll"
                          style={{
                            maxHeight: 110,
                            overflowY: "auto",
                            borderRadius: 8,
                            padding: 8,
                            background: playgroundResult.ok ? "rgba(34, 197, 94, 0.12)" : "rgba(239, 68, 68, 0.16)",
                            border: playgroundResult.ok ? "1px solid rgba(74, 222, 128, 0.35)" : "1px solid rgba(248, 113, 113, 0.45)",
                            fontSize: 11,
                            fontFamily: "var(--font-mono)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {playgroundResult.ok
                            ? `[OK · ${playgroundResult.modelUsed} · ${playgroundResult.latencyMs}ms]\n${playgroundResult.output}`
                            : `[Error · ${playgroundResult.latencyMs}ms]\n${playgroundResult.output}`}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}

              {settingsSection === "voice" && (
                <>
                  {/* Two-Stage Wake + Dot End Cue Visual Explainer */}
                  <div
                    style={{
                      ...cardBoxStyle,
                      background: "linear-gradient(145deg, rgba(16, 185, 129, 0.14), rgba(14, 165, 233, 0.1))",
                      border: "1px solid rgba(52, 211, 153, 0.35)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 }}>
                      <div style={{ fontSize: 13, fontWeight: 720 }}>
                        Hands-Free 2-Stage Voice Flow (&ldquo;Wake up &lt;word&gt;&rdquo; &rarr; &ldquo;dot&rdquo;)
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateConfig({ wakeEnabled: !config.wakeEnabled })}
                        style={pillBtn(config.wakeEnabled)}
                      >
                        {config.wakeEnabled ? "Voice Wake: ON" : "Voice Wake: OFF"}
                      </button>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
                      <div style={{ padding: "8px 10px", borderRadius: 11, background: "rgba(0,0,0,0.25)" }}>
                        <div style={{ fontSize: 11, fontWeight: 750, color: "#86efac" }}>
                          Step 1 · First &ldquo;Wake up &lt;any word&gt;&rdquo;
                        </div>
                        <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 2 }}>
                          Say &ldquo;Wake up Milky&rdquo; or &ldquo;Wake up Jarvis&rdquo; — warms all active Online/Offline models and opens listening.
                        </div>
                      </div>
                      <div style={{ padding: "8px 10px", borderRadius: 11, background: "rgba(0,0,0,0.25)" }}>
                        <div style={{ fontSize: 11, fontWeight: 750, color: "#7dd3fc" }}>
                          Step 2 · Speak Task + &ldquo;dot&rdquo;
                        </div>
                        <div style={{ fontSize: 10.5, opacity: 0.78, marginTop: 2 }}>
                          Say &ldquo;Create a note buy milk dot&rdquo; — saying &ldquo;dot&rdquo; sends your prompt straight to AI without clicking Send.
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                      <button
                        type="button"
                        onClick={() => onUpdateConfig({ wakeWord: "Wake up Milky", wakeEnabled: true })}
                        style={pillBtn(/milky/i.test(config.wakeWord))}
                      >
                        Wake up Milky
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateConfig({ wakeWord: "Wake up Jarvis", wakeEnabled: true })}
                        style={pillBtn(/jarvis/i.test(config.wakeWord))}
                      >
                        Wake up Jarvis
                      </button>
                      <input
                        type="text"
                        value={config.wakeWord}
                        onChange={(e) => onUpdateConfig({ wakeWord: e.target.value })}
                        aria-label="Custom wake phrase"
                        placeholder="Custom: Wake up <name>"
                        style={{ ...inputStyle, flex: 1, minWidth: 160 }}
                      />
                    </div>
                  </div>

                  {/* Microphone Routing */}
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
                          Microphone Routing &amp; Level ({audioDevices.length} found)
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.72 }}>
                          Auto prioritizes Bluetooth headsets &amp; wired earphones over built-in arrays via Windows WASAPI.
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
                        <SettingLabel title="Capture Device" hint="Pick 'Auto' or pin a specific mic/headset." />
                        <select
                          aria-label="Cockpit audio device selector"
                          value={config.audioInputDeviceId || "auto"}
                          onChange={(e) => onUpdateConfig({ audioInputDeviceId: e.target.value })}
                          style={{ ...inputStyle, cursor: "pointer" }}
                        >
                          <option value="auto" style={{ background: "#121728" }}>
                            Auto (Bluetooth / Wired Headset Priority)
                          </option>
                          {audioDevices.map((dev) => (
                            <option key={dev.id} value={dev.id} style={{ background: "#121728" }}>
                              [{dev.kind.toUpperCase()}] {dev.name}
                              {dev.isRecommended ? " (Recommended)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label style={fieldLabel}>
                        <SettingLabel title={`Mic Boost Gain: ${(config.micGain ?? 1.5).toFixed(1)}x`} hint="Increase if quiet headset mic fails to trigger speech." />
                        <input
                          type="range"
                          min={0.8}
                          max={4.0}
                          step={0.1}
                          value={config.micGain ?? 1.5}
                          onChange={(e) => onUpdateConfig({ micGain: Number(e.target.value) })}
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
                        Input ({voiceTelemetry.state}): {voiceTelemetry.deviceName}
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
                              voiceTelemetry.state === "speech" || voiceTelemetry.state === "armed"
                                ? "#38bdf8"
                                : "#4ade80",
                            transition: "width 0.08s linear",
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Push-to-Talk & Personal Vocabulary */}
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
                          <Keyboard size={13} />
                          <span>Push-to-Talk Hotkey &amp; Vocabulary Hints</span>
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.72 }}>
                          Hold or toggle shortcut sends directly on release; add custom words Whisper should never misspell.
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
                            : `Hotkey: ${config.pttHotkey || "Ctrl+Alt+Space"} (Record)`}
                        </span>
                      </button>
                      {["Ctrl+Alt+Space", "Ctrl+Win", "Alt+Space", "F9"].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => onUpdateConfig({ pttHotkey: preset })}
                          style={pillBtn((config.pttHotkey || "Ctrl+Alt+Space") === preset)}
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
                        onChange={(e) => onUpdateConfig({ allowFullscreenPttPill: e.target.checked })}
                      />
                      <span>Allow Push-to-Talk floating pill above fullscreen apps/games</span>
                    </label>

                    <form onSubmit={handleAddVocab} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                      <input
                        type="text"
                        value={newVocabWord}
                        onChange={(e) => setNewVocabWord(e.target.value)}
                        placeholder="Add custom word (e.g. MilkyShell, MilkyWatch, Ollama)"
                        style={{ ...inputStyle, flex: 1 }}
                      />
                      <button type="submit" style={pillBtn(true)}>
                        <Plus size={12} />
                        <span>Add Word</span>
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
                                personalVocabulary: (config.personalVocabulary ?? []).filter((w) => w !== term),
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
                </>
              )}

              {settingsSection === "coder" && (
                <>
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
                          DOG Widget Coding API (Gemini · OpenRouter · Cerebras · Mistral · Groq · Ollama)
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.72 }}>
                          Powers DOG &ldquo;+ Vibe-Code&rdquo; micro-apps separately from Voice/Chat. Falls back to Ollama or Offline RAG Starters when offline.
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

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                      <label style={fieldLabel}>
                        <SettingLabel title="Widget Coder Model" hint="Model used to generate/refine HTML widgets inside DOG." />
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

                      {(config.coderProvider || "groq") !== "groq" &&
                        (config.coderProvider || "groq") !== "local-ollama" && (
                          <label style={fieldLabel}>
                            <SettingLabel title="Coder API Key (Saved Locally)" hint="Key for Gemini / OpenRouter / Cerebras / Mistral." />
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
                        )}
                    </div>

                    {coderTest && (
                      <div style={{ fontSize: 11, color: coderTest.ok ? "#86efac" : "#fca5a5", marginBottom: 8 }}>
                        {coderTest.message}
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
                          Coding Playground ({(config.coderProvider || "groq").toUpperCase()})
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
                            background: coderPlaygroundResult.ok ? "rgba(34, 197, 94, 0.12)" : "rgba(239, 68, 68, 0.16)",
                            border: coderPlaygroundResult.ok ? "1px solid rgba(74, 222, 128, 0.35)" : "1px solid rgba(248, 113, 113, 0.45)",
                            fontSize: 11,
                            fontFamily: "var(--font-mono)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {coderPlaygroundResult.ok
                            ? `[OK · ${coderPlaygroundResult.modelUsed} · ${coderPlaygroundResult.latencyMs}ms]\n${coderPlaygroundResult.output}`
                            : `[Error · ${coderPlaygroundResult.latencyMs}ms]\n${coderPlaygroundResult.output}`}
                        </div>
                      )}
                    </div>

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
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                        <div>
                          <div style={{ fontSize: 11.5, fontWeight: 700 }}>
                            Hardcoded DOG Engineering Guidelines (Sent on Every Prompt)
                          </div>
                          <div style={{ fontSize: 10.5, opacity: 0.72 }}>
                            Automatically enforces 1x/2x sizing, zero scrollbars, CSS Grid cell separation, and <code>window.MilkyWidget</code> clicks.
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateConfig({ customWidgetGuidelines: DEFAULT_ASSISTANT_CONFIG.customWidgetGuidelines })
                          }
                          style={pillBtn(false)}
                        >
                          Reset Default
                        </button>
                      </div>
                      <textarea
                        rows={4}
                        value={config.customWidgetGuidelines ?? DEFAULT_ASSISTANT_CONFIG.customWidgetGuidelines ?? ""}
                        onChange={(e) => onUpdateConfig({ customWidgetGuidelines: e.target.value })}
                        style={{ ...inputStyle, fontSize: 11, fontFamily: "var(--font-mono)", resize: "vertical" }}
                      />
                    </div>
                  </div>
                </>
              )}

              {settingsSection === "system" && (
                <>
                  {/* GPU / Hardware Auto-Detect & VRAM Budget */}
                  <div style={cardBoxStyle}>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                        marginBottom: 10,
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>
                          Local Ollama &amp; Hardware VRAM Profile
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.72 }}>
                          {detectedHw
                            ? `${detectedHw.cpuBrand} (${detectedHw.physicalCores}C) · ${(detectedHw.ramTotalMb / 1024).toFixed(1)} GB RAM · ${detectedHw.gpuName} (${detectedHw.vramTotalMb} MB)`
                            : "Click Auto-Detect to scan your GPU/RAM or choose Active / Gaming / Idle."}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          disabled={detectBusy}
                          onClick={() => void handleAutoDetectHardware(true)}
                          style={pillBtn(Boolean(detectedHw))}
                        >
                          <Cpu size={11} />
                          <span>{detectBusy ? "Scanning..." : "1-Click Hardware Detect"}</span>
                        </button>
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

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 10 }}>
                      <label style={fieldLabel}>
                        <SettingLabel title="Local STT (Sidecar)" hint="Used offline or if Groq STT fails." />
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
                        <SettingLabel title="Ollama GPU Model" hint="Main local assistant model." />
                        <input
                          type="text"
                          value={config.activeModel}
                          onChange={(e) => onUpdateConfig({ activeModel: e.target.value })}
                          style={inputStyle}
                        />
                      </label>
                      <label style={fieldLabel}>
                        <SettingLabel title="Spoken TTS Voice" hint="Windows SAPI speaks replies offline at 0ms." />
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
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr auto", gap: 8, alignItems: "end" }}>
                      <label style={fieldLabel}>
                        <SettingLabel title={`Temp (${(config.temperature ?? 0.2).toFixed(2)})`} hint="Lower = stricter tool calls; higher = creative text." />
                        <input
                          type="range"
                          min={0}
                          max={1.2}
                          step={0.05}
                          value={config.temperature ?? 0.2}
                          onChange={(e) => onUpdateConfig({ temperature: Number(e.target.value) })}
                        />
                      </label>
                      <label style={fieldLabel}>
                        <SettingLabel title={`Top-P (${(config.topP ?? 0.9).toFixed(2)})`} hint="Nucleus sampling diversity cutoff." />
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
                        <SettingLabel title="Max Tokens" hint="Minimum 4096 recommended so DOG HTML doesn't truncate." />
                        <input
                          type="number"
                          min={256}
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

                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                      <button type="button" onClick={() => void onStartOllama()} style={pillBtn(false)}>
                        <Power size={12} />
                        <span>Start Ollama</span>
                      </button>
                      <button type="button" onClick={() => void onUnloadVram()} style={pillBtn(false)}>
                        <span>Unload VRAM</span>
                      </button>
                      <button type="button" onClick={() => void onPullModel("qwen3.5:2b")} style={pillBtn(false)}>
                        <Download size={12} />
                        <span>Pull qwen3.5:2b</span>
                      </button>
                      <button type="button" onClick={() => void onPullModel("qwen3.5:0.8b")} style={pillBtn(false)}>
                        <Download size={12} />
                        <span>Pull qwen3.5:0.8b</span>
                      </button>
                    </div>
                    {pullProgressLabel && (
                      <div style={{ marginTop: 8, fontSize: 11, fontFamily: "var(--font-mono)", color: "#93c5fd" }}>
                        {pullProgressLabel}
                      </div>
                    )}
                  </div>

                  {/* MilkyShell Updates */}
                  <div style={cardBoxStyle}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>
                          MilkyShell Build &amp; Auto-Updater (v{appVersion})
                        </div>
                        <div style={{ fontSize: 11, opacity: 0.72 }}>
                          {updateStatusMsg ||
                            (updateInfo?.updateAvailable
                              ? `New release v${updateInfo.latestVersion} available on GitHub`
                              : `Installed v${appVersion} · checks GitHub Releases automatically`)}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          onClick={() => onUpdateConfig({ autoCheckUpdates: !config.autoCheckUpdates })}
                          style={pillBtn(config.autoCheckUpdates)}
                        >
                          Auto-Check: {config.autoCheckUpdates ? "ON" : "OFF"}
                        </button>
                        <button type="button" onClick={() => void onCheckUpdates()} style={pillBtn(false)}>
                          <RefreshCw size={11} />
                          <span>Check Updates</span>
                        </button>
                        {updateInfo?.updateAvailable && updateInfo.downloadUrl && (
                          <button type="button" onClick={() => void onInstallUpdate()} style={pillBtn(true)}>
                            <Download size={11} />
                            <span>Update to v{updateInfo.latestVersion}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}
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

function SettingLabel({ title, hint }: { title: string; hint: string }) {
  return (
    <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontWeight: 650 }}>
        <span>{title}</span>
        <HelpCircle size={10.5} style={{ opacity: 0.65 }} />
      </span>
      <span style={{ fontSize: 9.8, opacity: 0.64, fontWeight: 400, lineHeight: 1.25 }}>
        {hint}
      </span>
    </span>
  );
}

function iconBadge(bg: string): React.CSSProperties {
  return {
    width: 32,
    height: 32,
    borderRadius: 10,
    background: bg,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
  };
}

function statusDotBadge(ok: boolean, _label: string): React.CSSProperties {
  return {
    fontSize: 9.5,
    fontWeight: 750,
    fontFamily: "var(--font-mono)",
    padding: "2px 8px",
    borderRadius: 999,
    background: ok ? "rgba(34, 197, 94, 0.25)" : "rgba(255, 255, 255, 0.12)",
    border: ok ? "1px solid rgba(74, 222, 128, 0.55)" : "1px solid rgba(255, 255, 255, 0.22)",
    color: ok ? "#86efac" : "rgba(255,255,255,0.75)",
    whiteSpace: "nowrap",
  };
}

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
