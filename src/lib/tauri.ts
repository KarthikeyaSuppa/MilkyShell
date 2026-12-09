import { invoke } from "@tauri-apps/api/core";
import {
  AssistantConfig,
  AssistantRuntimeStatus,
  AssistantStore,
  AudioInputDeviceInfo,
  BackgroundProcessInfo,
  BluetoothDeviceItem,
  ConnectionTestResult,
  CrashBootStatus,
  CustomWidgetRecord,
  DetectedHardwareProfile,
  GmailMessageSummary,
  GmailQuarantinedSummaryResult,
  GroqCoderResponse,
  HardwareVitals,
  InstalledAppInfo,
  LocalDateTimeInfo,
  MediaSessionInfo,
  NotificationsSnapshot,
  OllamaHistoryMessage,
  OllamaTurnResponse,
  OpenWindowInfo,
  OverlayRect,
  PickedAppInfo,
  PowerAction,
  PowerCountdownStatus,
  SafeCreateFileResult,
  SafeCreateFileSpec,
  SafeFileEntry,
  SafetyGateDecision,
  ShellState,
  SpaceDockWorkspace,
  StickyNote,
  SystemStatusInfo,
  TempCleanResult,
  TileLayout,
  ToolCallAuditEntry,
  TrainingExportResult,
  UpdateCheckResult,
  WidgetLayoutEntry,
  WifiNetworkItem,
} from "../types/shell";

export function formatLocalIsoDateFromDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const DEFAULT_SHELL_STATE: ShellState = {
  wallpaperMode: "preset",
  wallpaperPreset: "sonoma-prism",
  customWallpaperPath: null,
  reminders: [
    {
      id: "rem-1",
      dateIso: formatLocalIsoDateFromDate(),
      time: "20:30",
      title: "Customize docks & shortcuts",
    },
  ],
  noteCategories: [
    { id: "pinned", name: "Pinned", isSystem: true },
    { id: "work", name: "Work" },
    { id: "ideas", name: "Ideas" },
  ],
  notes: [
    {
      id: "note-welcome",
      categoryId: "work",
      title: "MilkyShell Focus",
      content:
        "Pin a note to keep it always visible in Focus Mode, or click + in the corner to pop out floating draggable cards.",
      color: "lime",
      isPinned: true,
      isPoppedOut: false,
      x: 160,
      y: 120,
      width: 280,
      height: 220,
      zIndex: 1,
      updatedAt: Date.now(),
    },
  ],
  notesViewMode: "sections",
  alwaysOnNoteId: "note-welcome",
  pinnedApps: [
    {
      id: "pin-explorer",
      name: "File Explorer",
      target: "explorer.exe",
      fallbackIcon: "folder",
    },
    {
      id: "pin-terminal",
      name: "Terminal",
      target: "wt.exe",
      fallbackIcon: "terminal",
    },
    {
      id: "pin-notepad",
      name: "Notepad",
      target: "notepad.exe",
      fallbackIcon: "notepad",
    },
    {
      id: "pin-edge",
      name: "Microsoft Edge",
      target: "msedge.exe",
      fallbackIcon: "browser",
    },
  ],
  leftDockApps: [
    {
      id: "left-calc",
      name: "Calculator",
      target: "calc.exe",
      fallbackIcon: "calculator",
    },
    {
      id: "left-taskmgr",
      name: "Task Manager",
      target: "taskmgr.exe",
      fallbackIcon: "activity",
    },
    {
      id: "left-snip",
      name: "Snipping Tool",
      target: "ms-screenclip:",
      fallbackIcon: "scissors",
    },
    {
      id: "left-settings",
      name: "Settings",
      target: "ms-settings:",
      fallbackIcon: "settings",
    },
  ],
  topSlotMode: "quick-folders",
  miniDockApps: [
    {
      id: "mini-paint",
      name: "Paint",
      target: "mspaint.exe",
      fallbackIcon: "palette",
    },
    {
      id: "mini-control",
      name: "Control Panel",
      target: "control.exe",
      fallbackIcon: "sliders",
    },
  ],
  httpShortcuts: [
    {
      id: "web-github",
      title: "GitHub",
      url: "https://github.com",
      accentColor: "#8b5cf6",
    },
    {
      id: "web-youtube",
      title: "YouTube",
      url: "https://www.youtube.com",
      accentColor: "#ef4444",
    },
    {
      id: "web-tauri",
      title: "Tauri Docs",
      url: "https://v2.tauri.app",
      accentColor: "#38bdf8",
    },
  ],
  bottomRightSlotMode: "wallpaper",
  bottomRightApps: [
    {
      id: "br-cmd",
      name: "Command Prompt",
      target: "cmd.exe",
      fallbackIcon: "terminal",
    },
    {
      id: "br-resmon",
      name: "Resource Monitor",
      target: "resmon.exe",
      fallbackIcon: "activity",
    },
  ],
  globalWidgetOpacity: 100,
  widgetOpacities: {},
};

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function launchTarget(target: string): Promise<void> {
  if (!isTauriRuntime()) {
    if (target.startsWith("http")) {
      window.open(target, "_blank", "noopener,noreferrer");
    }
    return;
  }
  await invoke("launch_target", { target });
}

