import {
  AssistantConfig,
  AssistantMode,
  AssistantRuntimeStatus,
  PowerAction,
  ShellState,
  StickyNoteColor,
  TileLayout,
  ToolRiskTier,
  TopSlotMode,
  TransparencyWidgetId,
  WidgetKey,
} from "../types/shell";
import { getDesktopSafeBounds } from "./autoArrange";
import {
  cleanOldTempFiles,
  closeWindowByHwnd,
  extractExeIcon,
  focusWindowStrict,
  formatLocalIsoDateFromDate,
  getHardwareVitals,
  getLocalDateTime,
  getSystemStatus,
  getWindowsNotifications,
  launchTarget,
  listBackgroundProcesses,
  listInstalledApps,
  listOpenWindows,
  listSpaceDocks,
  mediaControlAction,
  moveWidgetLayout,
  safeCreateFiles,
  safeSearchFiles,
  schedulePowerCountdown,
  abortPowerCountdown,
  setSystemBrightness,
  setSystemVolume,
  switchLayoutPreset,
  terminateBackgroundProcess,
  tileOpenWindows,
  toggleBluetooth,
  toggleShowDesktop,
  toggleSystemMute,
  toggleWifi,
  executePowerAction,
  widgetStorageGetAll,
  widgetStorageSet,
} from "./tauri";
import { WALLPAPER_PRESETS } from "./wallpapers";

export interface AssistantToolDefinition {
  name: string;
  label: string;
  category: "Info & Vitals" | "Desktop OS" | "MilkyShell UI";
  defaultRiskTier: ToolRiskTier;
  description: string;
  parameters: Record<string, unknown>;
}

