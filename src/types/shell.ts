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
  | "assistant"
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

export type AssistantMode = "active" | "gaming" | "idle";
export type AssistantSafetyMode = "allowlist" | "strict";
export type ToolRiskTier = "safe_read" | "safe_action" | "confirm_required";
export type ToolCallStatus =
  | "executed"
  | "pending_confirm"
  | "confirmed"
  | "denied"
  | "blocked"
  | "error";

export interface AssistantConfig {
  mode: AssistantMode;
  activeModel: string;
  gamingCpuModel: string;
  ollamaBaseUrl: string;
  voiceSidecarUrl: string;
  thinkEnabled: boolean;
  speakReplies: boolean;
  wakeWord: string;
  wakeEnabled: boolean;
  audioInputDeviceId: string;
  micGain: number;
  autoCheckUpdates: boolean;
  safetyMode: AssistantSafetyMode;
  allowlistedApps: string[];
  confirmOverrides: Record<string, boolean>;
  customSystemPrompt: string;
}

export interface AudioInputDeviceInfo {
  id: string;
  name: string;
  kind: "bluetooth" | "headset" | "usb" | "driver" | "mic";
  isDefaultConsole: boolean;
  isDefaultCommunications: boolean;
  isRecommended: boolean;
}

export interface VoiceTelemetryEvent {
  state: "idle" | "listening" | "speech" | "armed" | "transcribing" | "ptt" | "error";
  rms: number;
  peak: number;
  deviceId: string;
  deviceName: string;
  deviceKind: string;
  engine: string;
  errorMessage: string | null;
}

export interface VoiceTranscriptEvent {
  kind: "command" | "armed";
  text: string;
  rawText: string;
  wakeMatched: boolean;
  deviceName: string;
  engine: string;
  confidence: number;
}

export interface LocalDateTimeInfo {
  year: number;
  month: number;
  day: number;
  weekdayIndex: number;
  hour24: number;
  minute: number;
  second: number;
  dateIso: string;
  weekdayShort: string;
  weekdayLong: string;
  monthShort: string;
  monthLong: string;
  time12: string;
  time24: string;
  displaySummary: string;
  spokenSummary: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseName: string;
  releaseNotes: string;
  releaseUrl: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSizeBytes: number;
  error: string | null;
}

export interface ChatToolCallRef {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: ToolCallStatus;
  riskTier: ToolRiskTier;
  summary: string;
  durationMs: number;
}

export interface ChatMessageEntry {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestampMs: number;
  modelUsed: string;
  toolCalls: ChatToolCallRef[];
}

export interface ToolCallAuditEntry {
  id: string;
  timestampMs: number;
  turnId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  riskTier: ToolRiskTier;
  verdict: ToolCallStatus;
  summary: string;
  durationMs: number;
  source: "ollama" | "direct" | "replay";
}

export interface AssistantStore {
  config: AssistantConfig;
  messages: ChatMessageEntry[];
  toolLogs: ToolCallAuditEntry[];
}

export interface HardwareVitals {
  ramTotalMb: number;
  ramUsedMb: number;
  ramFreeMb: number;
  gpuName: string;
  vramTotalMb: number;
  vramUsedMb: number;
  vramFreeMb: number;
  gpuUtilPct: number;
  uptimeMins: number;
}

export interface OllamaModelInfo {
  name: string;
  sizeMb: number;
  parameterSize: string;
  quantization: string;
  isLoaded: boolean;
  vramMb: number;
}

export interface AssistantRuntimeStatus {
  ollamaInstalled: boolean;
  ollamaRunning: boolean;
  sidecarRunning: boolean;
  loadedModels: string[];
  installedModels: OllamaModelInfo[];
  hardware: HardwareVitals;
  lastError: string | null;
}

export interface SafetyGateDecision {
  riskTier: ToolRiskTier;
  decision: "allow" | "confirm" | "block";
  reason: string;
}

export interface OllamaHistoryMessage {
  role: "user" | "assistant" | "tool";
  content: string;
  toolCalls?: unknown[];
  toolName?: string;
}

export interface ProposedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface OllamaTurnResponse {
  assistantContent: string;
  thinkingContent: string;
  toolCalls: ProposedToolCall[];
  modelUsed: string;
  durationMs: number;
  doneReason: string;
}

export interface PendingToolConfirmation {
  id: string;
  turnId: string;
  messageId: string;
  toolName: string;
  arguments: Record<string, unknown>;
  reason: string;
  source: "ollama" | "direct" | "replay";
}

export interface TrainingExportResult {
  path: string;
  recordCount: number;
}