export async function setOverlayClickthrough(ignore: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_overlay_clickthrough", { ignore });
}

export async function setOverlayInteractiveRects(
  rects: OverlayRect[]
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_overlay_interactive_rects", { rects });
}

export async function isBootComplete(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return await invoke<boolean>("is_boot_complete");
}

export async function signalBootFirstFrame(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("signal_boot_first_frame");
}

export async function emitBootComplete(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("emit_boot_complete");
}

export async function restoreNativeTaskbar(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("restore_native_taskbar");
}

export async function toggleNativeTaskbar(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_native_taskbar_cmd");
}

export async function setNativeTaskbarHidden(hidden: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("set_native_taskbar_hidden_cmd", { hidden });
}

export async function quitMilkyShell(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("quit_milkyshell");
}

export async function loadShellState(): Promise<ShellState> {
  if (!isTauriRuntime()) return DEFAULT_SHELL_STATE;
  const loaded = await invoke<Partial<ShellState>>("load_shell_state");
  return {
    ...DEFAULT_SHELL_STATE,
    ...loaded,
  };
}

export async function saveShellState(state: ShellState): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_shell_state", { state });
}

export async function extractExeIcon(target: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return await invoke<string | null>("extract_exe_icon", { target });
}

export async function pickApplicationFile(): Promise<PickedAppInfo | null> {
  if (!isTauriRuntime()) return null;
  return await invoke<PickedAppInfo | null>("pick_application_file");
}

export async function listInstalledApps(): Promise<InstalledAppInfo[]> {
  if (!isTauriRuntime()) {
    return [
      {
        id: "mock-explorer",
        name: "File Explorer",
        target: "explorer.exe",
        category: "System",
        iconDataUrl: null,
      },
      {
        id: "mock-terminal",
        name: "Windows Terminal",
        target: "wt.exe",
        category: "Developer",
        iconDataUrl: null,
      },
      {
        id: "mock-notepad",
        name: "Notepad",
        target: "notepad.exe",
        category: "Utilities",
        iconDataUrl: null,
      },
      {
        id: "mock-edge",
        name: "Microsoft Edge",
        target: "msedge.exe",
        category: "Browser",
        iconDataUrl: null,
      },
      {
        id: "mock-calc",
        name: "Calculator",
        target: "calc.exe",
        category: "Utilities",
        iconDataUrl: null,
      },
    ];
  }
  return await invoke<InstalledAppInfo[]>("list_installed_apps");
}

export async function saveCustomWallpaper(
  base64Data: string,
  mimeType: string
): Promise<string> {
  if (!isTauriRuntime()) return base64Data;
  return await invoke<string>("save_custom_wallpaper", {
    base64Data,
    mimeType,
  });
}

export async function loadWallpaperDataUrl(path: string): Promise<string> {
  if (!isTauriRuntime()) return path;
  return await invoke<string>("load_wallpaper_data_url", { path });
}

export async function listOpenWindows(): Promise<OpenWindowInfo[]> {
  if (!isTauriRuntime()) {
    return [
      {
        hwnd: 1001,
        title: "Task Manager",
        processName: "Taskmgr.exe",
        exePath: "C:\\Windows\\System32\\Taskmgr.exe",
        windowClass: "TaskManagerWindow",
        iconDataUrl: null,
        isMinimized: false,
        isForeground: true,
        progressPercent: null,
        progressLabel: null,
        isTransferDialog: false,
      },
    ];
  }
  return await invoke<OpenWindowInfo[]>("list_open_windows");
}

export async function focusOrToggleWindow(hwnd: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("focus_or_toggle_window", { hwnd });
}

export async function focusWindowStrict(hwnd: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("focus_window_strict", { hwnd });
}

export async function tileOpenWindows(layout: TileLayout): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return await invoke<number>("tile_open_windows", { layout });
}

export async function closeWindowByHwnd(hwnd: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("close_window_by_hwnd", { hwnd });
}

export async function getMediaSession(): Promise<MediaSessionInfo> {
  if (!isTauriRuntime()) {
    return {
      hasSession: false,
      title: "",
      artist: "",
      sourceApp: "",
      isPlaying: false,
      thumbnailDataUrl: null,
    };
  }
  return await invoke<MediaSessionInfo>("get_media_session");
}

export async function mediaControlAction(
  action: "toggle" | "next" | "prev"
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("media_control_action", { action });
}

