import { ChangeEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import {
  AppWindow,
  Check,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Moon,
  Pencil,
  Plus,
  Power,
  ShieldAlert,
  Timer,
  Trash2,
  X,
} from "lucide-react";
import { AppGlyph } from "./AppGlyph";
const AssistantExpandedModal = lazy(() =>
  import("./AssistantExpandedModal").then((m) => ({ default: m.AssistantExpandedModal }))
);
import { AssistantWatchWidget } from "./AssistantWatchWidget";
import { BootCurtain } from "./BootCurtain";
import { ErrorBoundary } from "./ErrorBoundary";
import { FloatingStickyNote } from "./FloatingStickyNote";
import { GlossyAddModal, ModalConfig } from "./GlossyAddModal";
import { GlossyCalendar } from "./GlossyCalendar";
import {
  CustomAppGridWidget,
  TopModularWidget,
  WallpaperStudioWidget,
} from "./ModularWidgets";
import { SmartwatchDockWidget } from "./SmartwatchDockWidget";
import { StickyNotesHub } from "./StickyNotesHub";
import { TopGapHud, TopGapTarget } from "./TopGapHud";
import { WallpaperLayer } from "./WallpaperLayer";
import { WidgetRegistry, WidgetSlot } from "./WidgetSlot";
import { useMilkyAssistant } from "../hooks/useMilkyAssistant";
import {
  computeAutoArrangeRects,
  getDesktopSafeBounds,
} from "../lib/autoArrange";
import { getGlassPanelStyle, resolveWidgetBgOpacity } from "../lib/glassStyle";
import {
  abortPowerCountdown,
  DEFAULT_SHELL_STATE,
  emitBootComplete,
  exitSafeLayoutMode,
  getCrashBootStatus,
  getPowerCountdownStatus,
  launchTarget,
  loadShellState,
  loadWallpaperDataUrl,
  loadWidgetLayouts,
  saveCustomWallpaper,
  saveShellState,
  schedulePowerCountdown,
} from "../lib/tauri";
import { getPresetById } from "../lib/wallpapers";
import {
  CalendarReminder,
  CrashBootStatus,
  DockAppItem,
  DockZone,
  FullscreenGuardEvent,
  HttpShortcutItem,
  NotesViewMode,
  PowerCountdownStatus,
  ShellState,
  StickyNote,
  TopSlotMode,
  TransparencyWidgetId,
  WidgetKey,
  WidgetLayoutEntry,
} from "../types/shell";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };
const TOP_SLOT_ORDER: TopSlotMode[] = ["quick-folders", "focus-timer", "mini-apps"];

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function DesktopCanvas() {
  const [shellState, setShellState] = useState<ShellState | null>(null);
  const [customWallpaperUrl, setCustomWallpaperUrl] = useState<string | null>(
    null
  );
  const [isDataReady, setIsDataReady] = useState(false);
  const [curtainDismissed, setCurtainDismissed] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">(
    "idle"
  );
  const [editingLeftDock, setEditingLeftDock] = useState(false);
  const [modalConfig, setModalConfig] = useState<ModalConfig | null>(null);
  const [selectedWidget, setSelectedWidget] =
    useState<TransparencyWidgetId>("all");
  const [lastPickedWidget, setLastPickedWidget] = useState<WidgetKey | null>(
    null
  );
  const [assistantModalTab, setAssistantModalTab] = useState<
    "chat" | "resources" | "safety" | "phases" | null
  >(null);
  const [crashStatus, setCrashStatus] = useState<CrashBootStatus | null>(null);
  const [widgetLayouts, setWidgetLayouts] = useState<WidgetLayoutEntry[]>([]);
  const [powerTimerOpen, setPowerTimerOpen] = useState(false);
  const [powerTimerStatus, setPowerTimerStatus] = useState<PowerCountdownStatus | null>(null);
  const [powerTimerKind, setPowerTimerKind] = useState<"shutdown" | "sleep">("shutdown");
  const [powerTimerForce, setPowerTimerForce] = useState(false);
  const [powerTimerMinutes, setPowerTimerMinutes] = useState(60);
  const [powerTimerBusy, setPowerTimerBusy] = useState(false);
  const [powerTimerFeedback, setPowerTimerFeedback] = useState<string | null>(null);
  const [fullscreenGuard, setFullscreenGuard] = useState<FullscreenGuardEvent>({
    isExclusiveFullscreen: false,
    isCoveringDock: false,
    foregroundTitle: "",
    qunsState: "accepts_notifications",
    unloadTriggered: false,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const savedBadgeTimerRef = useRef<number | null>(null);

  // Sync & tick Top-Middle Shutdown / Sleep Countdown status cleanly
  useEffect(() => {
    let cancelled = false;
    const syncTimer = async () => {
      try {
        const st = await getPowerCountdownStatus();
        if (!cancelled) setPowerTimerStatus(st);
      } catch {
        // Ignore transient IPC read errors
      }
    };
    void syncTimer();
    const timer = window.setInterval(() => {
      setPowerTimerStatus((prev) => {
        if (!prev?.active) return prev;
        const nextRem = prev.secondsRemaining - 1;
        if (nextRem <= 0) {
          void syncTimer();
          return { ...prev, active: false, secondsRemaining: 0 };
        }
        return { ...prev, secondsRemaining: nextRem };
      });
    }, 1000);
    const resync = window.setInterval(() => void syncTimer(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(resync);
    };
  }, []);

  const handleSchedulePowerTimer = async (
    kind: "shutdown" | "sleep",
    seconds: number,
    force: boolean
  ) => {
    setPowerTimerBusy(true);
    setPowerTimerFeedback(null);
    try {
      const next = await schedulePowerCountdown(kind, seconds, force);
      setPowerTimerStatus(next);
      setPowerTimerFeedback(`Scheduled: ${next.commandPreview}`);
    } catch (err) {
      setPowerTimerFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setPowerTimerBusy(false);
    }
  };

  const handleAbortPowerTimer = async () => {
    setPowerTimerBusy(true);
    setPowerTimerFeedback(null);
    try {
      const next = await abortPowerCountdown();
      setPowerTimerStatus(next);
      setPowerTimerFeedback("Aborted active countdown (shutdown -a).");
    } catch (err) {
      setPowerTimerFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setPowerTimerBusy(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let unlistenState: (() => void) | undefined;
    let unlistenSelectWidget: (() => void) | undefined;
    let unlistenLayouts: (() => void) | undefined;
    let unlistenFullscreen: (() => void) | undefined;

    async function hydrate() {
      try {
        const [loaded, bootStat, layouts] = await Promise.all([
          loadShellState(),
          getCrashBootStatus().catch(() => null),
          loadWidgetLayouts().catch(() => []),
        ]);
        if (cancelled) return;
        setShellState(loaded);
        if (bootStat) setCrashStatus(bootStat);
        if (layouts.length > 0) setWidgetLayouts(layouts);

        if (loaded.wallpaperMode === "custom" && loaded.customWallpaperPath) {
          try {
            const dataUrl = await loadWallpaperDataUrl(
              loaded.customWallpaperPath
            );
            await preloadImage(dataUrl);
            if (!cancelled) {
              setCustomWallpaperUrl(dataUrl);
            }
          } catch {
            if (!cancelled) {
              setShellState({ ...loaded, wallpaperMode: "preset" });
            }
          }
        }

        if (!cancelled) {
          setIsDataReady(true);
        }
      } catch {
        if (!cancelled) {
          setShellState(DEFAULT_SHELL_STATE);
          setIsDataReady(true);
        }
      }
    }

    void hydrate();

    if ("__TAURI_INTERNALS__" in window) {
      void listen<ShellState>("milkyshell:state-updated", (event) => {
        if (event.payload && !cancelled) {
          setShellState({ ...DEFAULT_SHELL_STATE, ...event.payload });
        }
      }).then((fn) => {
        unlistenState = fn;
      });
      void listen<WidgetKey>("milkyshell:select-widget", (event) => {
        if (event.payload && !cancelled) {
          setSelectedWidget(event.payload);
          setLastPickedWidget(event.payload);
        }
      }).then((fn) => {
        unlistenSelectWidget = fn;
      });
      void listen<WidgetLayoutEntry[]>("milkyshell:layouts-updated", (event) => {
        if (event.payload && !cancelled) {
          setWidgetLayouts(event.payload);
        }
      }).then((fn) => {
        unlistenLayouts = fn;
      });
      void listen<FullscreenGuardEvent>("milkyshell:fullscreen-guard", (event) => {
        if (event.payload && !cancelled) {
          setFullscreenGuard(event.payload);
        }
      }).then((fn) => {
        unlistenFullscreen = fn;
      });
    }

    return () => {
      cancelled = true;
      unlistenState?.();
      unlistenSelectWidget?.();
      unlistenLayouts?.();
      unlistenFullscreen?.();
    };
  }, []);

  useEffect(() => {
    if (!shellState) return;
    const preset = getPresetById(shellState.wallpaperPreset);
    document.documentElement.style.setProperty(
      "--accent-primary",
      preset.accentPrimary
    );
    document.documentElement.style.setProperty(
      "--accent-glow",
      preset.accentGlow
    );
  }, [shellState]);

  const flushPersist = useCallback(async (next: ShellState) => {
    try {
      setSaveStatus("saving");
      await saveShellState(next);
      setSaveStatus("saved");
      if (savedBadgeTimerRef.current) {
        window.clearTimeout(savedBadgeTimerRef.current);
      }
      savedBadgeTimerRef.current = window.setTimeout(() => {
        setSaveStatus("idle");
      }, 1500);
    } catch {
      setSaveStatus("idle");
    }
  }, []);

  const updateShellState = useCallback(
    (updater: (prev: ShellState) => ShellState, debounceMs = 0) => {
      setShellState((prev) => {
        const base = prev ?? DEFAULT_SHELL_STATE;
        const next = updater(base);
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current);
        }
        if (debounceMs > 0) {
          setSaveStatus("saving");
          saveTimerRef.current = window.setTimeout(() => {
            void flushPersist(next);
          }, debounceMs);
        } else {
          void flushPersist(next);
        }
        return next;
      });
    },
    [flushPersist]
  );

  // --- Wallpaper & Calendar Actions ---
  const handleSelectPreset = (presetId: string) => {
    updateShellState((prev) => ({
      ...prev,
      wallpaperMode: "preset",
      wallpaperPreset: presetId,
    }));
  };

  const handleWallpaperUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : null;
      if (!dataUrl) return;
      try {
        const savedPath = await saveCustomWallpaper(dataUrl, file.type);
        setCustomWallpaperUrl(dataUrl);
        updateShellState((prev) => ({
          ...prev,
          wallpaperMode: "custom",
          customWallpaperPath: savedPath,
        }));
      } catch {
        setCustomWallpaperUrl(dataUrl);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleAddReminder = (reminder: CalendarReminder) => {
    updateShellState((prev) => ({
      ...prev,
      reminders: [...prev.reminders, reminder],
    }));
  };

  const handleRemoveReminder = (id: string) => {
    updateShellState((prev) => ({
      ...prev,
      reminders: prev.reminders.filter((r) => r.id !== id),
    }));
  };

  // --- Sticky Notes Actions ---
  const handleCreateCategory = (name: string) => {
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/(^-|-$)/g, "") || `cat-${Date.now()}`;
    updateShellState((prev) => {
      if (
        prev.noteCategories.some(
          (c) => c.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        return prev;
      }
      return {
        ...prev,
        noteCategories: [
          ...prev.noteCategories,
          { id: `${slug}-${Date.now().toString().slice(-4)}`, name },
        ],
      };
    });
  };

  const handleDeleteCategory = (categoryId: string) => {
    updateShellState((prev) => {
      const target = prev.noteCategories.find((c) => c.id === categoryId);
      if (!target || target.isSystem) return prev;
      const fallbackCat =
        prev.noteCategories.find(
          (c) => c.id !== categoryId && c.id !== "pinned"
        )?.id ?? "pinned";
      return {
        ...prev,
        noteCategories: prev.noteCategories.filter((c) => c.id !== categoryId),
        notes: prev.notes.map((n) =>
          n.categoryId === categoryId ? { ...n, categoryId: fallbackCat } : n
        ),
      };
    });
  };

  const handleCreateNote = (categoryId: string) => {
    updateShellState((prev) => {
      const maxZ = prev.notes.reduce((m, n) => Math.max(m, n.zIndex), 0);
      const poppedCount = prev.notes.filter((n) => n.isPoppedOut).length;
      const bounds = getDesktopSafeBounds();
      const offset = (poppedCount % 5) * 28;
      const fallbackCategory =
        prev.noteCategories.find((c) => c.id !== "pinned")?.id ?? "pinned";
      const newNote: StickyNote = {
        id: `note-${Date.now()}`,
        categoryId: categoryId === "pinned" ? fallbackCategory : categoryId,
        title: "New Note",
        content: "",
        color: "lime",
        isPinned: categoryId === "pinned",
        isPoppedOut: false,
        x: Math.round(bounds.left + 80 + offset),
        y: Math.round(bounds.top + 40 + offset),
        width: 280,
        height: 220,
        zIndex: maxZ + 1,
        updatedAt: Date.now(),
      };
      return {
        ...prev,
        notes: [newNote, ...prev.notes],
        alwaysOnNoteId: prev.alwaysOnNoteId ?? newNote.id,
      };
    });
  };

  const handleUpdateNote = (id: string, patch: Partial<StickyNote>) => {
    const isTyping =
      patch.title !== undefined ||
      patch.content !== undefined ||
      patch.x !== undefined ||
      patch.y !== undefined ||
      patch.width !== undefined ||
      patch.height !== undefined;

    updateShellState(
      (prev) => ({
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n
        ),
      }),
      isTyping ? 320 : 0
    );
  };

  const handleDeleteNote = (id: string) => {
    updateShellState((prev) => {
      const remaining = prev.notes.filter((n) => n.id !== id);
      return {
        ...prev,
        notes: remaining,
        alwaysOnNoteId:
          prev.alwaysOnNoteId === id
            ? (remaining[0]?.id ?? null)
            : prev.alwaysOnNoteId,
      };
    });
  };

  const handleBringFloatingToFront = (id: string) => {
    updateShellState((prev) => {
      const maxZ = prev.notes.reduce((m, n) => Math.max(m, n.zIndex), 0);
      const target = prev.notes.find((n) => n.id === id);
      if (!target || target.zIndex === maxZ) return prev;
      return {
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === id ? { ...n, zIndex: maxZ + 1 } : n
        ),
      };
    });
  };

  const handleTogglePopOut = (id: string) => {
    updateShellState((prev) => {
      const target = prev.notes.find((n) => n.id === id);
      if (!target) return prev;
      const nextPopped = !target.isPoppedOut;
      const maxZ = prev.notes.reduce((m, n) => Math.max(m, n.zIndex), 0);
      const activeFloaters = prev.notes.filter(
        (n) => n.isPoppedOut && n.id !== id
      );
      const bounds = getDesktopSafeBounds();
      const offset = (activeFloaters.length % 6) * 26;

      return {
        ...prev,
        notes: prev.notes.map((n) =>
          n.id === id
            ? {
                ...n,
                isPoppedOut: nextPopped,
                zIndex: maxZ + 1,
                x:
                  n.x > 0
                    ? n.x
                    : Math.round(bounds.left + 100 + offset),
                y:
                  n.y > 0
                    ? n.y
                    : Math.round(bounds.top + 50 + offset),
              }
            : n
        ),
      };
    });
  };

  const handleAutoArrangeFloating = () => {
    updateShellState((prev) => {
      const floating = prev.notes.filter((n) => n.isPoppedOut);
      if (floating.length === 0) return prev;
      const bounds = getDesktopSafeBounds();
      const arranged = computeAutoArrangeRects(
        floating.map((n) => n.id),
        bounds,
        {
          gap: 16,
          maxColumns: 4,
          minWidth: 230,
          maxWidth: 360,
          minHeight: 190,
          maxHeight: 320,
        }
      );
      const rectById = new Map(arranged.map((r) => [r.id, r]));
      return {
        ...prev,
        notes: prev.notes.map((n) => {
          const rect = rectById.get(n.id);
          return rect
            ? {
                ...n,
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: rect.height,
              }
            : n;
        }),
      };
    });
  };

  const handleChangeViewMode = (mode: NotesViewMode) => {
    updateShellState((prev) => ({ ...prev, notesViewMode: mode }));
  };

  const handleSelectAlwaysOnNote = (id: string) => {
    updateShellState((prev) => ({ ...prev, alwaysOnNoteId: id }));
  };

  // --- Increment 3: Docks, Modular Slots & HTTP Shortcuts ---
  const handleSaveAppToZone = (zone: DockZone, item: DockAppItem) => {
    updateShellState((prev) => {
      const mapZoneKey: Record<DockZone, keyof ShellState> = {
        pinned: "pinnedApps",
        leftDock: "leftDockApps",
        miniDock: "miniDockApps",
        bottomRightApps: "bottomRightApps",
      };
      const key = mapZoneKey[zone];
      const existing = prev[key] as DockAppItem[];
      return {
        ...prev,
        [key]: [...existing, item],
      };
    });
  };

  const handleRemoveAppFromZone = (zone: DockZone, id: string) => {
    updateShellState((prev) => {
      const mapZoneKey: Record<DockZone, keyof ShellState> = {
        pinned: "pinnedApps",
        leftDock: "leftDockApps",
        miniDock: "miniDockApps",
        bottomRightApps: "bottomRightApps",
      };
      const key = mapZoneKey[zone];
      const existing = prev[key] as DockAppItem[];
      return {
        ...prev,
        [key]: existing.filter((a) => a.id !== id),
      };
    });
  };

  const handleCycleTopSlot = () => {
    updateShellState((prev) => {
      const idx = TOP_SLOT_ORDER.indexOf(prev.topSlotMode);
      const next = TOP_SLOT_ORDER[(idx + 1) % TOP_SLOT_ORDER.length];
      return { ...prev, topSlotMode: next };
    });
  };

  const handleSaveHttpShortcut = (item: HttpShortcutItem, isEdit: boolean) => {
    updateShellState((prev) => ({
      ...prev,
      httpShortcuts: isEdit
        ? prev.httpShortcuts.map((h) => (h.id === item.id ? item : h))
        : [...prev.httpShortcuts, item],
    }));
  };

  const handleRemoveHttpShortcut = (id: string) => {
    updateShellState((prev) => ({
      ...prev,
      httpShortcuts: prev.httpShortcuts.filter((h) => h.id !== id),
    }));
  };

  useEffect(() => {
    if ("__TAURI_INTERNALS__" in window) {
      void emitTo("shell-bar", "milkyshell:selected-widget-changed", selectedWidget);
    }
  }, [selectedWidget]);

  const handleSelectWidget = useCallback((id: WidgetKey) => {
    setSelectedWidget(id);
    setLastPickedWidget(id);
  }, []);

  const assistant = useMilkyAssistant({
    shellState,
    mutateShellState: updateShellState,
    selectWidgetForTransparency: setSelectedWidget,
  });

  const handleRootPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement | null;
    if (!el) return;
    if (
      el.closest("[data-milk-widget]") ||
      el.closest("[data-milk-hud]") ||
      el.closest("[data-milk-modal]")
    ) {
      return;
    }
    setSelectedWidget("all");
  };

  const handleToggleTransparencyTarget = () => {
    if (selectedWidget !== "all") {
      setSelectedWidget("all");
    } else if (lastPickedWidget) {
      setSelectedWidget(lastPickedWidget);
    }
  };

  const handleTransparencySlider = (val: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    if (selectedWidget === "all") {
      if ("__TAURI_INTERNALS__" in window) {
        void emitTo("shell-bar", "milkyshell:live-dock-opacity", clamped);
      }
      updateShellState(
        (prev) => ({
          ...prev,
          globalWidgetOpacity: clamped,
          widgetOpacities: {},
        }),
        220
      );
    } else {
      const targetId = selectedWidget;
      if (targetId === "bottom-dock" && "__TAURI_INTERNALS__" in window) {
        void emitTo("shell-bar", "milkyshell:live-dock-opacity", clamped);
      }
      updateShellState(
        (prev) => ({
          ...prev,
          widgetOpacities: {
            ...prev.widgetOpacities,
            [targetId]: clamped,
          },
        }),
        220
      );
    }
  };

  const handleResetOpacity = () => {
    handleTransparencySlider(100);
  };

  const poppedOutNotes = useMemo(
    () => (shellState?.notes ?? []).filter((n) => n.isPoppedOut),
    [shellState?.notes]
  );

  const slotRegistry = useMemo<WidgetRegistry>(
    () => ({
      "top-modular-slot": {
        id: "top-modular-slot",
        name: "Top Modular Slot",
        icon: <AppWindow size={14} />,
        component: () => (
          <TopModularWidget
            mode={shellState?.topSlotMode ?? "quick-folders"}
            miniApps={shellState?.miniDockApps ?? []}
            bgOpacity={resolveWidgetBgOpacity(shellState, "top-modular")}
            isSelectedForTransparency={selectedWidget === "top-modular"}
            onSelectForTransparency={() => handleSelectWidget("top-modular")}
            onCycleMode={handleCycleTopSlot}
            onAddMiniApp={() => setModalConfig({ kind: "app", zone: "miniDock" })}
            onRemoveMiniApp={(id) => handleRemoveAppFromZone("miniDock", id)}
          />
        ),
      },
      "wallpaper-studio-slot": {
        id: "wallpaper-studio-slot",
        name: "Wallpaper Studio",
        icon: <ImageIcon size={14} />,
        component: () => (
          <WallpaperStudioWidget
            wallpaperMode={shellState?.wallpaperMode ?? "preset"}
            wallpaperPreset={shellState?.wallpaperPreset ?? "sonoma-prism"}
            bgOpacity={resolveWidgetBgOpacity(shellState, "bottom-right")}
            isSelectedForTransparency={selectedWidget === "bottom-right"}
            onSelectForTransparency={() => handleSelectWidget("bottom-right")}
            onSelectPreset={handleSelectPreset}
            onPickImage={() => fileInputRef.current?.click()}
            onSwapToApps={() =>
              updateShellState((prev) => ({
                ...prev,
                bottomRightSlotMode: "custom-apps",
              }))
            }
          />
        ),
      },
      "bottom-right-apps-slot": {
        id: "bottom-right-apps-slot",
        name: "Custom App Grid",
        icon: <AppWindow size={14} />,
        component: () => (
          <CustomAppGridWidget
            apps={shellState?.bottomRightApps ?? []}
            bgOpacity={resolveWidgetBgOpacity(shellState, "bottom-right")}
            isSelectedForTransparency={selectedWidget === "bottom-right"}
            onSelectForTransparency={() => handleSelectWidget("bottom-right")}
            onAddApp={() =>
              setModalConfig({ kind: "app", zone: "bottomRightApps" })
            }
            onRemoveApp={(id) =>
              handleRemoveAppFromZone("bottomRightApps", id)
            }
            onSwapToWallpaper={() =>
              updateShellState((prev) => ({
                ...prev,
                bottomRightSlotMode: "wallpaper",
              }))
            }
          />
        ),
      },
    }),
    [shellState, selectedWidget, handleSelectWidget]
  );

  const activeMode = shellState?.wallpaperMode ?? "preset";
  const activePreset = shellState?.wallpaperPreset ?? "sonoma-prism";
  const leftDockApps = shellState?.leftDockApps ?? DEFAULT_SHELL_STATE.leftDockApps;
  const httpShortcuts = shellState?.httpShortcuts ?? DEFAULT_SHELL_STATE.httpShortcuts;
  const rightSlotId =
    shellState?.bottomRightSlotMode === "custom-apps"
      ? "bottom-right-apps-slot"
      : "wallpaper-studio-slot";

  const widgetLabel = useMemo(() => {
    if (selectedWidget === "all") return "All Widgets";
    const topMode = shellState?.topSlotMode ?? "quick-folders";
    const brMode = shellState?.bottomRightSlotMode ?? "wallpaper";
    const labels: Record<WidgetKey, string> = {
      "left-dock": "Left Dock",
      "top-modular":
        topMode === "quick-folders"
          ? "Quick Folders"
          : topMode === "focus-timer"
            ? "Focus Timer"
            : "Mini Apps",
      "web-shortcuts": "Web Shortcuts",
      assistant: "AI Watch",
      "sticky-notes": "Sticky Notes",
      calendar: "Calendar",
      "bottom-right": brMode === "custom-apps" ? "Custom Apps" : "Wallpaper",
      "smartwatch-dock": "Smartwatch Dock",
      "bottom-dock": "Bottom Dock",
    };
    return labels[selectedWidget];
  }, [selectedWidget, shellState?.topSlotMode, shellState?.bottomRightSlotMode]);

  const isWidgetVisible = useCallback(
    (widgetId: string) => {
      const entry = widgetLayouts.find((w) => w.widgetId === widgetId);
      return entry ? entry.visible : true;
    },
    [widgetLayouts]
  );

  const topGapTarget: TopGapTarget = {
    selectedId: selectedWidget,
    label: widgetLabel,
    opacity:
      selectedWidget === "all"
        ? (shellState?.globalWidgetOpacity ?? 100)
        : resolveWidgetBgOpacity(shellState, selectedWidget),
    canToggleLastWidget: lastPickedWidget !== null,
  };

  return (
    <div
      onPointerDown={handleRootPointerDown}
      style={{ position: "relative", width: "100vw", height: "100vh" }}
    >
      <WallpaperLayer
        mode={activeMode}
        presetId={activePreset}
        customImageUrl={customWallpaperUrl}
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleWallpaperUpload}
        style={{ display: "none" }}
      />

      {/* Top-Gap Floating Pills: Widget Background Slider (Left), Power Timer (Middle) & Date/Time (Right) */}
      <TopGapHud
        bootComplete={isDataReady}
        target={topGapTarget}
        powerTimerStatus={powerTimerStatus}
        onOpenPowerTimer={() => {
          setPowerTimerFeedback(null);
          setPowerTimerOpen(true);
        }}
        onToggleMode={handleToggleTransparencyTarget}
        onSliderChange={handleTransparencySlider}
        onResetOpacity={handleResetOpacity}
      />

      {/* Desktop 4-Column Layout Grid with responsive DPI-safe scaling & breathing room */}
      <main
        style={{
          position: "relative",
          zIndex: 1,
          width: "100%",
          height: "100%",
          paddingTop: "calc(var(--top-gap) + 6px)",
          paddingLeft: "clamp(10px, 1.2vw, 18px)",
          paddingRight: "clamp(10px, 1.2vw, 18px)",
          paddingBottom: "calc(var(--taskbar-height) + clamp(14px, 1.8vh, 22px))",
          display: "grid",
          gridTemplateColumns:
            "clamp(56px, 4.6vw, 74px) minmax(clamp(220px, 18.5vw, 265px), clamp(265px, 21.5vw, 315px)) minmax(300px, 1fr) minmax(clamp(270px, 23vw, 320px), clamp(320px, 25.5vw, 385px))",
          gap: "clamp(8px, 1.05vw, 16px)",
          alignItems: "stretch",
        }}
      >
        {/* Zone 1: Far-Left Vertical Quick Tools Dock (distinct from Bottom Pinned Dock) */}
        <aside
          data-milk-widget="left-dock"
          onPointerDownCapture={() => handleSelectWidget("left-dock")}
          className="glossy-panel specular-sheen"
          style={{
            ...getGlassPanelStyle(
              resolveWidgetBgOpacity(shellState, "left-dock"),
              "light",
              selectedWidget === "left-dock"
            ),
            borderRadius: "clamp(18px, 2vh, 26px)",
            padding: "clamp(9px, 1.2vh, 13px) clamp(6px, 0.7vw, 10px)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "space-between",
            minHeight: 0,
            overflow: "hidden",
          }}
        >
          <div
            className="milk-scroll"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: "clamp(6px, 0.9vh, 10px)",
              width: "100%",
              flex: 1,
              minHeight: 0,
              overflowY: "auto",
              paddingBottom: 4,
            }}
          >
            <div
              style={{
                fontSize: 9.5,
                fontWeight: 700,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "rgba(255,255,255,0.62)",
              }}
            >
              Tools
            </div>

            {leftDockApps.map((app) => (
              <div key={app.id} style={{ position: "relative" }}>
                <motion.button
                  whileHover={{ scale: 1.1, y: -2 }}
                  whileTap={{ scale: 0.94 }}
                  transition={SPRING_SPEC}
                  onClick={() => void launchTarget(app.target)}
                  title={app.name}
                  style={{
                    width: "clamp(38px, 4.3vh, 46px)",
                    height: "clamp(38px, 4.3vh, 46px)",
                    borderRadius: "clamp(12px, 1.4vh, 15px)",
                    border: "1px solid rgba(255,255,255,0.28)",
                    background:
                      "linear-gradient(155deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.09) 100%)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    padding: 0,
                    boxShadow:
                      "inset 0 1px 0 rgba(255,255,255,0.45), 0 8px 18px rgba(0,0,0,0.2)",
                  }}
                >
                  <AppGlyph
                    name={app.name}
                    target={app.target}
                    iconDataUrl={app.iconDataUrl}
                    fallbackIcon={app.fallbackIcon}
                    size={21}
                  />
                </motion.button>

                {editingLeftDock && (
                  <button
                    onClick={() => handleRemoveAppFromZone("leftDock", app.id)}
                    title={`Remove ${app.name}`}
                    style={{
                      position: "absolute",
                      top: -4,
                      right: -4,
                      width: 16,
                      height: 16,
                      borderRadius: "50%",
                      border: "1px solid rgba(255,255,255,0.5)",
                      background: "rgba(239, 68, 68, 0.95)",
                      color: "#ffffff",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      padding: 0,
                    }}
                  >
                    <X size={10} />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 7,
            }}
          >
            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.94 }}
              transition={SPRING_SPEC}
              onClick={() => setModalConfig({ kind: "app", zone: "leftDock" })}
              title="Add application to dock"
              style={dockFooterBtnStyle(false)}
            >
              <Plus size={15} />
            </motion.button>

            <motion.button
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.94 }}
              transition={SPRING_SPEC}
              onClick={() => setEditingLeftDock((v) => !v)}
              title={editingLeftDock ? "Done editing dock" : "Edit left dock"}
              style={dockFooterBtnStyle(editingLeftDock)}
            >
              {editingLeftDock ? <Check size={13} /> : <Pencil size={13} />}
            </motion.button>
          </div>
        </aside>

        {/* Center-Left Column: Zone 2 (Swappable Top Slot) + Zone 3 (Web Shortcuts) + AI Watch */}
        <section
          className="milk-scroll"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "clamp(7px, 1vh, 11px)",
            minHeight: 0,
            overflowY: "auto",
          }}
        >
          <WidgetSlot slotId="top-modular-slot" registry={slotRegistry} />

          <div
            data-milk-widget="web-shortcuts"
            onPointerDownCapture={() => handleSelectWidget("web-shortcuts")}
            className="glossy-panel specular-sheen"
            style={{
              ...getGlassPanelStyle(
                resolveWidgetBgOpacity(shellState, "web-shortcuts"),
                "light",
                selectedWidget === "web-shortcuts"
              ),
              flex: "0 0 auto",
              maxHeight: "clamp(128px, 22vh, 205px)",
              minHeight: 0,
              borderRadius: "clamp(18px, 2vh, 24px)",
              padding: "clamp(9px, 1.1vh, 13px) clamp(10px, 1vw, 14px)",
              display: "flex",
              flexDirection: "column",
              gap: "clamp(6px, 0.8vh, 9px)",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <Globe size={16} />
                <span style={{ fontSize: 14, fontWeight: 650 }}>
                  Web Shortcuts
                </span>
              </div>

              <motion.button
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.93 }}
                transition={SPRING_SPEC}
                onClick={() => setModalConfig({ kind: "http", editing: null })}
                title="Add web shortcut"
                style={{
                  border: "1px solid rgba(255,255,255,0.28)",
                  background: "rgba(255,255,255,0.16)",
                  color: "#ffffff",
                  borderRadius: 999,
                  padding: "5px 10px",
                  fontSize: 11.5,
                  fontWeight: 650,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Plus size={13} />
                <span>Add</span>
              </motion.button>
            </div>

            <div
              className="milk-scroll"
              style={{
                flex: 1,
                minHeight: 0,
                overflowY: "auto",
                display: "flex",
                flexDirection: "column",
                gap: 8,
                paddingRight: 2,
              }}
            >
              {httpShortcuts.length === 0 ? (
                <div
                  style={{
                    borderRadius: 16,
                    border: "1px dashed rgba(255,255,255,0.22)",
                    padding: 18,
                    textAlign: "center",
                    fontSize: 12,
                    color: "rgba(255,255,255,0.62)",
                  }}
                >
                  No shortcuts yet. Click &ldquo;+ Add&rdquo; for quick links.
                </div>
              ) : (
                httpShortcuts.map((item) => {
                  const host = formatHost(item.url);
                  const tint = item.accentColor || "#5e7cff";
                  return (
                    <motion.div
                      key={item.id}
                      layout
                      whileHover={{ scale: 1.01, y: -1 }}
                      transition={SPRING_SPEC}
                      style={{
                        border: "1px solid rgba(255,255,255,0.2)",
                        background: "rgba(255,255,255,0.11)",
                        borderRadius: 16,
                        padding: "9px 11px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                      }}
                    >
                      <button
                        onClick={() => void launchTarget(item.url)}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          border: "none",
                          background: "transparent",
                          color: "#ffffff",
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          textAlign: "left",
                          cursor: "pointer",
                          padding: 0,
                        }}
                      >
                        <div
                          style={{
                            width: 30,
                            height: 30,
                            borderRadius: 10,
                            background: tint,
                            color: "#ffffff",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontSize: 13,
                            fontWeight: 750,
                            flexShrink: 0,
                            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.45)",
                          }}
                        >
                          {item.title.slice(0, 1).toUpperCase()}
                        </div>

                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 13,
                              fontWeight: 630,
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {item.title}
                          </div>
                          <div
                            style={{
                              fontSize: 10.5,
                              color: "rgba(255,255,255,0.6)",
                              whiteSpace: "nowrap",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                            }}
                          >
                            {host}
                          </div>
                        </div>
                      </button>

                      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                        <button
                          onClick={() =>
                            setModalConfig({ kind: "http", editing: item })
                          }
                          title="Edit shortcut"
                          style={shortcutActionBtn}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          onClick={() => handleRemoveHttpShortcut(item.id)}
                          title="Remove shortcut"
                          style={shortcutActionBtn}
                        >
                          <Trash2 size={12} />
                        </button>
                        <button
                          onClick={() => void launchTarget(item.url)}
                          title="Open link"
                          style={shortcutActionBtn}
                        >
                          <ExternalLink size={12} />
                        </button>
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>
          </div>

          <AssistantWatchWidget
            config={assistant.config}
            messages={assistant.messages}
            toolLogs={assistant.toolLogs}
            runtimeStatus={assistant.runtimeStatus}
            pendingConfirm={assistant.pendingConfirm}
            isBusy={assistant.isBusy}
            streamingText={assistant.streamingText}
            activeToolLabel={assistant.activeToolLabel}
            pullProgressLabel={assistant.pullProgressLabel}
            audioDevices={assistant.audioDevices}
            voiceTelemetry={assistant.voiceTelemetry}
            pttActive={assistant.pttActive}
            lastHeardSpeech={assistant.lastHeardSpeech}
            onClearLastHeard={assistant.clearLastHeardSpeech}
            dictatingDraft={assistant.dictatingDraft}
            onClearDictatingDraft={assistant.clearDictatingDraft}
            cloudTransitionNotice={assistant.cloudTransitionNotice}
            onClearCloudTransitionNotice={assistant.clearCloudTransitionNotice}
            aiOnlineReady={assistant.aiOnlineReady}
            onStartAllAiModels={assistant.startAllAiModels}
            bgOpacity={resolveWidgetBgOpacity(shellState, "assistant")}
            isSelectedForTransparency={selectedWidget === "assistant"}
            onSelectForTransparency={() => handleSelectWidget("assistant")}
            onSendPrompt={assistant.sendPrompt}
            onResolveConfirm={assistant.resolveConfirm}
            onReplayTool={assistant.replayTool}
            onSetMode={assistant.setMode}
            onUpdateConfig={assistant.updateConfig}
            onToggleToolConfirm={assistant.toggleToolConfirm}
            onRefreshStatus={assistant.refreshStatus}
            onRefreshAudioDevices={assistant.refreshAudioDevices}
            onTogglePtt={assistant.togglePushToTalk}
            onStartOllama={assistant.startOllama}
            onUnloadVram={assistant.unloadVram}
            onPullModel={assistant.pullModel}
            onOpenExpanded={(tab) => setAssistantModalTab(tab ?? "chat")}
          />
        </section>

        {/* Zone 4: Center-Right Wide Column — Sticky Notes Hub */}
        <StickyNotesHub
          categories={
            shellState?.noteCategories ?? DEFAULT_SHELL_STATE.noteCategories
          }
          notes={shellState?.notes ?? []}
          viewMode={shellState?.notesViewMode ?? "sections"}
          alwaysOnNoteId={shellState?.alwaysOnNoteId ?? null}
          saveStatus={saveStatus}
          bgOpacity={resolveWidgetBgOpacity(shellState, "sticky-notes")}
          isSelectedForTransparency={selectedWidget === "sticky-notes"}
          onSelectForTransparency={() => handleSelectWidget("sticky-notes")}
          onChangeViewMode={handleChangeViewMode}
          onSelectAlwaysOnNote={handleSelectAlwaysOnNote}
          onCreateCategory={handleCreateCategory}
          onDeleteCategory={handleDeleteCategory}
          onCreateNote={handleCreateNote}
          onUpdateNote={handleUpdateNote}
          onDeleteNote={handleDeleteNote}
          onTogglePopOut={handleTogglePopOut}
          onAutoArrangeFloating={handleAutoArrangeFloating}
        />

        {/* Far-Right Column: Zone 5 (Glossy Calendar) + Zone 6 (Compact Wallpaper) + DOG Dock */}
        <section
          className="milk-scroll"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "clamp(7px, 0.95vh, 10px)",
            minHeight: 0,
            overflowY: "auto",
          }}
        >
          {isWidgetVisible("calendar") && (
            <GlossyCalendar
              reminders={shellState?.reminders ?? []}
              bgOpacity={resolveWidgetBgOpacity(shellState, "calendar")}
              isSelectedForTransparency={selectedWidget === "calendar"}
              onSelectForTransparency={() => handleSelectWidget("calendar")}
              onAddReminder={handleAddReminder}
              onRemoveReminder={handleRemoveReminder}
            />
          )}

          {isWidgetVisible("bottom-right") && (
            <WidgetSlot slotId={rightSlotId} registry={slotRegistry} />
          )}

          {isWidgetVisible("smartwatch-dock") && (
            <ErrorBoundary label="DOG" compact>
              <SmartwatchDockWidget
                config={assistant.config}
                bgOpacity={resolveWidgetBgOpacity(shellState, "smartwatch-dock")}
                isSelectedForTransparency={selectedWidget === "smartwatch-dock"}
                fullscreenGuard={fullscreenGuard}
                crashStatus={crashStatus}
                onSelectForTransparency={() => handleSelectWidget("smartwatch-dock")}
                onExitSafeMode={async () => {
                  const next = await exitSafeLayoutMode();
                  setCrashStatus(next);
                }}
              />
            </ErrorBoundary>
          )}
        </section>
      </main>

      {/* Popped-Out Draggable Floating Sticky Notes Layer */}
      <AnimatePresence>
        {poppedOutNotes.map((note) => (
          <FloatingStickyNote
            key={note.id}
            note={note}
            onUpdate={handleUpdateNote}
            onBringToFront={handleBringFloatingToFront}
            onDockBack={handleTogglePopOut}
          />
        ))}
      </AnimatePresence>

      {/* Expanded AI Watch Cockpit Modal — lazy-loaded to keep main chunk lean */}
      <Suspense fallback={null}>
        <AnimatePresence>
          {assistantModalTab && (
            <AssistantExpandedModal
              initialTab={assistantModalTab}
              config={assistant.config}
              messages={assistant.messages}
              toolLogs={assistant.toolLogs}
              runtimeStatus={assistant.runtimeStatus}
              pullProgressLabel={assistant.pullProgressLabel}
              audioDevices={assistant.audioDevices}
              voiceTelemetry={assistant.voiceTelemetry}
              cloudTransitionNotice={assistant.cloudTransitionNotice}
              aiOnlineReady={assistant.aiOnlineReady}
              appVersion={assistant.appVersion}
              updateInfo={assistant.updateInfo}
              updateStatusMsg={assistant.updateStatusMsg}
              onClose={() => setAssistantModalTab(null)}
              onSendPrompt={assistant.sendPrompt}
              onUpdateConfig={assistant.updateConfig}
              onSetMode={assistant.setMode}
              onStartAllAiModels={assistant.startAllAiModels}
              onRefreshStatus={assistant.refreshStatus}
              onRefreshAudioDevices={assistant.refreshAudioDevices}
              onCheckUpdates={assistant.checkUpdates}
              onInstallUpdate={assistant.installLatestUpdate}
              onStartOllama={assistant.startOllama}
              onUnloadVram={assistant.unloadVram}
              onPullModel={assistant.pullModel}
              onClearHistory={assistant.clearHistory}
              onExportTraining={assistant.exportTraining}
            />
          )}
        </AnimatePresence>
      </Suspense>

      {/* Glossy '+' Modal for Apps (.exe/.lnk + Icons) & HTTP Shortcuts */}
      <GlossyAddModal
        config={modalConfig}
        onClose={() => setModalConfig(null)}
        onSaveApp={handleSaveAppToZone}
        onSaveHttp={handleSaveHttpShortcut}
      />

      {/* Center-Screen Shutdown / Sleep Countdown Modal (Top-Middle HUD Trigger) */}
      <AnimatePresence>
        {powerTimerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onPointerDown={(e) => {
              if (e.target === e.currentTarget) setPowerTimerOpen(false);
            }}
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 85,
              background: "rgba(6, 10, 20, 0.54)",
              backdropFilter: "blur(8px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 8 }}
              transition={SPRING_SPEC}
              className="glossy-panel-dark specular-sheen"
              style={{
                width: "min(460px, 92vw)",
                borderRadius: 24,
                padding: 18,
                display: "flex",
                flexDirection: "column",
                gap: 13,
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
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Timer size={17} color="#60cdff" />
                  <div>
                    <div style={{ fontSize: 14.5, fontWeight: 750 }}>
                      Shutdown &amp; Sleep Countdown
                    </div>
                    <div style={{ fontSize: 11, color: "rgba(255,255,255,0.65)" }}>
                      Pick timed shutdown (`shutdown -s -t` / `-f`) or sleep, or abort anytime (`shutdown -a`).
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => setPowerTimerOpen(false)}
                  aria-label="Close Power Timer"
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 999,
                    border: "1px solid rgba(255,255,255,0.2)",
                    background: "rgba(255,255,255,0.1)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    padding: 0,
                  }}
                >
                  <X size={13} />
                </button>
              </div>

              {powerTimerStatus?.active && (
                <div
                  style={{
                    borderRadius: 14,
                    padding: "9px 12px",
                    background:
                      powerTimerStatus.kind === "sleep"
                        ? "rgba(59, 130, 246, 0.22)"
                        : "rgba(239, 68, 68, 0.22)",
                    border:
                      powerTimerStatus.kind === "sleep"
                        ? "1px solid rgba(96, 165, 250, 0.55)"
                        : "1px solid rgba(248, 113, 113, 0.55)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 11.5, fontWeight: 700 }}>
                      Active: {powerTimerStatus.commandPreview}
                    </div>
                    <div style={{ fontSize: 10.5, opacity: 0.85, fontFamily: "var(--font-mono)" }}>
                      Remaining: {Math.floor(powerTimerStatus.secondsRemaining / 60)}m{" "}
                      {String(powerTimerStatus.secondsRemaining % 60).padStart(2, "0")}s
                    </div>
                  </div>
                  <button
                    disabled={powerTimerBusy}
                    onClick={() => void handleAbortPowerTimer()}
                    style={{
                      borderRadius: 999,
                      border: "1px solid rgba(252, 165, 165, 0.7)",
                      background: "rgba(220, 38, 38, 0.45)",
                      color: "#ffffff",
                      padding: "6px 11px",
                      fontSize: 11,
                      fontWeight: 700,
                      cursor: "pointer",
                    }}
                  >
                    Abort (shutdown -a)
                  </button>
                </div>
              )}

              {/* Action Mode Selector */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setPowerTimerKind("shutdown")}
                  style={{
                    borderRadius: 14,
                    padding: "9px 11px",
                    border:
                      powerTimerKind === "shutdown"
                        ? "1px solid rgba(248, 113, 113, 0.75)"
                        : "1px solid rgba(255,255,255,0.16)",
                    background:
                      powerTimerKind === "shutdown"
                        ? "rgba(239, 68, 68, 0.24)"
                        : "rgba(255,255,255,0.06)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 680,
                  }}
                >
                  <Power size={14} color="#fca5a5" />
                  <span>Shut Down (`-s -t`)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPowerTimerKind("sleep")}
                  style={{
                    borderRadius: 14,
                    padding: "9px 11px",
                    border:
                      powerTimerKind === "sleep"
                        ? "1px solid rgba(96, 165, 250, 0.75)"
                        : "1px solid rgba(255,255,255,0.16)",
                    background:
                      powerTimerKind === "sleep"
                        ? "rgba(59, 130, 246, 0.24)"
                        : "rgba(255,255,255,0.06)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 680,
                  }}
                >
                  <Moon size={14} color="#93c5fd" />
                  <span>Timed Sleep</span>
                </button>
              </div>

              {powerTimerKind === "shutdown" && (
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 11.5,
                    color: "rgba(255,255,255,0.88)",
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={powerTimerForce}
                    onChange={(e) => setPowerTimerForce(e.target.checked)}
                  />
                  <span>
                    Force close open apps (<code>shutdown -s -f -t {Math.max(10, Math.round(powerTimerMinutes * 60))}</code>)
                  </span>
                </label>
              )}

              {/* Quick Duration Presets + Custom Minutes */}
              <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                <div style={{ fontSize: 11, color: "rgba(255,255,255,0.68)", fontWeight: 650 }}>
                  Countdown Duration
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {[5, 15, 30, 60, 120, 180].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setPowerTimerMinutes(mins)}
                      style={{
                        borderRadius: 999,
                        padding: "5px 11px",
                        border:
                          powerTimerMinutes === mins
                            ? "1px solid rgba(96, 205, 255, 0.78)"
                            : "1px solid rgba(255,255,255,0.18)",
                        background:
                          powerTimerMinutes === mins
                            ? "rgba(76, 194, 255, 0.28)"
                            : "rgba(255,255,255,0.08)",
                        color: "#ffffff",
                        fontSize: 11,
                        fontWeight: 650,
                        cursor: "pointer",
                      }}
                    >
                      {mins >= 60 ? `${mins / 60}h (${mins * 60}s)` : `${mins}m`}
                    </button>
                  ))}
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="number"
                    min={1}
                    max={1440}
                    value={powerTimerMinutes}
                    onChange={(e) =>
                      setPowerTimerMinutes(Math.max(1, Math.min(1440, Number(e.target.value) || 60)))
                    }
                    style={{
                      width: 96,
                      borderRadius: 10,
                      border: "1px solid rgba(255,255,255,0.22)",
                      background: "rgba(0,0,0,0.3)",
                      color: "#ffffff",
                      padding: "6px 10px",
                      fontSize: 12,
                    }}
                  />
                  <span style={{ fontSize: 11.5, color: "rgba(255,255,255,0.75)" }}>
                    minutes ({Math.max(10, Math.round(powerTimerMinutes * 60))} seconds)
                  </span>
                </div>
              </div>

              {/* Command Preview + Actions */}
              <div
                style={{
                  borderRadius: 12,
                  padding: "8px 10px",
                  background: "rgba(0,0,0,0.28)",
                  border: "1px solid rgba(255,255,255,0.12)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  color: "#a5f3fc",
                }}
              >
                Command:{" "}
                {powerTimerKind === "sleep"
                  ? `Sleep in ${Math.max(10, Math.round(powerTimerMinutes * 60))}s`
                  : `shutdown -s ${powerTimerForce ? "-f " : ""}-t ${Math.max(10, Math.round(powerTimerMinutes * 60))}`}
              </div>

              {powerTimerFeedback && (
                <div style={{ fontSize: 11, color: "#fde68a" }}>{powerTimerFeedback}</div>
              )}

              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <button
                  type="button"
                  disabled={powerTimerBusy}
                  onClick={() => void handleAbortPowerTimer()}
                  style={{
                    borderRadius: 999,
                    border: "1px solid rgba(251, 191, 36, 0.55)",
                    background: "rgba(245, 158, 11, 0.22)",
                    color: "#fde68a",
                    padding: "7px 12px",
                    fontSize: 11.5,
                    fontWeight: 700,
                    display: "flex",
                    alignItems: "center",
                    gap: 5,
                    cursor: "pointer",
                  }}
                >
                  <ShieldAlert size={12} />
                  <span>Abort (`shutdown -a`)</span>
                </button>

                <div style={{ display: "flex", gap: 7 }}>
                  <button
                    type="button"
                    disabled={powerTimerBusy}
                    onClick={() =>
                      void handleSchedulePowerTimer("shutdown", 3600, false)
                    }
                    title="Quick run: shutdown -s -t 3600"
                    style={{
                      borderRadius: 999,
                      border: "1px solid rgba(255,255,255,0.22)",
                      background: "rgba(255,255,255,0.1)",
                      color: "#ffffff",
                      padding: "7px 11px",
                      fontSize: 11,
                      fontWeight: 650,
                      cursor: "pointer",
                    }}
                  >
                    1h (`-s -t 3600`)
                  </button>
                  <button
                    type="button"
                    disabled={powerTimerBusy}
                    onClick={() =>
                      void handleSchedulePowerTimer(
                        powerTimerKind,
                        Math.max(10, Math.round(powerTimerMinutes * 60)),
                        powerTimerForce
                      )
                    }
                    style={{
                      borderRadius: 999,
                      border: "1px solid rgba(96, 205, 255, 0.72)",
                      background: "rgba(76, 194, 255, 0.34)",
                      color: "#ffffff",
                      padding: "7px 14px",
                      fontSize: 11.5,
                      fontWeight: 720,
                      cursor: "pointer",
                    }}
                  >
                    {powerTimerBusy ? "Applying..." : "Start Timer"}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Milk-White "hello" Boot Curtain (green tick removed) */}
      {!curtainDismissed && (
        <BootCurtain
          isDataReady={isDataReady}
          onCurtainDismissed={() => {
            setCurtainDismissed(true);
            void emitBootComplete();
          }}
        />
      )}
    </div>
  );
}

function dockFooterBtnStyle(active: boolean): React.CSSProperties {
  return {
    width: 34,
    height: 34,
    borderRadius: 999,
    border: active
      ? "1px solid rgba(255,255,255,0.65)"
      : "1px solid rgba(255,255,255,0.22)",
    background: active ? "rgba(94, 124, 255, 0.45)" : "rgba(255,255,255,0.1)",
    color: "#ffffff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    padding: 0,
  };
}

const shortcutActionBtn: React.CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: 8,
  border: "none",
  background: "rgba(255,255,255,0.1)",
  color: "rgba(255,255,255,0.8)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

function preloadImage(src: string): Promise<void> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = src;
  });
}
