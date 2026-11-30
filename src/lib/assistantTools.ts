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
  closeWindowByHwnd,
  focusWindowStrict,
  getHardwareVitals,
  getSystemStatus,
  launchTarget,
  listBackgroundProcesses,
  listInstalledApps,
  listOpenWindows,
  mediaControlAction,
  setSystemBrightness,
  setSystemVolume,
  terminateBackgroundProcess,
  tileOpenWindows,
  toggleBluetooth,
  toggleShowDesktop,
  toggleSystemMute,
  toggleWifi,
  executePowerAction,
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
    description: "Lock, sleep, signout, restart, or shut down PC (requires confirmation).",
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
    label: "Add Reminder",
    category: "MilkyShell UI",
    defaultRiskTier: "safe_action",
    description: "Add an event to MilkyShell Glossy Calendar.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string" },
        dateIso: { type: "string", description: "YYYY-MM-DD (defaults to today)" },
        time: { type: "string", description: "HH:MM 24h (e.g. 14:30)" },
      },
      required: ["title"],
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
  const hw = runtimeStatus?.hardware;
  const hwLine = hw
    ? `RAM ${Math.round(hw.ramUsedMb / 1024)}/${Math.round(hw.ramTotalMb / 1024)}GB, GPU ${hw.gpuName} (${hw.vramUsedMb}/${hw.vramTotalMb}MB VRAM)`
    : "Hardware telemetry live via tools";

  return [
    config.customSystemPrompt,
    `Current Time: ${now.toLocaleString()}.`,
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
      const now = new Date();
      const str = now.toLocaleString([], {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      return { ok: true, summary: str, data: { nowIso: now.toISOString(), display: str } };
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

    case "open_app": {
      const raw = String(args.target ?? "").trim();
      if (!raw) return { ok: false, summary: "Missing target app or URL" };
      const target = canonicalizeOpenAppTarget(raw, ctx.shellState);
      await launchTarget(target);
      return { ok: true, summary: `Launched ${target}` };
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

    case "delete_sticky_note": {
      const q = String(args.query ?? "").trim().toLowerCase();
      const match = ctx.shellState.notes.find((n) =>
        n.title.toLowerCase().includes(q)
      );
      if (!match) return { ok: false, summary: `No sticky note matched '${q}'` };
      ctx.mutateShellState((prev) => ({
        ...prev,
        notes: prev.notes.filter((n) => n.id !== match.id),
      }));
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
      const dateIso =
        String(args.dateIso ?? "").trim() ||
        new Date().toISOString().slice(0, 10);
      const time = String(args.time ?? "09:00").trim() || "09:00";
      ctx.mutateShellState((prev) => ({
        ...prev,
        reminders: [
          ...prev.reminders,
          { id: `rem-${Date.now()}`, dateIso, time, title },
        ],
      }));
      return { ok: true, summary: `Reminder '${title}' at ${dateIso} ${time}` };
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
      return {
        toolName: "create_sticky_note",
        arguments: {
          title: (title ?? "Quick Note").trim(),
          content: body.join("|").trim() || (title ?? "").trim(),
          pin: true,
        },
      };
    }
    if (lc === "remind" && argStr) {
      return {
        toolName: "add_calendar_reminder",
        arguments: { title: argStr },
      };
    }
    if (lc === "power" && argStr) {
      return { toolName: "power_action", arguments: { action: argStr } };
    }
  }

  if (!allowNaturalFallback) return null;

  if (/\b(ram|vram|gpu|memory|cpu|vitals|battery|status)\b/.test(lower)) {
    return { toolName: "get_system_vitals", arguments: {} };
  }
  if (/\b(what time|current time|date today|day is it)\b/.test(lower)) {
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
  if (/^(lock|sleep|shutdown|restart)\b/.test(lower)) {
    const act = lower.match(/^(lock|sleep|shutdown|restart)/)?.[1] ?? "lock";
    return { toolName: "power_action", arguments: { action: act } };
  }

  return null;
}