export async function getSystemStatus(): Promise<SystemStatusInfo> {
  if (!isTauriRuntime()) {
    return {
      isConnected: true,
      connectionType: "wifi",
      wifiSsid: "MilkyWiFi-5G",
      wifiEnabled: true,
      bluetoothSupported: true,
      bluetoothEnabled: false,
      energySaverActive: false,
      airplaneMode: false,
      nightLightEnabled: false,
      mobileHotspotEnabled: false,
      liveCaptionsActive: false,
      brightnessSupported: true,
      brightnessPercent: 85,
      hasBattery: true,
      batteryPercent: 80,
      isCharging: true,
      volumePercent: 65,
      isMuted: false,
      username: "User",
    };
  }
  return await invoke<SystemStatusInfo>("get_system_status");
}

export async function setSystemVolume(percent: number): Promise<number> {
  if (!isTauriRuntime()) return percent;
  return await invoke<number>("set_system_volume", { percent });
}

export async function toggleSystemMute(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_system_mute");
}

export async function toggleBluetooth(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_bluetooth");
}

export async function toggleWifi(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return await invoke<boolean>("toggle_wifi");
}

export async function setSystemBrightness(percent: number): Promise<number> {
  if (!isTauriRuntime()) return percent;
  return await invoke<number>("set_system_brightness", { percent });
}

export async function executePowerAction(action: PowerAction): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("execute_power_action", { action });
}

export async function triggerCastFlyout(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("trigger_cast_flyout");
}

export async function toggleShowDesktop(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_show_desktop");
}

export async function listBackgroundProcesses(): Promise<
  BackgroundProcessInfo[]
> {
  if (!isTauriRuntime()) {
    return [
      {
        pid: 4120,
        name: "Task Manager",
        processName: "Taskmgr.exe",
        exePath: "C:\\Windows\\System32\\Taskmgr.exe",
        memoryMb: 84,
        iconDataUrl: null,
        hwnd: null,
        windowTitle: null,
      },
    ];
  }
  return await invoke<BackgroundProcessInfo[]>("list_background_processes");
}