export const ASSISTANT_TOOL_CATALOG: AssistantToolDefinition[] = [
  // --- Info & Vitals (Tier 0) ---
  {
    name: "get_time_and_date",
    label: "Time & Date",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "Get the current local date, weekday, and time.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "get_system_vitals",
    label: "CPU/RAM/VRAM Vitals",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description:
      "Read live RAM usage, NVIDIA GPU VRAM, Wi-Fi SSID, battery, volume, and brightness.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_open_windows",
    label: "List Open Windows",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "List currently open desktop windows with title and HWND.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_sticky_notes",
    label: "Search Sticky Notes",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "Search or list the user's sticky notes for context or reminders.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional search filter text" },
      },
    },
  },
  {
    name: "list_reminders",
    label: "List Reminders",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "List calendar reminders scheduled by the user.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "list_background_processes",
    label: "Background Tasks",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "List top running background processes with PID and memory MB.",
    parameters: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max items to return (default 8)" },
      },
    },
  },
  {
    name: "list_pinned_dock_apps",
    label: "Bottom Dock Apps",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "List all applications currently pinned on MilkyShell Bottom Dock.",
    parameters: { type: "object", properties: {} },
  },

  // --- Desktop OS Control (Tier 1 & Tier 2) ---
  {
    name: "open_app",
    label: "Open App / URL",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description:
      "Launch an application (.exe / name) or open a https:// URL through the Safety Gate allowlist.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description:
            "App name, executable (e.g. notepad.exe, calc.exe, wt.exe), ms-settings:, or https:// URL",
        },
      },
      required: ["target"],
    },
  },
  {
    name: "pin_app_to_bottom_dock",
    label: "Pin App to Bottom Dock",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description:
      "Pin an application to MilkyShell's Bottom Dock (auto-extracting its icon) and optionally open it right away.",
    parameters: {
      type: "object",
      properties: {
        target: {
          type: "string",
          description: "App name or executable (e.g. Calculator, mspaint.exe, Spotify)",
        },
        name: { type: "string", description: "Optional display label for dock" },
        openNow: {
          type: "boolean",
          description: "If true, also launch the app immediately after pinning",
        },
      },
      required: ["target"],
    },
  },
  {
    name: "unpin_app_from_bottom_dock",
    label: "Unpin App from Dock",
    category: "MilkyShell UI",
    defaultRiskTier: "confirm_required",
    description:
      "Remove a pinned application from MilkyShell's Bottom Dock (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "App name or target substring" },
      },
      required: ["query"],
    },
  },
  {
    name: "focus_window",
    label: "Focus Window",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Bring an open application window to the foreground by title match.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Window title or process substring" },
      },
      required: ["query"],
    },
  },
  {
    name: "tile_windows",
    label: "Auto-Tile Windows",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description:
      "Arrange open desktop windows cleanly inside MilkyShell safe bounds.",
    parameters: {
      type: "object",
      properties: {
        layout: {
          type: "string",
          enum: ["side-by-side", "grid", "focus-split", "cascade"],
        },
      },
      required: ["layout"],
    },
  },
  {
    name: "show_desktop",
    label: "Show Desktop",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Minimize or restore all open desktop windows.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "set_volume",
    label: "Set Volume",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Set Windows master speaker volume from 0 to 100.",
    parameters: {
      type: "object",
      properties: {
        percent: { type: "number", description: "Volume percentage 0..100" },
      },
      required: ["percent"],
    },
  },
  {
    name: "toggle_mute",
    label: "Toggle Mute",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Mute or unmute system audio.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "set_brightness",
    label: "Set Brightness",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Set display brightness from 0 to 100.",
    parameters: {
      type: "object",
      properties: {
        percent: { type: "number", description: "Brightness percentage 0..100" },
      },
      required: ["percent"],
    },
  },
  {
    name: "media_control",
    label: "Media Playback",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Control media playback (toggle play/pause, next, prev).",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["toggle", "next", "prev"] },
      },
      required: ["action"],
    },
  },
  {
    name: "close_window",
    label: "Close Window",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description: "Close an open desktop window (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Window title or process substring" },
      },
      required: ["query"],
    },
  },
  {
    name: "terminate_process",
    label: "End Background Process",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description: "Terminate a background process by PID or name (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        pid: { type: "number", description: "Process ID" },
        name: { type: "string", description: "Process name if PID not provided" },
      },
    },
  },
  {
    name: "toggle_wifi",
    label: "Toggle Wi-Fi",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description: "Toggle Windows Wi-Fi radio (requires confirmation).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "toggle_bluetooth",
    label: "Toggle Bluetooth",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description: "Toggle Windows Bluetooth radio (requires confirmation).",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "power_action",
    label: "PC Power Action",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description: "Lock, sleep, signout, restart, or shut down PC immediately (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["lock", "sleep", "hibernate", "signout", "restart", "shutdown"],
        },
      },
      required: ["action"],
    },
  },
  {
    name: "schedule_power_countdown",
    label: "Shutdown / Sleep Timer",
    category: "Desktop OS",
    defaultRiskTier: "confirm_required",
    description:
      "Schedule a timed Windows shutdown (shutdown -s -t), force shutdown (shutdown -s -f -t), or sleep countdown in minutes (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["shutdown", "force_shutdown", "sleep"],
        },
        minutes: {
          type: "number",
          description: "Countdown minutes (1 to 1440, default 60)",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "abort_power_countdown",
    label: "Cancel Shutdown / Sleep Timer",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Abort any active Windows shutdown or sleep timer immediately (shutdown -a).",
    parameters: { type: "object", properties: {} },
  },

  // --- MilkyShell UI Controls (Tier 1 & Tier 2) ---
  {
    name: "create_sticky_note",
    label: "Create Sticky Note",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Create a sticky note inside MilkyShell Sticky Notes Hub.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        content: { type: "string" },
        color: {
          type: "string",
          enum: ["glass", "lime", "lavender", "amber", "sky", "rose"],
        },
        pin: { type: "boolean" },
        popOut: { type: "boolean" },
      },
      required: ["title", "content"],
    },
  },
  {
    name: "update_sticky_note",
    label: "Modify Sticky Note",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description:
      "Modify an existing sticky note's title, body content, append entry, color, pin state, or pop-out floating card state.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Existing note title or ID substring" },
        newTitle: { type: "string" },
        content: { type: "string", description: "Replace note body text" },
        appendContent: { type: "string", description: "Append text as a new line entry" },
        color: {
          type: "string",
          enum: ["glass", "lime", "lavender", "amber", "sky", "rose"],
        },
        pin: { type: "boolean" },
        popOut: { type: "boolean" },
      },
      required: ["query"],
    },
  },
  {
    name: "delete_sticky_note",
    label: "Delete Sticky Note",
    category: "MilkyShell UI",
    defaultRiskTier: "confirm_required",
    description: "Delete a sticky note by title match (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Note title substring" },
      },
      required: ["query"],
    },
  },
  {
    name: "auto_arrange_notes",
    label: "Auto-Arrange Notes",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Tile all popped-out floating sticky notes neatly.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "add_calendar_reminder",
    label: "Add Calendar Event",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Add a calendar event/reminder to MilkyShell Glossy Calendar.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        dateIso: {
          type: "string",
          description: "YYYY-MM-DD, 'today', or 'tomorrow' (defaults to today)",
        },
        time: { type: "string", description: "HH:MM 24h (e.g. 14:30)" },
      },
      required: ["title"],
    },
  },
  {
    name: "update_calendar_reminder",
    label: "Modify Calendar Event",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Update title, date, or time of an existing calendar event/reminder.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Existing event title or ID substring" },
        newTitle: { type: "string" },
        dateIso: { type: "string", description: "YYYY-MM-DD, 'today', or 'tomorrow'" },
        time: { type: "string", description: "HH:MM 24h" },
      },
      required: ["query"],
    },
  },
  {
    name: "delete_calendar_reminder",
    label: "Delete Calendar Event",
    category: "MilkyShell UI",
    defaultRiskTier: "confirm_required",
    description: "Delete a calendar event/reminder by title or date (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Event title, ID, or YYYY-MM-DD" },
      },
      required: ["query"],
    },
  },
  {
    name: "add_web_shortcut",
    label: "Add Web Shortcut",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Add a website shortcut card to the Web Shortcuts panel.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        url: { type: "string" },
      },
      required: ["title", "url"],
    },
  },
  {
    name: "set_wallpaper",
    label: "Set Wallpaper Preset",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Switch MilkyShell's gradient wallpaper preset.",
    parameters: {
      type: "object",
      properties: {
        preset: {
          type: "string",
          enum: ["sonoma-prism", "sequoia-aurora", "ventura-coral", "monterey-iris"],
        },
      },
      required: ["preset"],
    },
  },
  {
    name: "set_widget_opacity",
    label: "Set Widget Opacity",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description:
      "Adjust background opacity (0-100) for all widgets or a specific widget.",
    parameters: {
      type: "object",
      properties: {
        widget: {
          type: "string",
          enum: [
            "all",
            "left-dock",
            "top-modular",
            "web-shortcuts",
            "assistant",
            "sticky-notes",
            "calendar",
            "bottom-right",
            "bottom-dock",
          ],
        },
        opacity: { type: "number", description: "0 to 100" },
      },
      required: ["opacity"],
    },
  },
  {
    name: "switch_top_widget",
    label: "Switch Top Modular Slot",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Switch the top-left widget between quick-folders, focus-timer, and mini-apps.",
    parameters: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["quick-folders", "focus-timer", "mini-apps"],
        },
      },
      required: ["mode"],
    },
  },
  {
    name: "set_assistant_mode",
    label: "Switch AI Resource Mode",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description:
      "Switch MilkyWatch AI mode: 'active' (GPU 2B), 'gaming' (0 GB VRAM / CPU), or 'idle' (unloaded).",
    parameters: {
      type: "object",
      properties: {
        mode: { type: "string", enum: ["active", "gaming", "idle"] },
      },
      required: ["mode"],
    },
  },
  {
    name: "safe_search_files",
    label: "Search Allowed Folders",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "Search files inside allowlisted Desktop/Documents/Downloads folders.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string" },
        folder: { type: "string", description: "desktop | documents | downloads or allowed path" },
      },
      required: ["query"],
    },
  },
  {
    name: "safe_create_files",
    label: "Create Append-Only File",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description:
      "Create a new text/code file (.txt/.md/.json/.html/.csv) in Desktop/Documents/Downloads without ever overwriting existing files.",
    parameters: {
      type: "object",
      properties: {
        folder: { type: "string" },
        filename: { type: "string" },
        content: { type: "string" },
      },
      required: ["filename", "content"],
    },
  },
  {
    name: "clean_old_temp_files",
    label: "Clean 24h User Temp",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Safely delete files older than 24 hours inside user %TEMP%.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "move_widget",
    label: "Move/Resize Widget Layout",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Move or show/hide a MilkyShell widget via layout.json/SQLite without touching code.",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string" },
        x: { type: "number" },
        y: { type: "number" },
        visible: { type: "boolean" },
      },
      required: ["widgetId"],
    },
  },
  {
    name: "switch_layout",
    label: "Switch Desktop Layout Preset",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Switch desktop layout preset ('default', 'focus', 'gaming').",
    parameters: {
      type: "object",
      properties: {
        preset: { type: "string", enum: ["default", "focus", "gaming"] },
      },
      required: ["preset"],
    },
  },
  {
    name: "launch_space_dock",
    label: "Open Space Dock Workspace",
    category: "Desktop OS",
    defaultRiskTier: "safe_action",
    description: "Open all websites grouped under a Space Dock workspace name.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
      },
      required: ["name"],
    },
  },
  {
    name: "widget_storage_read",
    label: "Read Smartwatch Widget Data",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "Read SQLite One-Way Data Diode widget_storage for a smartwatch widget.",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string" },
      },
    },
  },
  {
    name: "widget_storage_write",
    label: "Update Smartwatch Widget Data",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Write a key/value into a smartwatch widget's isolated SQLite widget_storage.",
    parameters: {
      type: "object",
      properties: {
        widgetId: { type: "string" },
        key: { type: "string" },
        value: {},
      },
      required: ["widgetId", "key", "value"],
    },
  },
  {
    name: "list_windows_notifications",
    label: "Read Windows Notifications",
    category: "Info & Vitals",
    defaultRiskTier: "safe_read",
    description: "Read active Windows toast notifications.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "compose_email_draft",
    label: "Draft Email in Gmail",
    category: "MilkyShell UI",
    defaultRiskTier: "confirm_required",
    description:
      "Prepare a new email draft (recipient, subject, body) and open pre-filled Gmail Compose for final user review & sending (requires confirmation).",
    parameters: {
      type: "object",
      properties: {
        to: { type: "string", description: "Recipient email or empty string" },
        subject: { type: "string", description: "Email subject line" },
        body: { type: "string", description: "Draft email message body" },
      },
      required: ["subject", "body"],
    },
  },
];

export function buildOllamaToolsPayload(): unknown[] {
  return ASSISTANT_TOOL_CATALOG.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
}

