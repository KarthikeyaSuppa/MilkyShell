import { invoke } from "@tauri-apps/api/core";
import {
  BackgroundProcessInfo,
  InstalledAppInfo,
  MediaSessionInfo,
  OpenWindowInfo,
  OverlayRect,
  PickedAppInfo,
  PowerAction,
  ShellState,
  SystemStatusInfo,
  TileLayout,
} from "../types/shell";

export const DEFAULT_SHELL_STATE: ShellState = {
  wallpaperMode: "preset",
  wallpaperPreset: "sonoma-prism",
  customWallpaperPath: null,
  reminders: [
    {
      id: "rem-1",
      dateIso: new Date().toISOString().slice(0, 10),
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
        iconDataUrl: null,
        isMinimized: false,
        isForeground: true,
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