export async function terminateBackgroundProcess(pid: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("terminate_background_process", { pid });
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return enabled;
  return await invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function openStateDirectory(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_state_directory");
}

export const DEFAULT_ASSISTANT_CONFIG: AssistantConfig = {
  mode: "active",
  activeModel: "qwen3.5:2b",
  gamingCpuModel: "qwen3.5:0.8b",
  ollamaBaseUrl: "http://127.0.0.1:11434",
  voiceSidecarUrl: "http://127.0.0.1:8765",
  thinkEnabled: false,
  speakReplies: false,
  wakeWord: "Wake up Milky",
  wakeEnabled: true,
  audioInputDeviceId: "auto",
  micGain: 1.5,
  autoCheckUpdates: true,
  safetyMode: "allowlist",
  allowlistedApps: [
    "explorer.exe",
    "notepad.exe",
    "calc.exe",
    "wt.exe",
    "windowsterminal.exe",
    "msedge.exe",
    "chrome.exe",
    "code.exe",
    "taskmgr.exe",
    "mspaint.exe",
    "control.exe",
    "cmd.exe",
    "resmon.exe",
    "ms-settings:",
    "ms-screenclip:",
    "shell:desktop",
    "shell:downloads",
    "shell:personal",
  ],
  confirmOverrides: {},
  customSystemPrompt:
    "You are MilkyWatch AI inside MilkyShell (Windows 11). Be ultra-concise (smartwatch style). Use tool calling directly when the user asks to inspect or control the desktop or MilkyShell widgets.",
  modelPreset: "balanced-4gb",
  earsModel: "faster-whisper-base-cpu",
  voiceModel: "windows-sapi",
  widgetCoderModel: "llama-3.3-70b-versatile",
  temperature: 0.2,
  topP: 0.9,
  maxTokens: 4096,
  pttHotkey: "Ctrl+Alt+Space",
  pttBehavior: "hold",
  allowFullscreenPttPill: false,
  personalVocabulary: ["MilkyShell", "MilkyWatch", "Milky", "Ollama", "Qwen"],
  allowlistedDirectories: [],
  groqBaseUrl: "https://api.groq.com/openai/v1",
  groqApiKey: "",
  coderProvider: "groq",
  coderBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
  coderApiKey: "",
  customWidgetGuidelines:
    "1. Strictly fit inside the card container (width: 100%; height: 100%; overflow: hidden; box-sizing: border-box) with ZERO scrollbars and ZERO overlapping elements.\n2. NEVER use min-height: 100vh, position: fixed, blocking splash overlays, or alert()/confirm()/prompt().\n3. Put icons, numeric percentages, labels, and action buttons into distinct non-overlapping CSS Grid or Flex cells.\n4. Wire every button with addEventListener('click', ...) and persist state via window.MilkyWidget.save(state, 'state') & .load('state', def) & .onUpdate(cb).",
  gmailClientId: "",
  gmailAccessToken: "",
  gmailRefreshToken: "",
  aiEngineMode: "offline",
  groqChatModel: "openai/gpt-oss-120b",
  groqSttModel: "whisper-large-v3-turbo",
  lastCloudTransitionReason: "",
  lastCloudTransitionAt: 0,
};

export const DEFAULT_ASSISTANT_STORE: AssistantStore = {
  config: DEFAULT_ASSISTANT_CONFIG,
  messages: [],
  toolLogs: [],
};

const MOCK_PREVIEW_STORAGE_KEY = "milkyshell:assistant-preview-store";

export async function getAssistantStore(): Promise<AssistantStore> {
  if (!isTauriRuntime()) {
    try {
      const raw = localStorage.getItem(MOCK_PREVIEW_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AssistantStore>;
        return {
          config: { ...DEFAULT_ASSISTANT_CONFIG, ...(parsed.config ?? {}) },
          messages: parsed.messages ?? [],
          toolLogs: parsed.toolLogs ?? [],
        };
      }
    } catch {
      // ignore storage failure
    }
    return DEFAULT_ASSISTANT_STORE;
  }
  const loaded = await invoke<Partial<AssistantStore>>("get_assistant_store_cmd");
  return {
    config: { ...DEFAULT_ASSISTANT_CONFIG, ...(loaded.config ?? {}) },
    messages: loaded.messages ?? [],
    toolLogs: loaded.toolLogs ?? [],
  };
}

export async function saveAssistantStore(store: AssistantStore): Promise<void> {
  if (!isTauriRuntime()) {
    try {
      localStorage.setItem(MOCK_PREVIEW_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore
    }
    return;
  }
  await invoke("save_assistant_store_cmd", { store });
}

export async function appendAssistantAudit(
  entry: ToolCallAuditEntry
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("append_assistant_audit_cmd", { entry });
}

export async function clearAssistantHistory(): Promise<AssistantStore> {
  if (!isTauriRuntime()) {
    const cur = await getAssistantStore();
    const next: AssistantStore = {
      ...cur,
      messages: [],
      toolLogs: [],
    };
    await saveAssistantStore(next);
    return next;
  }
  return await invoke<AssistantStore>("clear_assistant_history_cmd");
}

function classifyFallbackBrowser(
  toolName: string,
  args: Record<string, unknown>,
  config: AssistantConfig
): SafetyGateDecision {
  const overrideConfirm = config.confirmOverrides?.[toolName];
  if (overrideConfirm === true) {
    return {
      riskTier: "confirm_required",
      decision: "confirm",
      reason: `User policy requires confirmation for '${toolName}'`,
    };
  }
  if (
    [
      "get_time_and_date",
      "get_system_vitals",
      "list_open_windows",
      "list_sticky_notes",
      "list_reminders",
      "list_web_shortcuts",
      "list_background_processes",
      "list_installed_apps",
      "list_pinned_dock_apps",
    ].includes(toolName)
  ) {
    return {
      riskTier: "safe_read",
      decision: "allow",
      reason: "Read-only inspection tool",
    };
  }
  if (
    [
      "close_window",
      "terminate_process",
      "power_action",
      "toggle_wifi",
      "toggle_bluetooth",
      "delete_sticky_note",
      "delete_calendar_reminder",
      "unpin_app_from_bottom_dock",
    ].includes(toolName)
  ) {
    return {
      riskTier: "confirm_required",
      decision: "confirm",
      reason: `Action '${toolName}' changes system/data state destructively`,
    };
  }
  if (toolName === "open_app" || toolName === "pin_app_to_bottom_dock") {
    const tgt = String(args.target ?? "").trim().toLowerCase();
    const stem = tgt.split(/[\\/]/).pop() ?? tgt;
    const isHttp = tgt.startsWith("https://") || tgt.startsWith("http://");
    const allowed = config.allowlistedApps.some((a) => {
      const n = a.trim().toLowerCase();
      return n === tgt || n === stem;
    });
    if (config.safetyMode === "strict" || (!allowed && !isHttp)) {
      return {
        riskTier: "confirm_required",
        decision: "confirm",
        reason: `'${tgt}' requires confirmation before launch`,
      };
    }
  }
  if (config.safetyMode === "strict" && overrideConfirm !== false) {
    return {
      riskTier: "safe_action",
      decision: "confirm",
      reason: "Strict Safety Mode enabled",
    };
  }
  return {
    riskTier: "safe_action",
    decision: "allow",
    reason: "Safe desktop/MilkyShell UI control",
  };
}

export async function classifyAssistantTool(
  toolName: string,
  argumentsObj: Record<string, unknown>,
  config: AssistantConfig
): Promise<SafetyGateDecision> {
  if (!isTauriRuntime()) {
    return classifyFallbackBrowser(toolName, argumentsObj, config);
  }
  return await invoke<SafetyGateDecision>("classify_assistant_tool_cmd", {
    toolName,
    arguments: argumentsObj,
    config,
  });
}

export async function getHardwareVitals(): Promise<HardwareVitals> {
  if (!isTauriRuntime()) {
    return {
      ramTotalMb: 16080,
      ramUsedMb: 9420,
      ramFreeMb: 6660,
      gpuName: "NVIDIA GeForce RTX 3050 Laptop GPU",
      vramTotalMb: 4096,
      vramUsedMb: 132,
      vramFreeMb: 3964,
      gpuUtilPct: 4,
      uptimeMins: 145,
    };
  }
  return await invoke<HardwareVitals>("get_hardware_vitals_cmd");
}

export async function getAssistantRuntimeStatus(
  config: AssistantConfig
): Promise<AssistantRuntimeStatus> {
  if (!isTauriRuntime()) {
    const hardware = await getHardwareVitals();
    return {
      ollamaInstalled: true,
      ollamaRunning: false,
      sidecarRunning: false,
      loadedModels: [],
      installedModels: [
        {
          name: "qwen3.5:2b",
          sizeMb: 1850,
          parameterSize: "2.0B",
          quantization: "Q4_K_M",
          isLoaded: config.mode === "active",
          vramMb: config.mode === "active" ? 2480 : 0,
        },
        {
          name: "qwen3.5:0.8b",
          sizeMb: 620,
          parameterSize: "0.8B",
          quantization: "Q4_K_M",
          isLoaded: false,
          vramMb: 0,
        },
      ],
      hardware,
      lastError: "Preview mode (desktop Ollama bridge runs in Tauri runtime)",
    };
  }
  return await invoke<AssistantRuntimeStatus>("get_assistant_runtime_status_cmd", {
    config,
  });
}

export async function startOllamaService(baseUrl: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("start_ollama_service_cmd", { baseUrl });
}

export async function unloadOllamaModels(
  config: AssistantConfig
): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<string[]>("unload_ollama_models_cmd", { config });
}

export async function pullOllamaModel(
  baseUrl: string,
  model: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pull_ollama_model_cmd", { baseUrl, model });
}

export async function assistantOllamaChat(
  config: AssistantConfig,
  history: OllamaHistoryMessage[],
  toolsSchema: unknown[],
  systemContext: string,
  turnId: string,
  quarantineNoTools = false
): Promise<OllamaTurnResponse> {
  if (!isTauriRuntime()) {
    throw new Error("Ollama native runtime is inactive in browser preview");
  }
  return await invoke<OllamaTurnResponse>("assistant_ollama_chat_cmd", {
    config,
    history,
    toolsSchema,
    systemContext,
    turnId,
    quarantineNoTools,
  });
}

export async function exportAssistantTraining(): Promise<TrainingExportResult> {
  if (!isTauriRuntime()) {
    return { path: "training_data.jsonl", recordCount: 0 };
  }
  return await invoke<TrainingExportResult>("export_assistant_training_cmd");
}

function buildBrowserLocalDateTime(): LocalDateTimeInfo {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekdayIndex = now.getDay();
  const hour24 = now.getHours();
  const minute = now.getMinutes();
  const second = now.getSeconds();
  const weekdayShort = now.toLocaleDateString("en-US", { weekday: "short" });
  const weekdayLong = now.toLocaleDateString("en-US", { weekday: "long" });
  const monthShort = now.toLocaleDateString("en-US", { month: "short" });
  const monthLong = now.toLocaleDateString("en-US", { month: "long" });
  const amPm = hour24 >= 12 ? "PM" : "AM";
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const p2 = (n: number) => String(n).padStart(2, "0");
  const time12 = `${p2(h12)}:${p2(minute)}:${p2(second)} ${amPm}`;
  const time24 = `${p2(hour24)}:${p2(minute)}:${p2(second)}`;
  const dateIso = formatLocalIsoDateFromDate(now);
  return {
    year,
    month,
    day,
    weekdayIndex,
    hour24,
    minute,
    second,
    dateIso,
    weekdayShort,
    weekdayLong,
    monthShort,
    monthLong,
    time12,
    time24,
    displaySummary: `${weekdayShort}, ${monthShort} ${day}, ${year} · ${time12}`,
    spokenSummary: `${weekdayLong}, ${monthLong} ${day}, ${year} at ${h12}:${p2(minute)} ${amPm}`,
  };
}

export async function getLocalDateTime(): Promise<LocalDateTimeInfo> {
  if (!isTauriRuntime()) {
    return buildBrowserLocalDateTime();
  }
  return await invoke<LocalDateTimeInfo>("get_local_datetime");
}

export async function listAudioInputs(): Promise<AudioInputDeviceInfo[]> {
  if (!isTauriRuntime()) {
    return [
      {
        id: "preview-bt",
        name: "Headset (Bluetooth Hands-Free AG Audio)",
        kind: "bluetooth",
        isDefaultConsole: false,
        isDefaultCommunications: true,
        isRecommended: true,
      },
      {
        id: "preview-realtek",
        name: "Microphone Array (Realtek(R) Audio)",
        kind: "driver",
        isDefaultConsole: true,
        isDefaultCommunications: false,
        isRecommended: false,
      },
    ];
  }
  return await invoke<AudioInputDeviceInfo[]>("list_audio_inputs_cmd");
}

export async function configureVoiceListener(cfg: AssistantConfig): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("configure_voice_listener_cmd", {
    config: {
      wakeWord: cfg.wakeWord,
      wakeEnabled: cfg.wakeEnabled,
      audioInputDeviceId: cfg.audioInputDeviceId || "auto",
      micGain: cfg.micGain ?? 1.5,
      voiceSidecarUrl: cfg.voiceSidecarUrl,
      personalVocabulary: cfg.personalVocabulary ?? [],
      earsModel: cfg.earsModel ?? "faster-whisper-base-cpu",
      voiceModel: cfg.voiceModel ?? "windows-sapi",
      aiEngineMode: cfg.aiEngineMode ?? "offline",
      groqBaseUrl: cfg.groqBaseUrl ?? "https://api.groq.com/openai/v1",
      groqApiKey: cfg.groqApiKey ?? "",
      groqSttModel: cfg.groqSttModel ?? "whisper-large-v3-turbo",
    },
  });
}