export function buildSystemContextPrompt(
  config: AssistantConfig,
  shellState: ShellState,
  runtimeStatus: AssistantRuntimeStatus | null
): string {
  const now = new Date();
  const isoLocal = formatLocalIsoDateFromDate(now);
  const fullLocal = now.toLocaleString("en-US", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
  const weekdayLong = now.toLocaleDateString("en-US", { weekday: "long" });
  const hw = runtimeStatus?.hardware;
  const hwLine = hw
    ? `RAM ${Math.round(hw.ramUsedMb / 1024)}/${Math.round(hw.ramTotalMb / 1024)}GB, GPU ${hw.gpuName} (${hw.vramUsedMb}/${hw.vramTotalMb}MB VRAM)`
    : "Hardware telemetry live via tools";

  return [
    config.customSystemPrompt,
    `Current Local DateTime: ${fullLocal} (ISO Date: ${isoLocal}, Weekday: ${weekdayLong}). Always treat THIS as today's real date and ignore any older dates from earlier messages.`,
    `Mode: ${config.mode} | Wallpaper: ${shellState.wallpaperPreset} | Global Opacity: ${shellState.globalWidgetOpacity}%.`,
    `Notes: ${shellState.notes.length}, Reminders: ${shellState.reminders.length}, Web Shortcuts: ${shellState.httpShortcuts.length}.`,
    `System: ${hwLine}.`,
    "Rules: Reply briefly (1-3 short sentences max) suitable for a compact smartwatch widget. Prefer calling a tool when asked for live info or desktop/UI changes. Never fabricate hardware numbers or claim an action succeeded without calling its tool.",
  ].join("\n");
}

const FRIENDLY_APP_MAP: Record<string, string> = {
  calculator: "calc.exe",
  calc: "calc.exe",
  notepad: "notepad.exe",
  explorer: "explorer.exe",
  "file explorer": "explorer.exe",
  files: "explorer.exe",
  terminal: "wt.exe",
  "windows terminal": "wt.exe",
  cmd: "cmd.exe",
  "command prompt": "cmd.exe",
  edge: "msedge.exe",
  "microsoft edge": "msedge.exe",
  browser: "msedge.exe",
  chrome: "chrome.exe",
  "task manager": "taskmgr.exe",
  taskmgr: "taskmgr.exe",
  paint: "mspaint.exe",
  "control panel": "control.exe",
  settings: "ms-settings:",
  "snipping tool": "ms-screenclip:",
  snip: "ms-screenclip:",
  desktop: "shell:desktop",
  downloads: "shell:downloads",
  documents: "shell:personal",
};

export function canonicalizeOpenAppTarget(
  rawTarget: string,
  shellState: ShellState
): string {
  const clean = rawTarget.trim();
  const lower = clean.toLowerCase();
  if (FRIENDLY_APP_MAP[lower]) {
    return FRIENDLY_APP_MAP[lower];
  }
  const webHit = shellState.httpShortcuts.find(
    (s) => s.title.toLowerCase() === lower
  );
  if (webHit) return webHit.url;

  const dockHit = [
    ...shellState.pinnedApps,
    ...shellState.leftDockApps,
    ...shellState.miniDockApps,
    ...shellState.bottomRightApps,
  ].find((a) => a.name.toLowerCase() === lower);
  if (dockHit) return dockHit.target;

  return clean;
}

export interface AssistantExecutionContext {
  shellState: ShellState;
  assistantConfig: AssistantConfig;
  runtimeStatus: AssistantRuntimeStatus | null;
  mutateShellState: (updater: (prev: ShellState) => ShellState) => void;
  setAssistantMode: (mode: AssistantMode) => Promise<void>;
  selectWidgetForTransparency: (widget: TransparencyWidgetId) => void;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  summary: string;
  data?: unknown;
}

function formatLocalIsoDate(d: Date): string {
  return formatLocalIsoDateFromDate(d);
}

const WEEKDAY_NAMES = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];

export function normalizeDateIsoInput(rawDate?: unknown): string {
  const s = String(rawDate ?? "").trim();
  const lower = s.toLowerCase();
  const now = new Date();
  if (!lower || lower === "today") {
    return formatLocalIsoDate(now);
  }
  if (lower === "tomorrow") {
    const tom = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return formatLocalIsoDate(tom);
  }
  if (lower === "yesterday") {
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return formatLocalIsoDate(yest);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return s;
  }
  const cleanWd = lower.replace(/^next\s+/, "");
  const wdIdx = WEEKDAY_NAMES.indexOf(cleanWd);
  if (wdIdx !== -1) {
    let delta = (wdIdx - now.getDay() + 7) % 7;
    if (delta === 0) delta = 7;
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
    return formatLocalIsoDate(nextDay);
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return formatLocalIsoDate(parsed);
  }
  return formatLocalIsoDate(now);
}

export function stripWakeWordPrefix(raw: string, configuredWakeWord?: string): string {
  let text = raw.trim();
  const candidates = [
    configuredWakeWord?.trim(),
    "wake up milky",
    "wake up milki",
    "wake up milk",
    "wake up daddy",
    "wake up daddy's",
  ].filter((x): x is string => Boolean(x && x.length > 0));

  let matchedSpecific = false;
  for (const phrase of candidates) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`^(?:(?:hey|ok|okay)\\s+)?${escaped}[\\s,.:;!?-]*`, "i");
    if (re.test(text)) {
      text = text.replace(re, "").trim();
      matchedSpecific = true;
      break;
    }
  }
  if (!matchedSpecific) {
    const dynamicWake = /^(?:(?:hey|ok|okay)\s+)?(?:wake\s+(?:up|u|you)|wakeup)\s+\S+[\s,.:;!?-]*/i;
    if (dynamicWake.test(text)) {
      text = text.replace(dynamicWake, "").trim();
    }
  }
  text = text.replace(/(?:[,\s]+(?:full\s*stop|dot)[.!?,]*)$/i, "").trim();
  return text;
}

export function isAuthoritativeDateTimeQuestion(rawInput: string): boolean {
  const lower = rawInput.trim().toLowerCase();
  if (!lower) return false;
  if (/\b(remind|reminder|event|meeting|schedule|note|create|add|edit|modify|delete|remove|open|pin)\b/.test(lower)) {
    return false;
  }
  return (
    /^(what(?:'s| is)?\s+(?:the\s+)?(?:current\s+)?(?:today(?:'s)?\s+)?(?:date(?:\s+and\s+time)?|time(?:\s+and\s+date)?|day(?:\s+is\s+(?:it|today))?))\??$/.test(
      lower
    ) ||
    /\b(what time is it|what is the time|what's the time|current time|time right now|what is today's date|what's today's date|what date is it|what is the date|what's the date|what day is it|what day is today|read(?:\s+the)?\s+date(?:\s+and\s+time)?|read(?:\s+the)?\s+time|tell me(?:\s+the)?\s+date(?:\s+and\s+time)?|tell me(?:\s+the)?\s+time|date and time|time and date|date today|today's date)\b/.test(
      lower
    )
  );
}

function clampPct(n: unknown, fallback = 50): number {
  const val = Number(n);
  if (!Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(100, Math.round(val)));
}

