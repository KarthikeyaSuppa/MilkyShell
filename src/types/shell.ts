export interface CalendarReminder {
  id: string;
  dateIso: string;
  time: string;
  title: string;
}

export type StickyNoteColor =
  | "glass"
  | "lime"
  | "lavender"
  | "amber"
  | "sky"
  | "rose";

export type NotesViewMode = "sections" | "always-on";

export interface NoteCategory {
  id: string;
  name: string;
  isSystem?: boolean;
}

export interface StickyNote {
  id: string;
  categoryId: string;
  title: string;
  content: string;
  color: StickyNoteColor;
  isPinned: boolean;
  isPoppedOut: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  updatedAt: number;
}

export interface DockAppItem {
  id: string;
  name: string;
  target: string;
  iconDataUrl?: string | null;
  fallbackIcon?: string | null;
}

export interface HttpShortcutItem {
  id: string;
  title: string;
  url: string;
  accentColor?: string | null;
}

export type TopSlotMode = "quick-folders" | "focus-timer" | "mini-apps";
export type BottomRightSlotMode = "wallpaper" | "custom-apps";
export type DockZone = "pinned" | "leftDock" | "miniDock" | "bottomRightApps";

export type WidgetKey =
  | "left-dock"
  | "top-modular"
  | "web-shortcuts"
  | "sticky-notes"
  | "calendar"
  | "bottom-right"
  | "bottom-dock";

export type TransparencyWidgetId = "all" | WidgetKey;

export interface PickedAppInfo {
  name: string;
  target: string;
  iconDataUrl: string | null;
}

export interface InstalledAppInfo {
  id: string;
  name: string;
  target: string;
  category: string;
  iconDataUrl: string | null;
}

export interface OverlayRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OpenWindowInfo {
  hwnd: number;
  title: string;
  processName: string;
  exePath: string;
  iconDataUrl: string | null;
  isMinimized: boolean;
  isForeground: boolean;
}

export interface MediaSessionInfo {
  hasSession: boolean;
  title: string;
  artist: string;
  sourceApp: string;
  isPlaying: boolean;
  thumbnailDataUrl: string | null;
}

export interface SystemStatusInfo {
  isConnected: boolean;
  connectionType: "wifi" | "ethernet" | "offline";
  wifiSsid: string;
  wifiEnabled: boolean;
  bluetoothSupported: boolean;
  bluetoothEnabled: boolean;
  energySaverActive: boolean;
  brightnessSupported: boolean;
  brightnessPercent: number;
  hasBattery: boolean;
  batteryPercent: number;
  isCharging: boolean;
  volumePercent: number;
  isMuted: boolean;
  username: string;
}

export interface BackgroundProcessInfo {
  pid: number;
  name: string;
  processName: string;
  exePath: string;
  memoryMb: number;
  iconDataUrl: string | null;
  hwnd: number | null;
  windowTitle: string | null;
}

export type PowerAction = "lock" | "sleep" | "hibernate" | "signout" | "restart" | "shutdown";

export type TileLayout = "side-by-side" | "grid" | "focus-split" | "cascade";

export interface ShellState {
  wallpaperMode: "preset" | "custom";
  wallpaperPreset: string;
  customWallpaperPath: string | null;
  reminders: CalendarReminder[];
  noteCategories: NoteCategory[];
  notes: StickyNote[];
  notesViewMode: NotesViewMode;
  alwaysOnNoteId: string | null;
  pinnedApps: DockAppItem[];
  leftDockApps: DockAppItem[];
  topSlotMode: TopSlotMode;
  miniDockApps: DockAppItem[];
  httpShortcuts: HttpShortcutItem[];
  bottomRightSlotMode: BottomRightSlotMode;
  bottomRightApps: DockAppItem[];
  globalWidgetOpacity: number;
  widgetOpacities: Partial<Record<WidgetKey, number>>;
}

export interface WallpaperPreset {
  id: string;
  name: string;
  subtitle: string;
  accentPrimary: string;
  accentGlow: string;
  background: string;
}