export async function setVoicePtt(active: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_voice_ptt_cmd", { active });
}

export async function setVoiceTtsSpeaking(speaking: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("set_voice_tts_speaking_cmd", { speaking });
}

export async function getAppVersion(): Promise<string> {
  if (!isTauriRuntime()) return "3.1.0";
  return await invoke<string>("get_app_version_cmd");
}

export async function checkForAppUpdate(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    return {
      currentVersion: "3.0.1",
      latestVersion: "3.0.1",
      updateAvailable: false,
      releaseName: "MilkyShell v3.0.1",
      releaseNotes: "Preview mode up to date.",
      releaseUrl: "https://github.com/KarthikeyaSuppa/MilkyShell/releases",
      downloadUrl: null,
      assetName: null,
      assetSizeBytes: 0,
      error: null,
    };
  }
  return await invoke<UpdateCheckResult>("check_for_app_update_cmd");
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  assetName: string
): Promise<string> {
  if (!isTauriRuntime()) return "Preview mode";
  return await invoke<string>("download_and_install_update_cmd", {
    downloadUrl,
    assetName,
  });
}

// --- Phase 1-5 MilkyShell v3.0 Commands ---

export async function getCrashBootStatus(): Promise<CrashBootStatus> {
  if (!isTauriRuntime()) {
    return { bootId: 1, safeLayoutMode: false, recentCrashCount: 0, reason: null };
  }
  return await invoke<CrashBootStatus>("get_crash_boot_status_cmd");
}