export async function executeApprovedTool(
  toolName: string,
  args: Record<string, unknown>,
  ctx: AssistantExecutionContext
): Promise<ToolExecutionOutcome> {
  switch (toolName) {
    case "get_time_and_date": {
      const dt = await getLocalDateTime();
      return { ok: true, summary: dt.spokenSummary, data: dt };
    }

    case "get_system_vitals": {
      const [hw, sys] = await Promise.all([getHardwareVitals(), getSystemStatus()]);
      const summary = `RAM ${(hw.ramUsedMb / 1024).toFixed(1)}/${(hw.ramTotalMb / 1024).toFixed(1)}GB · VRAM ${hw.vramUsedMb}/${hw.vramTotalMb}MB (${hw.gpuUtilPct}% GPU) · Vol ${sys.volumePercent}% · Bright ${sys.brightnessPercent}% · Wi-Fi ${sys.wifiSsid || sys.connectionType}`;
      return { ok: true, summary, data: { hw, sys } };
    }

    case "list_open_windows": {
      const wins = await listOpenWindows();
      const top = wins.slice(0, 8).map((w) => ({
        hwnd: w.hwnd,
        title: w.title,
        processName: w.processName,
        isMinimized: w.isMinimized,
      }));
      return {
        ok: true,
        summary:
          top.length === 0
            ? "No open desktop windows"
            : `${wins.length} open: ${top.slice(0, 3).map((w) => w.processName.replace(/\.exe$/i, "")).join(", ")}`,
        data: top,
      };
    }

    case "list_sticky_notes": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const matched = ctx.shellState.notes.filter(
        (n) =>
          !q ||
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q)
      );
      return {
        ok: true,
        summary: `${matched.length} note(s) matched`,
        data: matched.slice(0, 10).map((n) => ({
          id: n.id,
          title: n.title,
          content: n.content.slice(0, 160),
          pinned: n.isPinned,
        })),
      };
    }

    case "list_reminders": {
      const items = ctx.shellState.reminders;
      return {
        ok: true,
        summary: `${items.length} reminder(s)`,
        data: items,
      };
    }

    case "list_background_processes": {
      const procs = await listBackgroundProcesses();
      const limit = Math.max(1, Math.min(20, Number(args.limit ?? 8) || 8));
      const slice = procs.slice(0, limit).map((p) => ({
        pid: p.pid,
        name: p.name,
        memoryMb: p.memoryMb,
      }));
      return {
        ok: true,
        summary: `Top ${slice.length}: ${slice.slice(0, 3).map((p) => `${p.name} (${p.memoryMb}MB)`).join(", ")}`,
        data: slice,
      };
    }

    case "list_installed_apps": {
      const apps = await listInstalledApps();
      return {
        ok: true,
        summary: `${apps.length} installed apps indexed`,
        data: apps.slice(0, 16).map((a) => ({ name: a.name, target: a.target })),
      };
    }

    case "list_pinned_dock_apps": {
      const pinned = ctx.shellState.pinnedApps;
      return {
        ok: true,
        summary:
          pinned.length === 0
            ? "Bottom Dock has no pinned apps"
            : `${pinned.length} pinned: ${pinned.map((p) => p.name).join(", ")}`,
        data: pinned.map((p) => ({ id: p.id, name: p.name, target: p.target })),
      };
    }

    case "open_app": {
      const raw = String(args.target ?? "").trim();
      if (!raw) return { ok: false, summary: "Missing target app or URL" };
      let target = canonicalizeOpenAppTarget(raw, ctx.shellState);
      if (target === raw && !raw.includes(".") && !raw.includes(":")) {
        const installed = await listInstalledApps();
        const found = installed.find((a) =>
          a.name.toLowerCase().includes(raw.toLowerCase())
        );
        if (found) target = found.target;
      }
      await launchTarget(target);
      return { ok: true, summary: `Launched ${target}` };
    }

    case "pin_app_to_bottom_dock": {
      const raw = String(args.target ?? "").trim();
      if (!raw) return { ok: false, summary: "Missing app target or name" };
      const openNow = Boolean(args.openNow ?? false);
      const canonical = canonicalizeOpenAppTarget(raw, ctx.shellState);
      const qLower = raw.toLowerCase();

      const installed = await listInstalledApps();
      const installedHit = installed.find(
        (a) =>
          a.target.toLowerCase() === canonical.toLowerCase() ||
          a.name.toLowerCase() === qLower ||
          a.name.toLowerCase().includes(qLower)
      );

      const resolvedTarget = installedHit?.target ?? canonical;
      const baseStem =
        resolvedTarget
          .split(/[\\/]/)
          .pop()
          ?.replace(/\.(exe|lnk)$/i, "") || raw;
      const displayName =
        (typeof args.name === "string" && args.name.trim()) ||
        installedHit?.name ||
        baseStem.charAt(0).toUpperCase() + baseStem.slice(1);

      const iconDataUrl =
        installedHit?.iconDataUrl ??
        (await extractExeIcon(resolvedTarget).catch(() => null));

      const normTarget = resolvedTarget.toLowerCase();
      const alreadyPinned = ctx.shellState.pinnedApps.find(
        (p) =>
          p.target.toLowerCase() === normTarget ||
          p.name.toLowerCase() === displayName.toLowerCase()
      );

      if (!alreadyPinned) {
        const fallbackIcon = resolvedTarget.toLowerCase().includes("calc")
          ? "calculator"
          : resolvedTarget.toLowerCase().includes("paint")
            ? "palette"
            : resolvedTarget.toLowerCase().includes("notepad")
              ? "notepad"
              : resolvedTarget.toLowerCase().includes("wt") ||
                  resolvedTarget.toLowerCase().includes("cmd")
                ? "terminal"
                : resolvedTarget.toLowerCase().includes("edge") ||
                    resolvedTarget.toLowerCase().includes("chrome")
                  ? "browser"
                  : "app";

        ctx.mutateShellState((prev) => ({
          ...prev,
          pinnedApps: [
            ...prev.pinnedApps,
            {
              id: `pin-ai-${Date.now()}`,
              name: displayName,
              target: resolvedTarget,
              iconDataUrl,
              fallbackIcon,
            },
          ],
        }));
      }

      if (openNow) {
        await launchTarget(resolvedTarget);
      }

      const verb = alreadyPinned
        ? `Already pinned '${alreadyPinned.name}'`
        : `Pinned '${displayName}' to Bottom Dock`;
      return {
        ok: true,
        summary: openNow ? `${verb} & opened` : verb,
      };
    }

    case "unpin_app_from_bottom_dock": {
      const q = String(args.query ?? "").trim().toLowerCase();
      if (!q) return { ok: false, summary: "Need pinned app name or target" };
      const hit = ctx.shellState.pinnedApps.find(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.target.toLowerCase().includes(q)
      );
      if (!hit) {
        return { ok: false, summary: `No Bottom Dock pin matched '${q}'` };
      }
      ctx.mutateShellState((prev) => ({
        ...prev,
        pinnedApps: prev.pinnedApps.filter((p) => p.id !== hit.id),
      }));
      return { ok: true, summary: `Unpinned '${hit.name}' from Bottom Dock` };
    }

    case "focus_window": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const wins = await listOpenWindows();
      const hit = wins.find(
        (w) =>
          w.title.toLowerCase().includes(q) ||
          w.processName.toLowerCase().includes(q)
      );
      if (!hit) return { ok: false, summary: `No window matched '${q}'` };
      await focusWindowStrict(hit.hwnd);
      return { ok: true, summary: `Focused '${hit.title}'` };
    }

    case "tile_windows": {
      const rawLayout = String(args.layout ?? "side-by-side").toLowerCase();
      const layout: TileLayout =
        rawLayout === "grid" ||
        rawLayout === "focus-split" ||
        rawLayout === "cascade"
          ? rawLayout
          : "side-by-side";
      const count = await tileOpenWindows(layout);
      return {
        ok: true,
        summary: `Tiled ${count} window(s) in ${layout} layout`,
      };
    }

    case "show_desktop": {
      const shown = await toggleShowDesktop();
      return {
        ok: true,
        summary: shown ? "Desktop shown (minimized windows)" : "Restored windows",
      };
    }

    case "close_window": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const wins = await listOpenWindows();
      const hit = wins.find(
        (w) =>
          w.title.toLowerCase().includes(q) ||
          w.processName.toLowerCase().includes(q)
      );
      if (!hit) return { ok: false, summary: `No window matched '${q}'` };
      await closeWindowByHwnd(hit.hwnd);
      return { ok: true, summary: `Closed '${hit.title}'` };
    }

    case "set_volume": {
      const pct = clampPct(args.percent, 50);
      const actual = await setSystemVolume(pct);
      return { ok: true, summary: `Volume set to ${actual}%` };
    }

    case "toggle_mute": {
      const muted = await toggleSystemMute();
      return { ok: true, summary: muted ? "Audio muted" : "Audio unmuted" };
    }

    case "set_brightness": {
      const pct = clampPct(args.percent, 75);
      const actual = await setSystemBrightness(pct);
      return { ok: true, summary: `Brightness set to ${actual}%` };
    }

    case "media_control": {
      const actionRaw = String(args.action ?? "toggle").toLowerCase();
      const action =
        actionRaw === "next" || actionRaw === "prev" ? actionRaw : "toggle";
      await mediaControlAction(action);
      return { ok: true, summary: `Media ${action} sent` };
    }

    case "toggle_wifi": {
      const enabled = await toggleWifi();
      return { ok: true, summary: enabled ? "Wi-Fi turned ON" : "Wi-Fi turned OFF" };
    }

    case "toggle_bluetooth": {
      const enabled = await toggleBluetooth();
      return {
        ok: true,
        summary: enabled ? "Bluetooth turned ON" : "Bluetooth turned OFF",
      };
    }

    case "terminate_process": {
      let pid = Number(args.pid);
      if (!Number.isFinite(pid) || pid <= 0) {
        const name = String(args.name ?? "").trim().toLowerCase();
        if (!name) return { ok: false, summary: "Need pid or process name" };
        const procs = await listBackgroundProcesses();
        const found = procs.find((p) => p.name.toLowerCase().includes(name));
        if (!found) return { ok: false, summary: `Process '${name}' not found` };
        pid = found.pid;
      }
      await terminateBackgroundProcess(pid);
      return { ok: true, summary: `Ended process PID ${pid}` };
    }

    case "power_action": {
      const raw = String(args.action ?? "lock").toLowerCase();
      const allowed: PowerAction[] = [
        "lock",
        "sleep",
        "hibernate",
        "signout",
        "restart",
        "shutdown",
      ];
      if (!allowed.includes(raw as PowerAction)) {
        return { ok: false, summary: `Unsupported power action '${raw}'` };
      }
      await executePowerAction(raw as PowerAction);
      return { ok: true, summary: `Executed power action: ${raw}` };
    }

    case "schedule_power_countdown": {
      const act = String(args.action ?? "shutdown").toLowerCase();
      const mins = Math.max(1, Math.min(1440, Math.round(Number(args.minutes ?? 60) || 60)));
      const seconds = mins * 60;
      const force = act === "force_shutdown";
      const kind: "shutdown" | "sleep" = act === "sleep" ? "sleep" : "shutdown";
      const status = await schedulePowerCountdown(kind, seconds, force);
      return {
        ok: true,
        summary: `Scheduled ${status.commandPreview} (${mins} min)`,
        data: status,
      };
    }

    case "abort_power_countdown": {
      const status = await abortPowerCountdown();
      return {
        ok: true,
        summary: "Aborted scheduled shutdown/sleep countdown (shutdown -a)",
        data: status,
      };
    }

    case "create_sticky_note": {
      const title = String(args.title ?? "AI Note").trim() || "AI Note";
      const content = String(args.content ?? "").trim();
      const validColors: StickyNoteColor[] = [
        "glass",
        "lime",
        "lavender",
        "amber",
        "sky",
        "rose",
      ];
      const colorRaw = String(args.color ?? "sky").toLowerCase() as StickyNoteColor;
      const color = validColors.includes(colorRaw) ? colorRaw : "sky";
      const isPinned = Boolean(args.pin ?? true);
      const isPoppedOut = Boolean(args.popOut ?? false);

      ctx.mutateShellState((prev) => {
        const maxZ = prev.notes.reduce((m, n) => Math.max(m, n.zIndex), 0);
        const bounds = getDesktopSafeBounds();
        const cat =
          prev.noteCategories.find((c) => !c.isSystem)?.id ??
          prev.noteCategories[0]?.id ??
          "work";
        const newNote = {
          id: `note-${Date.now()}`,
          categoryId: cat,
          title,
          content,
          color,
          isPinned,
          isPoppedOut,
          x: Math.round(bounds.left + 90),
          y: Math.round(bounds.top + 60),
          width: 280,
          height: 220,
          zIndex: maxZ + 1,
          updatedAt: Date.now(),
        };
        return {
          ...prev,
          notes: [newNote, ...prev.notes],
          alwaysOnNoteId: isPinned ? newNote.id : prev.alwaysOnNoteId,
        };
      });
      return { ok: true, summary: `Created note '${title}'` };
    }

    case "update_sticky_note": {
      const q = String(args.query ?? "").trim().toLowerCase();
      if (!q) return { ok: false, summary: "Need note title or ID to modify" };
      const match = ctx.shellState.notes.find(
        (n) =>
          n.id.toLowerCase() === q || n.title.toLowerCase().includes(q)
      );
      if (!match) return { ok: false, summary: `No sticky note matched '${q}'` };

      const validColors: StickyNoteColor[] = [
        "glass",
        "lime",
        "lavender",
        "amber",
        "sky",
        "rose",
      ];
      const nextColorRaw = args.color
        ? (String(args.color).toLowerCase() as StickyNoteColor)
        : undefined;
      const nextColor =
        nextColorRaw && validColors.includes(nextColorRaw)
          ? nextColorRaw
          : undefined;

      const append =
        typeof args.appendContent === "string" ? args.appendContent.trim() : "";
      const nextContent =
        typeof args.content === "string"
          ? args.content
          : append
            ? match.content.trim()
              ? `${match.content.trimEnd()}\n${append}`
              : append
            : match.content;

      const nextTitle =
        typeof args.newTitle === "string" && args.newTitle.trim()
          ? args.newTitle.trim()
          : match.title;
      const nextPin =
        typeof args.pin === "boolean" ? args.pin : match.isPinned;
      const nextPop =
        typeof args.popOut === "boolean" ? args.popOut : match.isPoppedOut;

      ctx.mutateShellState((prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === match.id
            ? {
                ...n,
                title: nextTitle,
                content: nextContent,
                color: nextColor ?? n.color,
                isPinned: nextPin,
                isPoppedOut: nextPop,
                updatedAt: Date.now(),
              }
            : n
        ),
        alwaysOnNoteId:
          typeof args.pin === "boolean" && nextPin
            ? match.id
            : prev.alwaysOnNoteId,
      }));
      return { ok: true, summary: `Updated note '${nextTitle}'` };
    }

    case "delete_sticky_note": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const match = ctx.shellState.notes.find(
        (n) =>
          n.id.toLowerCase() === q || n.title.toLowerCase().includes(q)
      );
      if (!match) return { ok: false, summary: `No sticky note matched '${q}'` };
      ctx.mutateShellState((prev) => {
        const remaining = prev.notes.filter((n) => n.id !== match.id);
        return {
          ...prev,
          notes: remaining,
          alwaysOnNoteId:
            prev.alwaysOnNoteId === match.id
              ? (remaining[0]?.id ?? null)
              : prev.alwaysOnNoteId,
        };
      });
      return { ok: true, summary: `Deleted note '${match.title}'` };
    }

    case "auto_arrange_notes": {
      const popped = ctx.shellState.notes.filter((n) => n.isPoppedOut);
      if (popped.length === 0) {
        return { ok: true, summary: "No popped-out notes to arrange" };
      }
      ctx.mutateShellState((prev) => {
        const bounds = getDesktopSafeBounds();
        const cols = Math.min(3, Math.max(1, popped.length));
        const nextNotes = prev.notes.map((n) => {
          if (!n.isPoppedOut) return n;
          const idx = popped.findIndex((p) => p.id === n.id);
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          return {
            ...n,
            x: Math.round(bounds.left + 40 + col * 296),
            y: Math.round(bounds.top + 40 + row * 236),
          };
        });
        return { ...prev, notes: nextNotes };
      });
      return { ok: true, summary: `Arranged ${popped.length} floating note(s)` };
    }

    case "add_calendar_reminder": {
      const title = String(args.title ?? "Reminder").trim() || "Reminder";
      const dateIso = normalizeDateIsoInput(args.dateIso);
      const time = String(args.time ?? "09:00").trim() || "09:00";
      ctx.mutateShellState((prev) => ({
        ...prev,
        reminders: [
          ...prev.reminders,
          { id: `rem-${Date.now()}`, dateIso, time, title },
        ],
      }));
      return { ok: true, summary: `Event '${title}' added (${dateIso} ${time})` };
    }

    case "update_calendar_reminder": {
      const q = String(args.query ?? "").trim().toLowerCase();
      if (!q) return { ok: false, summary: "Need calendar event title or ID" };
      const match = ctx.shellState.reminders.find(
        (r) =>
          r.id.toLowerCase() === q ||
          r.title.toLowerCase().includes(q) ||
          r.dateIso === q
      );
      if (!match) {
        return { ok: false, summary: `No calendar event matched '${q}'` };
      }
      const nextTitle =
        typeof args.newTitle === "string" && args.newTitle.trim()
          ? args.newTitle.trim()
          : match.title;
      const nextDate = args.dateIso
        ? normalizeDateIsoInput(args.dateIso)
        : match.dateIso;
      const nextTime =
        typeof args.time === "string" && args.time.trim()
          ? args.time.trim()
          : match.time;

      ctx.mutateShellState((prev) => ({
        ...prev,
        reminders: prev.reminders.map((r) =>
          r.id === match.id
            ? { ...r, title: nextTitle, dateIso: nextDate, time: nextTime }
            : r
        ),
      }));
      return {
        ok: true,
        summary: `Updated event '${nextTitle}' (${nextDate} ${nextTime})`,
      };
    }

    case "delete_calendar_reminder": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const match = ctx.shellState.reminders.find(
        (r) =>
          r.id.toLowerCase() === q ||
          r.title.toLowerCase().includes(q) ||
          r.dateIso === q
      );
      if (!match) {
        return { ok: false, summary: `No calendar event matched '${q}'` };
      }
      ctx.mutateShellState((prev) => ({
        ...prev,
        reminders: prev.reminders.filter((r) => r.id !== match.id),
      }));
      return { ok: true, summary: `Deleted event '${match.title}'` };
    }

    case "add_web_shortcut": {
      const title = String(args.title ?? "Shortcut").trim();
      let url = String(args.url ?? "").trim();
      if (!url) return { ok: false, summary: "Missing URL" };
      if (!url.startsWith("http://") && !url.startsWith("https://")) {
        url = `https://${url}`;
      }
      ctx.mutateShellState((prev) => ({
        ...prev,
        httpShortcuts: [
          ...prev.httpShortcuts,
          {
            id: `web-${Date.now()}`,
            title: title || url,
            url,
            accentColor: "#38bdf8",
          },
        ],
      }));
      return { ok: true, summary: `Added shortcut '${title || url}'` };
    }

    case "set_wallpaper": {
      const raw = String(args.preset ?? "sonoma-prism").toLowerCase();
      const matched =
        WALLPAPER_PRESETS.find(
          (p) => p.id === raw || p.name.toLowerCase().includes(raw)
        ) ?? WALLPAPER_PRESETS[0];
      ctx.mutateShellState((prev) => ({
        ...prev,
        wallpaperMode: "preset",
        wallpaperPreset: matched.id,
      }));
      return { ok: true, summary: `Wallpaper set to ${matched.name}` };
    }

    case "set_widget_opacity": {
      const opacity = clampPct(args.opacity, 85);
      const widgetRaw = String(args.widget ?? "all").toLowerCase();
      const validWidgets: WidgetKey[] = [
        "left-dock",
        "top-modular",
        "web-shortcuts",
        "assistant",
        "sticky-notes",
        "calendar",
        "bottom-right",
        "bottom-dock",
      ];
      if (widgetRaw === "all") {
        ctx.selectWidgetForTransparency("all");
        ctx.mutateShellState((prev) => ({
          ...prev,
          globalWidgetOpacity: opacity,
          widgetOpacities: {},
        }));
        return { ok: true, summary: `All widget opacities set to ${opacity}%` };
      }
      const key =
        validWidgets.find((w) => w === widgetRaw || w.includes(widgetRaw)) ??
        "assistant";
      ctx.selectWidgetForTransparency(key);
      ctx.mutateShellState((prev) => ({
        ...prev,
        widgetOpacities: { ...prev.widgetOpacities, [key]: opacity },
      }));
      return { ok: true, summary: `${key} opacity set to ${opacity}%` };
    }

    case "switch_top_widget": {
      const raw = String(args.mode ?? "quick-folders").toLowerCase();
      const mode: TopSlotMode =
        raw === "focus-timer" || raw === "mini-apps" ? raw : "quick-folders";
      ctx.mutateShellState((prev) => ({ ...prev, topSlotMode: mode }));
      return { ok: true, summary: `Top widget switched to ${mode}` };
    }

    case "set_assistant_mode": {
      const raw = String(args.mode ?? "active").toLowerCase();
      const mode: AssistantMode =
        raw === "gaming" || raw === "idle" ? raw : "active";
      await ctx.setAssistantMode(mode);
      return { ok: true, summary: `AI mode set to ${mode.toUpperCase()}` };
    }

    case "safe_search_files": {
      const q = String(args.query ?? "").trim();
      const folder = args.folder ? String(args.folder) : undefined;
      const hits = await safeSearchFiles(
        q,
        folder,
        ctx.assistantConfig.allowlistedDirectories ?? [],
        15
      );
      return {
        ok: true,
        summary:
          hits.length === 0
            ? `No files matched '${q}' in allowlisted folders.`
            : `Found ${hits.length} file(s): ${hits
                .slice(0, 5)
                .map((h) => h.name)
                .join(", ")}`,
        data: hits,
      };
    }

    case "safe_create_files": {
      const folder = String(args.folder ?? "Desktop");
      const filename = String(args.filename ?? `note_${Date.now()}.txt`);
      const content = String(args.content ?? "");
      const res = await safeCreateFiles(
        [{ folder, filename, content }],
        ctx.assistantConfig.allowlistedDirectories ?? []
      );
      return {
        ok: true,
        summary: `Created safely (no overwrite): ${res.createdPaths.join(", ")}`,
        data: res,
      };
    }

    case "clean_old_temp_files": {
      const res = await cleanOldTempFiles();
      return {
        ok: true,
        summary: `Cleaned ${res.filesDeleted} file(s) (${res.bytesFreedMb} MB freed, ${res.skippedLockedCount} locked skipped)`,
        data: res,
      };
    }

    case "move_widget": {
      const widgetId = String(args.widgetId ?? "smartwatch-dock");
      await moveWidgetLayout({
        widgetId,
        x: typeof args.x === "number" ? args.x : undefined,
        y: typeof args.y === "number" ? args.y : undefined,
        visible: typeof args.visible === "boolean" ? args.visible : undefined,
      });
      return { ok: true, summary: `Updated layout for '${widgetId}' via layout.json` };
    }

    case "switch_layout": {
      const preset = String(args.preset ?? "default");
      await switchLayoutPreset(preset);
      return { ok: true, summary: `Switched desktop layout preset to '${preset}'` };
    }

    case "launch_space_dock": {
      const q = String(args.name ?? "").trim().toLowerCase();
      const spaces = await listSpaceDocks();
      const match =
        spaces.find((s) => s.name.toLowerCase().includes(q)) ?? spaces[0];
      if (!match) {
        return { ok: false, summary: "No Space Dock workspace found" };
      }
      for (const site of match.sites) {
        await launchTarget(site.url);
      }
      return {
        ok: true,
        summary: `Opened '${match.name}' workspace (${match.sites.length} site(s))`,
      };
    }

    case "widget_storage_read": {
      const wid = args.widgetId ? String(args.widgetId) : undefined;
      const store = await widgetStorageGetAll(wid);
      return {
        ok: true,
        summary: `Read widget storage (${Object.keys(store).length} widget bucket(s))`,
        data: store,
      };
    }

    case "widget_storage_write": {
      const wid = String(args.widgetId ?? "");
      const key = String(args.key ?? "state");
      if (!wid) return { ok: false, summary: "Missing widgetId" };
      await widgetStorageSet(wid, key, args.value ?? {});
      return { ok: true, summary: `Updated widget '${wid}' storage key '${key}'` };
    }

    case "list_windows_notifications": {
      const snap = await getWindowsNotifications(false);
      return {
        ok: true,
        summary:
          snap.items.length === 0
            ? `No active notifications (access: ${snap.accessStatus})`
            : `${snap.items.length} notification(s): ${snap.items
                .slice(0, 3)
                .map((n) => `${n.appName}: ${n.title}`)
                .join(" | ")}`,
        data: snap.items,
      };
    }

    case "compose_email_draft": {
      const to = String(args.to ?? "").trim();
      const subject = String(args.subject ?? "Draft from MilkyShell").trim();
      const body = String(args.body ?? "").trim();
      const params = new URLSearchParams({ view: "cm", fs: "1" });
      if (to) params.set("to", to);
      if (subject) params.set("su", subject);
      if (body) params.set("body", body);
      await launchTarget(`https://mail.google.com/mail/?${params.toString()}`);
      return {
        ok: true,
        summary: `Opened Gmail draft${to ? ` to ${to}` : ""}: "${subject}"`,
      };
    }

    default:
      return { ok: false, summary: `Unknown tool '${toolName}'` };
  }
}