export async function exitSafeLayoutMode(): Promise<CrashBootStatus> {
  if (!isTauriRuntime()) {
    return { bootId: 1, safeLayoutMode: false, recentCrashCount: 0, reason: null };
  }
  return await invoke<CrashBootStatus>("exit_safe_layout_mode_cmd");
}

export async function triggerPanicRecovery(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("trigger_panic_recovery_cmd");
}

export async function detectHardwareProfile(): Promise<DetectedHardwareProfile> {
  if (!isTauriRuntime()) {
    return {
      cpuBrand: "AMD Ryzen / Intel Core",
      physicalCores: 8,
      logicalCores: 16,
      ramTotalMb: 16384,
      ramUsedMb: 7200,
      ramFreeMb: 9184,
      gpuName: "NVIDIA GeForce RTX 3050 Laptop GPU",
      vramTotalMb: 4096,
      vramUsedMb: 256,
      vramFreeMb: 3840,
      gpuUtilPct: 4,
      detectionBackend: "nvml",
      recommendedPreset: "balanced-4gb",
      recommendedSummary: "Balanced 4.0 GB VRAM: Whisper base int8 CPU, qwen3.5:2b Active / 0.8b Gaming",
    };
  }
  return await invoke<DetectedHardwareProfile>("detect_hardware_profile_cmd");
}

export async function testLlmConnection(
  provider: string,
  baseUrl: string,
  model: string,
  apiKey?: string
): Promise<ConnectionTestResult> {
  if (!isTauriRuntime()) {
    return { ok: true, message: "Preview mode ready", models: [model] };
  }
  return await invoke<ConnectionTestResult>("test_llm_connection_cmd", {
    provider,
    baseUrl,
    model,
    apiKey: apiKey ?? null,
  });
}

export async function runGroqPlayground(
  config: AssistantConfig,
  prompt: string
): Promise<GroqCoderResponse> {
  return await invoke<GroqCoderResponse>("run_groq_playground_cmd", {
    config,
    prompt,
  });
}

export async function runCoderPlayground(
  config: AssistantConfig,
  prompt: string
): Promise<GroqCoderResponse> {
  return await invoke<GroqCoderResponse>("run_coder_playground_cmd", {
    config,
    prompt,
  });
}

export async function schedulePowerCountdown(
  kind: "shutdown" | "sleep",
  seconds: number,
  force: boolean
): Promise<PowerCountdownStatus> {
  if (!isTauriRuntime()) {
    return {
      active: true,
      kind,
      force,
      totalSeconds: seconds,
      secondsRemaining: seconds,
      commandPreview:
        kind === "shutdown"
          ? `shutdown -s ${force ? "-f " : ""}-t ${seconds}`
          : `Sleep countdown in ${seconds}s`,
    };
  }
  return await invoke<PowerCountdownStatus>("schedule_power_countdown_cmd", {
    kind,
    seconds,
    force,
  });
}

export async function abortPowerCountdown(): Promise<PowerCountdownStatus> {
  if (!isTauriRuntime()) {
    return {
      active: false,
      kind: "none",
      force: false,
      totalSeconds: 0,
      secondsRemaining: 0,
      commandPreview: "shutdown -a",
    };
  }
  return await invoke<PowerCountdownStatus>("abort_power_countdown_cmd");
}

export async function getPowerCountdownStatus(): Promise<PowerCountdownStatus> {
  if (!isTauriRuntime()) {
    return {
      active: false,
      kind: "none",
      force: false,
      totalSeconds: 0,
      secondsRemaining: 0,
      commandPreview: "No active timer",
    };
  }
  return await invoke<PowerCountdownStatus>("get_power_countdown_status_cmd");
}

export async function searchNotesFts(query: string, limit = 20): Promise<StickyNote[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<StickyNote[]>("search_notes_fts_cmd", { query, limit });
}

export async function queryAuditLogs(
  limit = 150,
  search?: string
): Promise<ToolCallAuditEntry[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<ToolCallAuditEntry[]>("query_audit_logs_cmd", {
    limit,
    search: search ?? null,
  });
}

export async function loadWidgetLayouts(): Promise<WidgetLayoutEntry[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<WidgetLayoutEntry[]>("load_widget_layouts_cmd");
}

export async function moveWidgetLayout(params: {
  widgetId: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  visible?: boolean;
  slotZone?: string;
}): Promise<WidgetLayoutEntry[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<WidgetLayoutEntry[]>("move_widget_layout_cmd", params);
}

export async function switchLayoutPreset(preset: string): Promise<WidgetLayoutEntry[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<WidgetLayoutEntry[]>("switch_layout_preset_cmd", { preset });
}

export async function speakAssistantReply(
  sidecarUrl: string,
  text: string,
  voiceModel: string
): Promise<string> {
  if (!isTauriRuntime()) return "browser";
  return await invoke<string>("speak_assistant_reply_cmd", {
    sidecarUrl,
    text,
    voiceModel,
  });
}

export async function syncPttHotkey(
  spec: string,
  behavior: "hold" | "toggle",
  allowFullscreenPill: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("sync_ptt_hotkey_cmd", { spec, behavior, allowFullscreenPill });
}

export async function scanWifiNetworks(): Promise<WifiNetworkItem[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<WifiNetworkItem[]>("scan_wifi_networks_cmd");
}

export async function connectWifiNetwork(ssid: string): Promise<string> {
  if (!isTauriRuntime()) return "Preview connected";
  return await invoke<string>("connect_wifi_network_cmd", { ssid });
}

export async function listBluetoothDevices(): Promise<BluetoothDeviceItem[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<BluetoothDeviceItem[]>("list_bluetooth_devices_cmd");
}

export async function toggleNightLight(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_night_light_cmd");
}

export async function toggleMobileHotspot(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_mobile_hotspot_cmd");
}

export async function toggleEnergySaver(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_energy_saver_cmd");
}

export async function toggleAirplaneMode(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_airplane_mode_cmd");
}

export async function toggleLiveCaptions(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return await invoke<boolean>("toggle_live_captions_cmd");
}

export async function getWindowsNotifications(
  requestAccess = false
): Promise<NotificationsSnapshot> {
  if (!isTauriRuntime()) {
    return { supported: true, accessStatus: "allowed", items: [], error: null };
  }
  return await invoke<NotificationsSnapshot>("get_windows_notifications_cmd", {
    requestAccess,
  });
}

export async function dismissWindowsNotification(id: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("dismiss_windows_notification_cmd", { id });
}

export async function clearWindowsNotifications(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("clear_windows_notifications_cmd");
}

export async function openWinNotifications(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_win_notifications_cmd");
}