export interface DirectToolPlan {
  toolName: string;
  arguments: Record<string, unknown>;
}

/**
 * Deterministic slash (`/cmd`) and obvious single-intent command parser.
 * Allows instant desktop & UI control via Safety Gate even before Ollama is pulled,
 * and powers zero-latency slash shortcuts when Ollama is loaded.
 */
export function tryParseDirectToolPlan(
  rawInput: string,
  allowNaturalFallback: boolean
): DirectToolPlan | null {
  const input = rawInput.trim();
  if (!input) return null;
  const lower = input.toLowerCase();

  // Explicit slash commands always run through direct router
  if (lower.startsWith("/")) {
    const [cmd, ...restParts] = input.slice(1).trim().split(/\s+/);
    const argStr = restParts.join(" ").trim();
    const lc = (cmd ?? "").toLowerCase();

    if (lc === "vitals" || lc === "status" || lc === "ram") {
      return { toolName: "get_system_vitals", arguments: {} };
    }
    if (lc === "time" || lc === "date") {
      return { toolName: "get_time_and_date", arguments: {} };
    }
    if (lc === "windows" || lc === "list") {
      return { toolName: "list_open_windows", arguments: {} };
    }
    if (lc === "tile") {
      return {
        toolName: "tile_windows",
        arguments: { layout: argStr || "side-by-side" },
      };
    }
    if (lc === "vol" || lc === "volume") {
      return {
        toolName: "set_volume",
        arguments: { percent: Number(argStr) || 50 },
      };
    }
    if (lc === "mute") {
      return { toolName: "toggle_mute", arguments: {} };
    }
    if (lc === "bright" || lc === "brightness") {
      return {
        toolName: "set_brightness",
        arguments: { percent: Number(argStr) || 75 },
      };
    }
    if (lc === "open" && argStr) {
      return { toolName: "open_app", arguments: { target: argStr } };
    }
    if (lc === "focus" && argStr) {
      return { toolName: "focus_window", arguments: { query: argStr } };
    }
    if (lc === "close" && argStr) {
      return { toolName: "close_window", arguments: { query: argStr } };
    }
    if (lc === "mode" && argStr) {
      return { toolName: "set_assistant_mode", arguments: { mode: argStr } };
    }
    if (lc === "wallpaper" && argStr) {
      return { toolName: "set_wallpaper", arguments: { preset: argStr } };
    }
    if (lc === "opacity" && argStr) {
      const parts = argStr.split(/\s+/);
      if (parts.length >= 2) {
        return {
          toolName: "set_widget_opacity",
          arguments: { widget: parts[0], opacity: Number(parts[1]) || 80 },
        };
      }
      return {
        toolName: "set_widget_opacity",
        arguments: { widget: "all", opacity: Number(parts[0]) || 80 },
      };
    }
    if (lc === "note" && argStr) {
      const [title, ...body] = argStr.split("|");
      const normalizedBody = body.join("|").replace(/\\n/g, "\n").trim();
      return {
        toolName: "create_sticky_note",
        arguments: {
          title: (title ?? "Quick Note").trim(),
          content: normalizedBody || (title ?? "").trim(),
          pin: true,
        },
      };
    }
    if (lc === "editnote" && argStr) {
      const [query, ...body] = argStr.split("|");
      const text = body.join("|").trim();
      const isAppend = text.startsWith("+");
      return {
        toolName: "update_sticky_note",
        arguments: {
          query: (query ?? "").trim(),
          ...(isAppend
            ? { appendContent: text.slice(1).trim() }
            : { content: text }),
        },
      };
    }
    if (lc === "delnote" && argStr) {
      return {
        toolName: "delete_sticky_note",
        arguments: { query: argStr },
      };
    }
    if (lc === "remind" && argStr) {
      const [title, datePart, timePart] = argStr.split("|").map((s) => s.trim());
      return {
        toolName: "add_calendar_reminder",
        arguments: {
          title: title || argStr,
          ...(datePart ? { dateIso: datePart } : {}),
          ...(timePart ? { time: timePart } : {}),
        },
      };
    }
    if (lc === "editremind" && argStr) {
      const [query, newTitle, datePart, timePart] = argStr
        .split("|")
        .map((s) => s.trim());
      return {
        toolName: "update_calendar_reminder",
        arguments: {
          query: query || "",
          ...(newTitle ? { newTitle } : {}),
          ...(datePart ? { dateIso: datePart } : {}),
          ...(timePart ? { time: timePart } : {}),
        },
      };
    }
    if (lc === "delremind" && argStr) {
      return {
        toolName: "delete_calendar_reminder",
        arguments: { query: argStr },
      };
    }
    if (lc === "dock") {
      return { toolName: "list_pinned_dock_apps", arguments: {} };
    }
    if (lc === "pin" && argStr) {
      return {
        toolName: "pin_app_to_bottom_dock",
        arguments: { target: argStr, openNow: false },
      };
    }
    if (lc === "openpin" && argStr) {
      return {
        toolName: "pin_app_to_bottom_dock",
        arguments: { target: argStr, openNow: true },
      };
    }
    if (lc === "unpin" && argStr) {
      return {
        toolName: "unpin_app_from_bottom_dock",
        arguments: { query: argStr },
      };
    }
    if (lc === "clean" || lc === "temp") {
      return { toolName: "clean_old_temp_files", arguments: {} };
    }
    if (lc === "gmail" || lc === "inbox") {
      return { toolName: "summarize_gmail_inbox", arguments: {} };
    }
    if (lc === "notif" || lc === "notifications") {
      return { toolName: "list_windows_notifications", arguments: {} };
    }
    if (lc === "space" && argStr) {
      return { toolName: "launch_space_dock", arguments: { name: argStr } };
    }
    if (lc === "power" && argStr) {
      return { toolName: "power_action", arguments: { action: argStr } };
    }
  }

  if (!allowNaturalFallback) return null;

  const openPinMatch = input.match(
    /^(?:open|launch|start)\s+(?:and\s+)?pin\s+(.+?)(?:\s+to\s+(?:the\s+)?(?:bottom\s+)?dock)?$/i
  );
  if (openPinMatch) {
    return {
      toolName: "pin_app_to_bottom_dock",
      arguments: { target: openPinMatch[1].trim(), openNow: true },
    };
  }
  const pinDockMatch = input.match(
    /^pin\s+(.+?)(?:\s+to\s+(?:the\s+)?(?:bottom\s+)?dock)?$/i
  );
  if (pinDockMatch) {
    return {
      toolName: "pin_app_to_bottom_dock",
      arguments: { target: pinDockMatch[1].trim(), openNow: false },
    };
  }
  const unpinDockMatch = input.match(
    /^(?:unpin|remove)\s+(.+?)\s+from\s+(?:the\s+)?(?:bottom\s+)?dock$/i
  );
  if (unpinDockMatch) {
    return {
      toolName: "unpin_app_from_bottom_dock",
      arguments: { query: unpinDockMatch[1].trim() },
    };
  }

  const delNoteMatch = input.match(/^(?:delete|remove)\s+note\s+(.+)$/i);
  if (delNoteMatch) {
    return {
      toolName: "delete_sticky_note",
      arguments: { query: delNoteMatch[1].trim() },
    };
  }
  const delEventMatch = input.match(
    /^(?:delete|remove|cancel)\s+(?:event|reminder|calendar(?:\s+event)?)\s+(.+)$/i
  );
  if (delEventMatch) {
    return {
      toolName: "delete_calendar_reminder",
      arguments: { query: delEventMatch[1].trim() },
    };
  }
  const addEventMatch = input.match(
    /^(?:add|schedule|create)\s+(?:event|reminder|calendar(?:\s+event)?)\s+(.+)$/i
  );
  if (addEventMatch) {
    return {
      toolName: "add_calendar_reminder",
      arguments: { title: addEventMatch[1].trim() },
    };
  }
  const addNoteMatch = input.match(
    /^(?:add|create|new)\s+note\s+([^:|]+)(?:[:|]\s*(.+))?$/i
  );
  if (addNoteMatch) {
    const t = addNoteMatch[1].trim();
    const c = (addNoteMatch[2] ?? t).trim();
    return {
      toolName: "create_sticky_note",
      arguments: { title: t, content: c, pin: true },
    };
  }

  if (/\b(ram|vram|gpu|memory|cpu|vitals|battery|status)\b/.test(lower)) {
    return { toolName: "get_system_vitals", arguments: {} };
  }
  if (isAuthoritativeDateTimeQuestion(lower)) {
    return { toolName: "get_time_and_date", arguments: {} };
  }
  if (/\btile\b/.test(lower)) {
    const layout = lower.includes("grid")
      ? "grid"
      : lower.includes("focus") || lower.includes("split")
        ? "focus-split"
        : lower.includes("cascade")
          ? "cascade"
          : "side-by-side";
    return { toolName: "tile_windows", arguments: { layout } };
  }
  if (/\b(mute|unmute)\b/.test(lower)) {
    return { toolName: "toggle_mute", arguments: {} };
  }
  const volMatch = lower.match(/\bvolume\s+(?:to\s+)?(\d{1,3})\b/);
  if (volMatch) {
    return { toolName: "set_volume", arguments: { percent: Number(volMatch[1]) } };
  }
  const brightMatch = lower.match(/\bbrightness\s+(?:to\s+)?(\d{1,3})\b/);
  if (brightMatch) {
    return {
      toolName: "set_brightness",
      arguments: { percent: Number(brightMatch[1]) },
    };
  }
  if (/\b(gaming mode|game mode)\b/.test(lower)) {
    return { toolName: "set_assistant_mode", arguments: { mode: "gaming" } };
  }
  if (/\b(active mode|ai mode)\b/.test(lower)) {
    return { toolName: "set_assistant_mode", arguments: { mode: "active" } };
  }
  if (/\bidle mode\b/.test(lower)) {
    return { toolName: "set_assistant_mode", arguments: { mode: "idle" } };
  }
  const openMatch = input.match(/^(?:open|launch|start)\s+(.+)$/i);
  if (openMatch) {
    return {
      toolName: "open_app",
      arguments: { target: openMatch[1].trim() },
    };
  }
  const closeMatch = input.match(/^close\s+(.+)$/i);
  if (closeMatch) {
    return {
      toolName: "close_window",
      arguments: { query: closeMatch[1].trim() },
    };
  }
  if (/^(?:cancel|abort|stop)\s+(?:the\s+)?(?:shutdown|sleep|power)(?:\s+timer)?$/i.test(input)) {
    return { toolName: "abort_power_countdown", arguments: {} };
  }
  const timerMatch = lower.match(
    /(?:force\s+)?(shutdown|shut down|sleep)\s+(?:in|after)\s+(\d+)\s*(min|mins|minute|minutes|hr|hrs|hour|hours|sec|secs|second|seconds)?/
  );
  if (timerMatch) {
    const rawNum = Number(timerMatch[2]) || 60;
    const unit = timerMatch[3] ?? "min";
    const mins = unit.startsWith("h")
      ? rawNum * 60
      : unit.startsWith("s")
        ? Math.max(1, Math.round(rawNum / 60))
        : rawNum;
    const act =
      timerMatch[1] === "sleep"
        ? "sleep"
        : lower.includes("force")
          ? "force_shutdown"
          : "shutdown";
    return {
      toolName: "schedule_power_countdown",
      arguments: { action: act, minutes: mins },
    };
  }
  if (/^(lock|sleep|shutdown|restart)\b/.test(lower)) {
    const act = lower.match(/^(lock|sleep|shutdown|restart)/)?.[1] ?? "lock";
    return { toolName: "power_action", arguments: { action: act } };
  }

  return null;
}