export async function safeSearchFiles(
  query: string,
  folder?: string,
  customRoots?: string[],
  limit = 20
): Promise<SafeFileEntry[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<SafeFileEntry[]>("safe_search_files_cmd", {
    query,
    folder: folder ?? null,
    customRoots: customRoots ?? [],
    limit,
  });
}

export async function safeCreateFiles(
  specs: SafeCreateFileSpec[],
  customRoots?: string[]
): Promise<SafeCreateFileResult> {
  if (!isTauriRuntime()) return { createdPaths: [], totalBytes: 0 };
  return await invoke<SafeCreateFileResult>("safe_create_files_cmd", {
    specs,
    customRoots: customRoots ?? [],
  });
}

export async function cleanOldTempFiles(): Promise<TempCleanResult> {
  if (!isTauriRuntime()) {
    return { tempDir: "%TEMP%", filesDeleted: 0, bytesFreedMb: 0, skippedLockedCount: 0 };
  }
  return await invoke<TempCleanResult>("clean_old_temp_files_cmd");
}

export async function listSpaceDocks(): Promise<SpaceDockWorkspace[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<SpaceDockWorkspace[]>("list_space_docks_cmd");
}

export async function upsertSpaceDock(
  space: SpaceDockWorkspace
): Promise<SpaceDockWorkspace[]> {
  if (!isTauriRuntime()) return [space];
  return await invoke<SpaceDockWorkspace[]>("upsert_space_dock_cmd", { space });
}

export async function deleteSpaceDock(id: string): Promise<SpaceDockWorkspace[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<SpaceDockWorkspace[]>("delete_space_dock_cmd", { id });
}

export async function authorizeGmailReadOnly(
  clientId: string
): Promise<[string, string | null]> {
  return await invoke<[string, string | null]>("authorize_gmail_cmd", { clientId });
}

export async function fetchGmailMessages(
  accessToken: string,
  maxResults = 8
): Promise<GmailMessageSummary[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<GmailMessageSummary[]>("fetch_gmail_messages_cmd", {
    accessToken,
    maxResults,
  });
}

export async function summarizeGmailQuarantined(
  config: AssistantConfig,
  emails: GmailMessageSummary[],
  turnId: string
): Promise<GmailQuarantinedSummaryResult> {
  return await invoke<GmailQuarantinedSummaryResult>("summarize_gmail_quarantined_cmd", {
    config,
    emails,
    turnId,
  });
}

export async function listCustomWidgets(): Promise<CustomWidgetRecord[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<CustomWidgetRecord[]>("list_custom_widgets_cmd");
}

export async function generateWidgetHtml(
  config: AssistantConfig,
  prompt: string,
  existingHtml?: string,
  slotSpan: 1 | 2 = 1,
  templateHint = "auto"
): Promise<GroqCoderResponse> {
  return await invoke<GroqCoderResponse>("generate_widget_html_cmd", {
    config,
    prompt,
    existingHtml: existingHtml ?? null,
    slotSpan,
    templateHint,
  });
}

export async function getOfflineWidgetStarter(
  prompt: string,
  templateHint = "auto"
): Promise<GroqCoderResponse> {
  return await invoke<GroqCoderResponse>("get_offline_widget_starter_cmd", {
    prompt,
    templateHint,
  });
}

export async function saveCustomWidget(params: {
  id: string;
  title: string;
  htmlCode: string;
  prompt: string;
  slotSpan?: 1 | 2;
  allowInternet?: boolean;
}): Promise<CustomWidgetRecord[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<CustomWidgetRecord[]>("save_custom_widget_cmd", params);
}

export async function rollbackCustomWidget(
  id: string,
  targetVersion?: number
): Promise<CustomWidgetRecord[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<CustomWidgetRecord[]>("rollback_custom_widget_cmd", {
    id,
    targetVersion: targetVersion ?? null,
  });
}

export async function updateCustomWidgetFlags(params: {
  id: string;
  allowInternet?: boolean;
  isEnabled?: boolean;
  slotSpan?: 1 | 2;
}): Promise<CustomWidgetRecord[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<CustomWidgetRecord[]>("update_custom_widget_flags_cmd", params);
}

export async function deleteCustomWidget(id: string): Promise<CustomWidgetRecord[]> {
  if (!isTauriRuntime()) return [];
  return await invoke<CustomWidgetRecord[]>("delete_custom_widget_cmd", { id });
}

export async function widgetStorageGetAll(
  widgetId?: string
): Promise<Record<string, Record<string, unknown>>> {
  if (!isTauriRuntime()) return {};
  return await invoke<Record<string, Record<string, unknown>>>("widget_storage_get_all_cmd", {
    widgetId: widgetId ?? null,
  });
}

export async function widgetStorageSet(
  widgetId: string,
  key: string,
  value: unknown
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("widget_storage_set_cmd", { widgetId, key, value });
}
