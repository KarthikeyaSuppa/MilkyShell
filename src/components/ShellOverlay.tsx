import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import {
  Battery,
  BatteryCharging,
  Bell,
  BellOff,
  Cable,
  ChevronRight,
  ChevronUp,
  Columns2,
  Disc3,
  ExternalLink,
  LayoutGrid,
  Monitor,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  XCircle,
} from "lucide-react";
import { getGlassPanelStyle, resolveWidgetBgOpacity } from "../lib/glassStyle";
import {
  closeWindowByHwnd,
  DEFAULT_SHELL_STATE,
  executePowerAction,
  focusOrToggleWindow,
  focusWindowStrict,
  getMediaSession,
  getSystemStatus,
  getWindowsNotifications,
  isBootComplete,
  launchTarget,
  listOpenWindows,
  loadShellState,
  mediaControlAction,
  quitMilkyShell,
  saveShellState,
  setOverlayClickthrough,
  setOverlayInteractiveRects,
  tileOpenWindows,
  toggleShowDesktop,
} from "../lib/tauri";
import {
  DockAppItem,
  FullscreenGuardEvent,
  MediaSessionInfo,
  NotificationsSnapshot,
  OpenWindowInfo,
  OverlayRect,
  ShellState,
  SystemStatusInfo,
  TileLayout,
  TransparencyWidgetId,
} from "../types/shell";
import { AppGlyph } from "./AppGlyph";
import { BackgroundAppsPopover } from "./BackgroundAppsPopover";
import { ErrorBoundary } from "./ErrorBoundary";
import { NotificationsPopover } from "./NotificationsPopover";
import { QuickSettingsPopover } from "./QuickSettingsPopover";
import { StartMenuPopover } from "./StartMenuPopover";
import { WindowSwitcherOverlay } from "./WindowSwitcherOverlay";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

interface DockContextState {
  x: number;
  title: string;
  target: string;
  iconDataUrl?: string | null;
  isPinned: boolean;
  pinnedId?: string;
  openWindow?: OpenWindowInfo;
}

function exeMatchesPinned(win: OpenWindowInfo, pinned: DockAppItem): boolean {
  const proc = win.processName.toLowerCase();
  const tgt = pinned.target.toLowerCase();
  const baseTarget = tgt.split(/[\\/]/).pop() ?? tgt;

  if (!proc) return false;
  if (proc === baseTarget) return true;
  if (baseTarget === "wt.exe" && proc === "windowsterminal.exe") return true;
  if (baseTarget.startsWith("ms-settings:") && proc === "systemsettings.exe") return true;
  if (baseTarget.endsWith(".lnk")) {
    const stem = baseTarget.replace(/\.lnk$/, "");
    return proc.includes(stem) || win.title.toLowerCase().includes(stem);
  }
  return false;
}

export function ShellOverlay() {
  const [bootComplete, setBootComplete] = useState(false);
  const [shellState, setShellState] = useState<ShellState>(DEFAULT_SHELL_STATE);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [winXOpen, setWinXOpen] = useState(false);
  const [winXShutdownOpen, setWinXShutdownOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [bgTrayOpen, setBgTrayOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [dndEnabled, setDndEnabled] = useState(false);
  const [notifSnapshot, setNotifSnapshot] = useState<NotificationsSnapshot>({
    supported: true,
    accessStatus: "unspecified",
    items: [],
    error: null,
  });
  const [fullscreenGuard, setFullscreenGuard] = useState<FullscreenGuardEvent>({
    isExclusiveFullscreen: false,
    isCoveringDock: false,
    foregroundTitle: "",
    qunsState: "accepts_notifications",
    unloadTriggered: false,
  });
  const [edgePeek, setEdgePeek] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{
    x: number;
    title: string;
    windows: OpenWindowInfo[];
  } | null>(null);
  const [hoverTooltip, setHoverTooltip] = useState<{
    x: number;
    label: string;
  } | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [switcherWindows, setSwitcherWindows] = useState<OpenWindowInfo[]>([]);
  const [switcherIdx, setSwitcherIdx] = useState(0);
  const [desktopShown, setDesktopShown] = useState(false);
  const [contextMenu, setContextMenu] = useState<DockContextState | null>(null);

  const switcherOpenRef = useRef(false);
  const switcherWindowsRef = useRef<OpenWindowInfo[]>([]);
  const switcherIdxRef = useRef(0);
  const openWindowsRef = useRef<OpenWindowInfo[]>([]);

  // Live Increment 4 + Windows Tracking State
  const [openWindows, setOpenWindows] = useState<OpenWindowInfo[]>([]);
  const [media, setMedia] = useState<MediaSessionInfo>({
    hasSession: false,
    title: "",
    artist: "",
    sourceApp: "",
    isPlaying: false,
    thumbnailDataUrl: null,
  });
  const [sysStatus, setSysStatus] = useState<SystemStatusInfo>({
    isConnected: true,
    connectionType: "wifi",
    wifiSsid: "",
    wifiEnabled: true,
    bluetoothSupported: false,
    bluetoothEnabled: false,
    energySaverActive: false,
    airplaneMode: false,
    nightLightEnabled: false,
    mobileHotspotEnabled: false,
    liveCaptionsActive: false,
    brightnessSupported: false,
    brightnessPercent: 100,
    hasBattery: false,
    batteryPercent: 100,
    isCharging: false,
    volumePercent: 65,
    isMuted: false,
    username: "User",
  });

  // Live background-only transparency sync from DesktopCanvas HUD slider
  const [liveDockOpacity, setLiveDockOpacity] = useState<number | null>(null);
  const [isDockSelected, setIsDockSelected] = useState(false);

  const navRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const bgTrayRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const hoverRef = useRef<HTMLDivElement | null>(null);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const ctxRef = useRef<HTMLDivElement | null>(null);
  const winXRef = useRef<HTMLDivElement | null>(null);

  const anyPopoverOpen =
    drawerOpen ||
    winXOpen ||
    trayOpen ||
    bgTrayOpen ||
    notifOpen ||
    switcherOpen ||
    Boolean(contextMenu);

  const allowPeek = fullscreenGuard.qunsState !== "d3d_fullscreen";
  const dockAutoHidden =
    bootComplete &&
    !anyPopoverOpen &&
    fullscreenGuard.isExclusiveFullscreen &&
    !(edgePeek && allowPeek);

  const syncInteractiveRects = useCallback(() => {
    if (!bootComplete) {
      void setOverlayInteractiveRects([]);
      return;
    }
    const rects: OverlayRect[] = [];
    const activeElements = [
      dockAutoHidden ? null : navRef.current,
      popupRef.current,
      trayRef.current,
      bgTrayRef.current,
      notifRef.current,
      hoverRef.current,
      switcherRef.current,
      ctxRef.current,
      winXRef.current,
    ];
    for (const el of activeElements) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        rects.push({
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
        });
      }
    }
    void setOverlayInteractiveRects(rects);
  }, [bootComplete, dockAutoHidden]);

  useEffect(() => {
    syncInteractiveRects();
    const timer = window.setTimeout(syncInteractiveRects, 260);
    return () => window.clearTimeout(timer);
  }, [syncInteractiveRects]);

  useEffect(() => {
    switcherOpenRef.current = switcherOpen;
  }, [switcherOpen]);

  useEffect(() => {
    switcherWindowsRef.current = switcherWindows;
  }, [switcherWindows]);

  useEffect(() => {
    switcherIdxRef.current = switcherIdx;
  }, [switcherIdx]);

  useEffect(() => {
    openWindowsRef.current = openWindows;
  }, [openWindows]);

  const sortWindowsFgFirst = useCallback((wins: OpenWindowInfo[]) => {
    const copy = [...wins];
    copy.sort((a, b) => Number(b.isForeground) - Number(a.isForeground));
    return copy;
  }, []);

  const openSwitcherSnapshot = useCallback(
    async (stepDelta: number | null) => {
      let currentList = switcherWindowsRef.current;
      if (!switcherOpenRef.current || currentList.length === 0) {
        let fresh = openWindowsRef.current;
        try {
          const live = await listOpenWindows();
          if (live.length > 0) fresh = live;
        } catch {
          // Use latest cached list
        }
        currentList = sortWindowsFgFirst(fresh);
        switcherWindowsRef.current = currentList;
        setSwitcherWindows(currentList);
        const startIdx =
          currentList.length > 1 && stepDelta !== null
            ? ((stepDelta % currentList.length) + currentList.length) %
              currentList.length
            : 0;
        switcherIdxRef.current = startIdx;
        setSwitcherIdx(startIdx);
      } else if (stepDelta !== null && currentList.length > 0) {
        const nextIdx =
          (((switcherIdxRef.current + stepDelta) % currentList.length) +
            currentList.length) %
          currentList.length;
        switcherIdxRef.current = nextIdx;
        setSwitcherIdx(nextIdx);
      }

      setDrawerOpen(false);
      setTrayOpen(false);
      setBgTrayOpen(false);
      setNotifOpen(false);
      setHoverPreview(null);
      setContextMenu(null);
      switcherOpenRef.current = true;
      setSwitcherOpen(true);
    },
    [sortWindowsFgFirst]
  );

  useEffect(() => {
    void setOverlayClickthrough(true);
    void loadShellState()
      .then((loaded) => setShellState(loaded))
      .catch(() => {});

    let unlistenBoot: (() => void) | undefined;
    let unlistenState: (() => void) | undefined;
    let unlistenDockOpacity: (() => void) | undefined;
    let unlistenSelectedWidget: (() => void) | undefined;
    let unlistenAltStep: (() => void) | undefined;
    let unlistenAltCommit: (() => void) | undefined;
    let unlistenAltCancel: (() => void) | undefined;
    let unlistenToggleSwitcher: (() => void) | undefined;
    let unlistenFullscreenGuard: (() => void) | undefined;
    let unlistenEdgePeek: (() => void) | undefined;

    if ("__TAURI_INTERNALS__" in window) {
      void listen<FullscreenGuardEvent>("milkyshell:fullscreen-guard", (event) => {
        if (event.payload) {
          setFullscreenGuard(event.payload);
        }
      }).then((fn) => {
        unlistenFullscreenGuard = fn;
      });
      void listen<boolean>("milkyshell:dock-edge-peek", (event) => {
        if (typeof event.payload === "boolean") {
          setEdgePeek(event.payload);
        }
      }).then((fn) => {
        unlistenEdgePeek = fn;
      });
      void isBootComplete().then((done) => {
        if (done) setBootComplete(true);
      });
      void listen("milkyshell:boot-complete", () => {
        setBootComplete(true);
      }).then((fn) => {
        unlistenBoot = fn;
      });
      void listen<ShellState>("milkyshell:state-updated", (event) => {
        if (event.payload) {
          setShellState({ ...DEFAULT_SHELL_STATE, ...event.payload });
          setLiveDockOpacity(null);
        }
      }).then((fn) => {
        unlistenState = fn;
      });
      void listen<number>("milkyshell:live-dock-opacity", (event) => {
        if (typeof event.payload === "number") {
          setLiveDockOpacity(event.payload);
        }
      }).then((fn) => {
        unlistenDockOpacity = fn;
      });
      void listen<TransparencyWidgetId>(
        "milkyshell:selected-widget-changed",
        (event) => {
          setIsDockSelected(event.payload === "bottom-dock");
        }
      ).then((fn) => {
        unlistenSelectedWidget = fn;
      });
      void listen<number>("milkyshell:alt-tab-step", (event) => {
        const delta = typeof event.payload === "number" ? event.payload : 1;
        void openSwitcherSnapshot(delta);
      }).then((fn) => {
        unlistenAltStep = fn;
      });
      void listen("milkyshell:alt-tab-commit", () => {
        const list = switcherWindowsRef.current;
        const target = list[switcherIdxRef.current];
        switcherOpenRef.current = false;
        setSwitcherOpen(false);
        if (target) {
          void focusWindowStrict(target.hwnd);
        }
      }).then((fn) => {
        unlistenAltCommit = fn;
      });
      void listen("milkyshell:alt-tab-cancel", () => {
        switcherOpenRef.current = false;
        setSwitcherOpen(false);
      }).then((fn) => {
        unlistenAltCancel = fn;
      });
      void listen("milkyshell:toggle-switcher", () => {
        if (switcherOpenRef.current) {
          switcherOpenRef.current = false;
          setSwitcherOpen(false);
        } else {
          void openSwitcherSnapshot(null);
        }
      }).then((fn) => {
        unlistenToggleSwitcher = fn;
      });
    } else {
      setBootComplete(true);
    }

    return () => {
      unlistenBoot?.();
      unlistenState?.();
      unlistenDockOpacity?.();
      unlistenSelectedWidget?.();
      unlistenAltStep?.();
      unlistenAltCommit?.();
      unlistenAltCancel?.();
      unlistenToggleSwitcher?.();
      unlistenFullscreenGuard?.();
      unlistenEdgePeek?.();
    };
  }, [openSwitcherSnapshot]);

  const refreshNotifications = useCallback(async (requestAccess = false) => {
    try {
      const snap = await getWindowsNotifications(requestAccess);
      setNotifSnapshot(snap);
    } catch {
      // Ignore transient WinRT listener errors
    }
  }, []);

  // Poll live running Windows, GSMTC Media, Notifications, and System Tray status once booted
  useEffect(() => {
    if (!bootComplete) return;
    let cancelled = false;

    const refreshFast = async () => {
      try {
        const [wins, m] = await Promise.all([
          listOpenWindows(),
          getMediaSession(),
        ]);
        if (!cancelled) {
          setOpenWindows(wins);
          setMedia(m);
        }
      } catch {
        // Ignore transient WinRT / Win32 read errors
      }
    };

    const refreshSystem = async () => {
      try {
        const sys = await getSystemStatus();
        if (!cancelled) setSysStatus(sys);
        if (!fullscreenGuard.isExclusiveFullscreen) {
          const snap = await getWindowsNotifications(false);
          if (!cancelled) setNotifSnapshot(snap);
        }
      } catch {
        // Ignore transient audio/WinRT endpoint errors
      }
    };

    void refreshFast();
    void refreshSystem();

    const fastTimer = window.setInterval(() => void refreshFast(), 950);
    const sysTimer = window.setInterval(() => void refreshSystem(), 2600);

    return () => {
      cancelled = true;
      window.clearInterval(fastTimer);
      window.clearInterval(sysTimer);
    };
  }, [bootComplete, fullscreenGuard.isExclusiveFullscreen]);

  // Re-sync hit-test bounding boxes whenever overlay geometry changes
  useEffect(() => {
    syncInteractiveRects();
    const raf = requestAnimationFrame(syncInteractiveRects);
    const t1 = window.setTimeout(syncInteractiveRects, 80);
    const t2 = window.setTimeout(syncInteractiveRects, 280);

    const observer = new ResizeObserver(() => syncInteractiveRects());
    for (const el of [
      navRef.current,
      popupRef.current,
      trayRef.current,
      bgTrayRef.current,
      notifRef.current,
      hoverRef.current,
      switcherRef.current,
      ctxRef.current,
      winXRef.current,
    ]) {
      if (el) observer.observe(el);
    }
    window.addEventListener("resize", syncInteractiveRects);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      observer.disconnect();
      window.removeEventListener("resize", syncInteractiveRects);
    };
  }, [
    syncInteractiveRects,
    bootComplete,
    dockAutoHidden,
    drawerOpen,
    trayOpen,
    bgTrayOpen,
    notifOpen,
    hoverPreview,
    switcherOpen,
    contextMenu,
    winXOpen,
    shellState.pinnedApps.length,
    openWindows.length,
    media.hasSession,
    sysStatus.hasBattery,
  ]);

  const updatePinnedApps = (
    updater: (prev: DockAppItem[]) => DockAppItem[]
  ) => {
    setShellState((prev) => {
      const next: ShellState = {
        ...prev,
        pinnedApps: updater(prev.pinnedApps),
      };
      void saveShellState(next);
      return next;
    });
  };

  const handleTogglePinApp = (app: {
    name: string;
    target: string;
    iconDataUrl?: string | null;
  }) => {
    const normalized = app.target.trim().toLowerCase();
    const exists = shellState.pinnedApps.some(
      (p) => p.target.trim().toLowerCase() === normalized
    );
    if (exists) {
      updatePinnedApps((prev) =>
        prev.filter((p) => p.target.trim().toLowerCase() !== normalized)
      );
    } else {
      updatePinnedApps((prev) => [
        ...prev,
        {
          id: `pin-${Date.now()}`,
          name: app.name,
          target: app.target,
          iconDataUrl: app.iconDataUrl ?? null,
          fallbackIcon: app.name.toLowerCase(),
        },
      ]);
    }
  };

  // Match pinned apps against live opened windows + list remaining opened apps
  const { pinnedWithWindows, unpinnedOpenWindows } = useMemo(() => {
    const claimedHwnds = new Set<number>();

    const pinnedMerged = shellState.pinnedApps.map((pinned) => {
      const matches = openWindows.filter((w) => exeMatchesPinned(w, pinned));
      for (const m of matches) claimedHwnds.add(m.hwnd);
      const primary =
        matches.find((m) => m.isForeground) ?? matches[0] ?? undefined;
      return {
        pinned,
        matches,
        primary,
      };
    });

    const unpinned = openWindows.filter((w) => !claimedHwnds.has(w.hwnd));
    return { pinnedWithWindows: pinnedMerged, unpinnedOpenWindows: unpinned };
  }, [shellState.pinnedApps, openWindows]);

  const handleSelectDockBackground = () => {
    if ("__TAURI_INTERNALS__" in window) {
      void emitTo("desktop-canvas", "milkyshell:select-widget", "bottom-dock");
    }
  };

  const openContextForDock = (
    e: React.MouseEvent,
    state: Omit<DockContextState, "x">
  ) => {
    e.preventDefault();
    setDrawerOpen(false);
    setTrayOpen(false);
    setBgTrayOpen(false);
    setNotifOpen(false);
    setHoverPreview(null);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const clampedX = Math.max(120, Math.min(window.innerWidth - 120, center));
    setContextMenu({ ...state, x: clampedX });
  };

  const scheduleHoverPreview = (
    e: React.MouseEvent,
    title: string,
    windows: OpenWindowInfo[],
    tooltipText?: string
  ) => {
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const clampedX = Math.max(120, Math.min(window.innerWidth - 120, r.left + r.width / 2));
    if (windows.length <= 1 && !windows.some((w) => w.progressLabel || w.isTransferDialog)) {
      setHoverPreview(null);
      setHoverTooltip({ x: clampedX, label: tooltipText || title });
      return;
    }
    setHoverTooltip(null);
    setHoverPreview({ x: clampedX, title, windows });
  };

  const clearHoverPreviewSoon = () => {
    setHoverTooltip(null);
    if (hoverCloseTimerRef.current) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setHoverPreview(null);
    }, 180);
  };

  const bottomDockOpacity =
    liveDockOpacity ?? resolveWidgetBgOpacity(shellState, "bottom-dock");
  const dockStyle = getGlassPanelStyle(bottomDockOpacity, "dark", isDockSelected);
  const hardenedDockStyle: React.CSSProperties = {
    ...dockStyle,
    background:
      bottomDockOpacity >= 35
        ? "linear-gradient(155deg, rgba(16, 20, 32, 0.88) 0%, rgba(12, 16, 28, 0.84) 100%)"
        : dockStyle.background,
    backdropFilter: "blur(26px) saturate(165%)",
    WebkitBackdropFilter: "blur(26px) saturate(165%)",
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        pointerEvents: "none",
      }}
    >
      {/* Bottom Popovers + Pill Dock */}
      <div
        style={{
          position: "fixed",
          inset: 0,
          pointerEvents: "none",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "flex-end",
          paddingBottom: 12,
          gap: 10,
        }}
      >
        {/* Dock Context Menu (Pin/Unpin, Focus, Transparency, Close) */}
        <AnimatePresence>
          {bootComplete && contextMenu && (
            <motion.div
              ref={ctxRef}
              initial={{ opacity: 0, y: 8, scale: 0.95 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.95 }}
              transition={SPRING_SPEC}
              onAnimationComplete={syncInteractiveRects}
              className="glossy-panel-dark"
              style={{
                position: "fixed",
                bottom: "calc(var(--taskbar-height) + 22px)",
                left: contextMenu.x,
                transform: "translateX(-50%)",
                pointerEvents: "auto",
                minWidth: 196,
                borderRadius: 18,
                padding: 8,
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  color: "rgba(255,255,255,0.68)",
                  padding: "3px 8px 5px",
                  borderBottom: "1px solid rgba(255,255,255,0.12)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  maxWidth: 220,
                }}
              >
                {contextMenu.title}
              </div>

              {contextMenu.openWindow && (
                <button
                  onClick={() => {
                    void focusOrToggleWindow(contextMenu.openWindow!.hwnd);
                    setContextMenu(null);
                  }}
                  style={ctxBtnStyle}
                >
                  <ExternalLink size={13} />
                  <span>
                    {contextMenu.openWindow.isForeground
                      ? "Minimize Window"
                      : "Focus Window"}
                  </span>
                </button>
              )}

              {contextMenu.target && (
                <button
                  onClick={() => {
                    void launchTarget(contextMenu.target);
                    setContextMenu(null);
                  }}
                  style={ctxBtnStyle}
                >
                  <ExternalLink size={13} />
                  <span>Open New Window</span>
                </button>
              )}

              {contextMenu.target && (
                <button
                  onClick={() => {
                    handleTogglePinApp({
                      name: contextMenu.title,
                      target: contextMenu.target,
                      iconDataUrl: contextMenu.iconDataUrl,
                    });
                    setContextMenu(null);
                  }}
                  style={ctxBtnStyle}
                >
                  {contextMenu.isPinned ? (
                    <>
                      <PinOff size={13} />
                      <span>Unpin from Dock</span>
                    </>
                  ) : (
                    <>
                      <Pin size={13} />
                      <span>Pin to Bottom Dock</span>
                    </>
                  )}
                </button>
              )}

              <button
                onClick={() => {
                  handleSelectDockBackground();
                  setContextMenu(null);
                }}
                style={ctxBtnStyle}
              >
                <SlidersHorizontal size={13} />
                <span>Adjust Dock Background</span>
              </button>

              {contextMenu.openWindow && (
                <button
                  onClick={() => {
                    void closeWindowByHwnd(contextMenu.openWindow!.hwnd);
                    setContextMenu(null);
                  }}
                  style={{ ...ctxBtnStyle, color: "#fca5a5" }}
                >
                  <XCircle size={13} />
                  <span>Close Window</span>
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Windows Win+X Power User Context Menu (Right-Click Start Button) */}
        <AnimatePresence>
          {bootComplete && winXOpen && (
            <motion.div
              ref={winXRef}
              initial={{ opacity: 0, y: 10, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={SPRING_SPEC}
              onAnimationComplete={syncInteractiveRects}
              className="glossy-panel-dark milk-scroll"
              style={{
                position: "fixed",
                bottom: "calc(var(--taskbar-height) + 22px)",
                left: 16,
                pointerEvents: "auto",
                width: 224,
                maxHeight: "76vh",
                overflowY: "auto",
                borderRadius: 16,
                padding: 7,
                display: "flex",
                flexDirection: "column",
                gap: 2,
                zIndex: 98,
                background:
                  "linear-gradient(155deg, rgba(24, 28, 38, 0.96) 0%, rgba(16, 20, 28, 0.94) 100%)",
              }}
            >
              {(
                [
                  { label: "Installed apps", target: "ms-settings:appsfeatures" },
                  { label: "Mobility Center", target: "mblctr.exe" },
                  { label: "Power Options", target: "ms-settings:powersleep" },
                  { label: "Event Viewer", target: "eventvwr.msc" },
                  { label: "System", target: "ms-settings:about" },
                  { label: "Device Manager", target: "devmgmt.msc" },
                  { label: "Network Connections", target: "ncpa.cpl" },
                  { label: "Disk Management", target: "diskmgmt.msc" },
                  { label: "Computer Management", target: "compmgmt.msc" },
                  { label: "Terminal", target: "wt.exe" },
                  { label: "PowerShell", target: "powershell.exe" },
                ] as const
              ).map((entry) => (
                <button
                  key={entry.label}
                  onClick={() => {
                    void launchTarget(entry.target);
                    setWinXOpen(false);
                  }}
                  style={ctxBtnStyle}
                >
                  <span>{entry.label}</span>
                </button>
              ))}

              <div
                style={{
                  height: 1,
                  background: "rgba(255,255,255,0.12)",
                  margin: "4px 6px",
                }}
              />

              {(
                [
                  { label: "Task Manager", target: "taskmgr.exe" },
                  { label: "Settings", target: "ms-settings:" },
                  { label: "File Explorer", target: "explorer.exe" },
                ] as const
              ).map((entry) => (
                <button
                  key={entry.label}
                  onClick={() => {
                    void launchTarget(entry.target);
                    setWinXOpen(false);
                  }}
                  style={ctxBtnStyle}
                >
                  <span>{entry.label}</span>
                </button>
              ))}

              <button
                onClick={() => {
                  setWinXOpen(false);
                  setDrawerOpen(true);
                }}
                style={ctxBtnStyle}
              >
                <span>Search</span>
              </button>

              <button
                onClick={() => {
                  void launchTarget("shell:::{2559a1f3-21d7-11d4-bdaf-00c04f60b9f0}");
                  setWinXOpen(false);
                }}
                style={ctxBtnStyle}
              >
                <span>Run</span>
              </button>

              <div
                style={{
                  height: 1,
                  background: "rgba(255,255,255,0.12)",
                  margin: "4px 6px",
                }}
              />

              <button
                onClick={() => setWinXShutdownOpen((v) => !v)}
                style={{
                  ...ctxBtnStyle,
                  justifyContent: "space-between",
                }}
              >
                <span>Shut down or sign out</span>
                <ChevronRight size={13} opacity={0.75} />
              </button>

              {winXShutdownOpen && (
                <div
                  style={{
                    marginLeft: 8,
                    paddingLeft: 8,
                    borderLeft: "1px solid rgba(255,255,255,0.16)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 2,
                  }}
                >
                  <button
                    onClick={() => {
                      void executePowerAction("signout");
                      setWinXOpen(false);
                    }}
                    style={ctxBtnStyle}
                  >
                    <span>Sign out</span>
                  </button>
                  <button
                    onClick={() => {
                      void executePowerAction("sleep");
                      setWinXOpen(false);
                    }}
                    style={ctxBtnStyle}
                  >
                    <span>Sleep</span>
                  </button>
                  <button
                    onClick={() => {
                      void executePowerAction("restart");
                      setWinXOpen(false);
                    }}
                    style={ctxBtnStyle}
                  >
                    <span>Restart</span>
                  </button>
                  <button
                    onClick={() => {
                      void executePowerAction("shutdown");
                      setWinXOpen(false);
                    }}
                    style={{ ...ctxBtnStyle, color: "#fca5a5" }}
                  >
                    <span>Shut down</span>
                  </button>
                  <button
                    onClick={() => {
                      void quitMilkyShell();
                    }}
                    style={{ ...ctxBtnStyle, color: "#93c5fd" }}
                  >
                    <span>Restore Taskbar &amp; Quit</span>
                  </button>
                </div>
              )}

              <button
                onClick={() => {
                  void toggleShowDesktop().then((shown) => setDesktopShown(shown));
                  setWinXOpen(false);
                }}
                style={ctxBtnStyle}
              >
                <span>Desktop</span>
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Smart Alt+Tab Glossy Window Switcher & Auto-Tiler */}
        <AnimatePresence>
          {bootComplete && switcherOpen && (
            <WindowSwitcherOverlay
              panelRef={switcherRef}
              windows={switcherWindows}
              selectedIndex={switcherIdx}
              onSelectIndex={(idx) => {
                switcherIdxRef.current = idx;
                setSwitcherIdx(idx);
              }}
              onFocusWindow={(hwnd) => {
                switcherOpenRef.current = false;
                setSwitcherOpen(false);
                void focusWindowStrict(hwnd);
              }}
              onTileLayout={async (layout: TileLayout) =>
                await tileOpenWindows(layout)
              }
              onClose={() => {
                switcherOpenRef.current = false;
                setSwitcherOpen(false);
              }}
              onLayoutSync={syncInteractiveRects}
            />
          )}
        </AnimatePresence>

        {/* ^ Up-Arrow Background Tasks & Tray Overflow Popover */}
        <AnimatePresence>
          {bootComplete && bgTrayOpen && (
            <BackgroundAppsPopover
              panelRef={bgTrayRef}
              onClose={() => setBgTrayOpen(false)}
              onLayoutSync={syncInteractiveRects}
            />
          )}
        </AnimatePresence>

        {/* Full 2-Page Windows 11 Quick Settings Control Center */}
        <AnimatePresence>
          {bootComplete && trayOpen && (
            <QuickSettingsPopover
              panelRef={trayRef}
              sysStatus={sysStatus}
              onPatchStatus={(patch) =>
                setSysStatus((prev) => ({ ...prev, ...patch }))
              }
              onClose={() => setTrayOpen(false)}
              onLayoutSync={syncInteractiveRects}
            />
          )}
        </AnimatePresence>

        {/* Full Start Menu Popover (Apps + Quick Places + Settings/Autostart + Power) */}
        <AnimatePresence>
          {bootComplete && drawerOpen && (
            <StartMenuPopover
              panelRef={popupRef}
              pinnedApps={shellState.pinnedApps}
              username={sysStatus.username}
              onClose={() => setDrawerOpen(false)}
              onTogglePinApp={handleTogglePinApp}
              onLayoutSync={syncInteractiveRects}
            />
          )}
        </AnimatePresence>

        {/* Windows Notifications Popover */}
        <AnimatePresence>
          {bootComplete && notifOpen && (
            <ErrorBoundary label="Notifications" compact>
              <NotificationsPopover
                panelRef={notifRef}
                snapshot={notifSnapshot}
                dndEnabled={dndEnabled}
                onToggleDnd={() => setDndEnabled((v) => !v)}
                onRefresh={refreshNotifications}
                onClose={() => setNotifOpen(false)}
                onLayoutSync={syncInteractiveRects}
              />
            </ErrorBoundary>
          )}
        </AnimatePresence>

        {/* Grouped Multi-Window / Transfer Progress Hover Preview */}
        <AnimatePresence>
          {bootComplete && hoverPreview && !anyPopoverOpen && (
            <motion.div
              ref={hoverRef}
              onMouseEnter={() => {
                if (hoverCloseTimerRef.current) {
                  window.clearTimeout(hoverCloseTimerRef.current);
                }
              }}
              onMouseLeave={clearHoverPreviewSoon}
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 6, scale: 0.96 }}
              transition={SPRING_SPEC}
              onAnimationComplete={syncInteractiveRects}
              className="glossy-panel-dark"
              style={{
                position: "fixed",
                bottom: "calc(var(--taskbar-height) + 22px)",
                left: hoverPreview.x,
                transform: "translateX(-50%)",
                pointerEvents: "auto",
                width: 278,
                borderRadius: 16,
                padding: 9,
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div style={{ fontSize: 10.5, fontWeight: 700, color: "rgba(255,255,255,0.68)", padding: "0 4px" }}>
                {hoverPreview.title} ({hoverPreview.windows.length})
              </div>
              {hoverPreview.windows.map((w) => (
                <div
                  key={w.hwnd}
                  style={{
                    borderRadius: 11,
                    padding: "6px 8px",
                    background: w.isForeground ? "rgba(76, 194, 255, 0.2)" : "rgba(255,255,255,0.08)",
                    border: "1px solid rgba(255,255,255,0.12)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 }}>
                    <button
                      onClick={() => {
                        void focusOrToggleWindow(w.hwnd);
                        setHoverPreview(null);
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        border: "none",
                        background: "transparent",
                        color: "#ffffff",
                        textAlign: "left",
                        fontSize: 11.5,
                        fontWeight: 600,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        cursor: "pointer",
                        padding: 0,
                      }}
                    >
                      {w.title}
                    </button>
                    <button
                      onClick={() => {
                        void closeWindowByHwnd(w.hwnd);
                        setHoverPreview(null);
                      }}
                      title="Close window"
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "#fca5a5",
                        cursor: "pointer",
                        padding: 0,
                        display: "flex",
                      }}
                    >
                      <XCircle size={12} />
                    </button>
                  </div>
                  {(w.progressPercent != null || w.progressLabel) && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                      <div style={{ fontSize: 10, color: "#4ade80", fontWeight: 680 }}>
                        {w.progressLabel || `${w.progressPercent}%`}
                      </div>
                      <div style={{ height: 4, borderRadius: 999, background: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
                        <div
                          style={{
                            width: `${w.progressPercent ?? 60}%`,
                            height: "100%",
                            borderRadius: 999,
                            background: "linear-gradient(90deg, #22c55e, #38bdf8)",
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Compact Clean Floating Hover Tooltip Above Dock Icons */}
        <AnimatePresence>
          {bootComplete && hoverTooltip && !hoverPreview && !anyPopoverOpen && (
            <motion.div
              initial={{ opacity: 0, y: 4, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 3, scale: 0.96 }}
              transition={{ duration: 0.12 }}
              className="glossy-panel-dark"
              style={{
                position: "fixed",
                bottom: "calc(var(--taskbar-height) + 18px)",
                left: hoverTooltip.x,
                transform: "translateX(-50%)",
                pointerEvents: "none",
                maxWidth: 260,
                padding: "4px 10px",
                borderRadius: 999,
                fontSize: 11,
                fontWeight: 620,
                color: "#ffffff",
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
                zIndex: 60,
              }}
            >
              {hoverTooltip.label}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Bottom Floating Pill Dock: Start + Pinned & Opened Windows + Live Media + Notifications + System Indicators */}
        <motion.nav
          ref={navRef}
          onPointerDown={(e) => {
            const el = e.target as HTMLElement | null;
            if (el && !el.closest("button, input")) {
              handleSelectDockBackground();
            }
          }}
          initial={{ opacity: 0, y: 28, scale: 0.96 }}
          animate={
            bootComplete && !dockAutoHidden
              ? { opacity: 1, y: 0, scale: 1 }
              : { opacity: 0, y: 96, scale: 0.96 }
          }
          transition={SPRING_SPEC}
          onAnimationComplete={syncInteractiveRects}
          className="glossy-panel-dark"
          style={{
            ...hardenedDockStyle,
            pointerEvents: bootComplete && !dockAutoHidden ? "auto" : "none",
            height: "var(--taskbar-height)",
            maxWidth: "min(96vw, 1520px)",
            borderRadius: 999,
            padding: "0 clamp(8px, 0.85vw, 14px)",
            display: "flex",
            alignItems: "center",
            gap: "clamp(5px, 0.6vw, 9px)",
            overflow: "visible",
          }}
        >
          {/* Start Menu Button (Left-Click: Drawer, Right-Click: Win+X Power User Menu) */}
          <motion.button
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => {
              setContextMenu(null);
              setWinXOpen(false);
              setTrayOpen(false);
              setBgTrayOpen(false);
              setNotifOpen(false);
              setHoverPreview(null);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setDrawerOpen((v) => !v);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setContextMenu(null);
              setDrawerOpen(false);
              setTrayOpen(false);
              setBgTrayOpen(false);
              setNotifOpen(false);
              setHoverPreview(null);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setWinXShutdownOpen(false);
              setWinXOpen((v) => !v);
            }}
            title="Start Menu (Left-Click: Apps · Right-Click: Win+X)"
            style={{
              width: "clamp(34px, 4.1vh, 40px)",
              height: "clamp(34px, 4.1vh, 40px)",
              borderRadius: 999,
              border: drawerOpen
                ? "1px solid rgba(255,255,255,0.6)"
                : "1px solid rgba(255,255,255,0.28)",
              background: drawerOpen
                ? "linear-gradient(145deg, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.16) 100%)"
                : "linear-gradient(145deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.08) 100%)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
              padding: 0,
            }}
          >
            <LayoutGrid size={17} />
          </motion.button>

          {/* Glossy Window Switcher & Auto-Tile Trigger */}
          <motion.button
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => {
              if (switcherOpen) {
                switcherOpenRef.current = false;
                setSwitcherOpen(false);
              } else {
                void openSwitcherSnapshot(null);
              }
            }}
            title="Window Switcher & Auto-Tile (Alt+Tab / Alt+`)"
            style={{
              width: "clamp(32px, 3.8vh, 36px)",
              height: "clamp(32px, 3.8vh, 36px)",
              borderRadius: 999,
              border: switcherOpen
                ? "1px solid rgba(96, 205, 255, 0.72)"
                : "1px solid rgba(255,255,255,0.2)",
              background: switcherOpen
                ? "rgba(76, 194, 255, 0.28)"
                : "rgba(255,255,255,0.1)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
              padding: 0,
            }}
          >
            <Columns2 size={15} />
          </motion.button>

          <div style={dividerStyle} />

          {/* Unified Pinned Applications + Running Opened Windows (with Transfer Progress + Hover Preview) */}
          <div
            className="milk-scroll"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "clamp(5px, 0.55vw, 8px)",
              flex: "1 1 auto",
              minWidth: 0,
              overflowX: "auto",
              overflowY: "hidden",
              padding: "4px 2px",
              scrollbarWidth: "none",
            }}
          >
            {pinnedWithWindows.map(({ pinned, matches, primary }) => {
              const isOpen = matches.length > 0;
              const isFocused = Boolean(primary?.isForeground);
              const progressMatch =
                matches.find((m) => m.progressPercent != null) ??
                matches.find((m) => m.progressLabel);
              const transferProgress = progressMatch?.progressPercent ?? null;
              const transferLabel = progressMatch?.progressLabel ?? null;

              return (
                <DockAppButton
                  key={pinned.id}
                  name={pinned.name}
                  target={pinned.target}
                  iconDataUrl={pinned.iconDataUrl ?? primary?.iconDataUrl}
                  fallbackIcon={pinned.fallbackIcon}
                  tooltip={
                    transferLabel
                      ? `${pinned.name} — ${transferLabel}`
                      : primary
                        ? `${pinned.name} — ${primary.title}`
                        : pinned.name
                  }
                  isOpen={isOpen}
                  isFocused={isFocused}
                  windowCount={matches.length}
                  progressPercent={transferProgress}
                  hasActiveTransfer={Boolean(transferLabel)}
                  onMouseEnter={(e) =>
                    scheduleHoverPreview(
                      e,
                      pinned.name,
                      matches,
                      transferLabel
                        ? `${pinned.name} — ${transferLabel}`
                        : primary
                          ? `${pinned.name} — ${primary.title}`
                          : pinned.name
                    )
                  }
                  onMouseLeave={clearHoverPreviewSoon}
                  onClick={() => {
                    setContextMenu(null);
                    setHoverPreview(null);
                    if (progressMatch && progressMatch.hwnd !== primary?.hwnd && matches.length > 1) {
                      void focusOrToggleWindow(progressMatch.hwnd);
                    } else if (primary) {
                      void focusOrToggleWindow(primary.hwnd);
                    } else {
                      void launchTarget(pinned.target);
                    }
                  }}
                  onContextMenu={(e) =>
                    openContextForDock(e, {
                      title: pinned.name,
                      target: pinned.target,
                      iconDataUrl: pinned.iconDataUrl ?? primary?.iconDataUrl,
                      isPinned: true,
                      pinnedId: pinned.id,
                      openWindow: primary,
                    })
                  }
                />
              );
            })}

            {unpinnedOpenWindows.length > 0 && <div style={subDividerStyle} />}

            {unpinnedOpenWindows.map((win) => (
              <DockAppButton
                key={`win-${win.hwnd}`}
                name={win.title}
                target={win.exePath || win.processName}
                iconDataUrl={win.iconDataUrl}
                fallbackIcon={win.processName}
                tooltip={
                  win.progressLabel
                    ? `${win.title} (${win.progressLabel})`
                    : `${win.title} (Right-click to Pin)`
                }
                isOpen={true}
                isFocused={win.isForeground}
                windowCount={1}
                progressPercent={win.progressPercent ?? null}
                hasActiveTransfer={Boolean(win.progressLabel || win.isTransferDialog)}
                onMouseEnter={(e) =>
                  scheduleHoverPreview(
                    e,
                    win.title,
                    [win],
                    win.progressLabel ? `${win.title} (${win.progressLabel})` : win.title
                  )
                }
                onMouseLeave={clearHoverPreviewSoon}
                onClick={() => {
                  setContextMenu(null);
                  setHoverPreview(null);
                  void focusOrToggleWindow(win.hwnd);
                }}
                onContextMenu={(e) =>
                  openContextForDock(e, {
                    title: win.title,
                    target: win.exePath || win.processName,
                    iconDataUrl: win.iconDataUrl,
                    isPinned: false,
                    openWindow: win,
                  })
                }
              />
            ))}
          </div>

          <div style={dividerStyle} />

          {/* Increment 4: Live Windows GSMTC Media Controller */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
              padding: "3px 9px 3px 5px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.14)",
              maxWidth: "clamp(132px, 16vw, 235px)",
              height: "clamp(32px, 3.8vh, 36px)",
              flexShrink: 0,
              overflow: "hidden",
            }}
          >
            {media.hasSession && media.thumbnailDataUrl ? (
              <img
                src={media.thumbnailDataUrl}
                alt={media.title}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 7,
                  objectFit: "cover",
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.12)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Disc3
                  size={14}
                  color={media.isPlaying ? "#4ade80" : "rgba(255,255,255,0.72)"}
                />
              </div>
            )}

            {media.hasSession ? (
              <>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 650,
                      color: "#ffffff",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      lineHeight: 1.15,
                    }}
                  >
                    {media.title || media.sourceApp}
                  </div>
                  <div
                    style={{
                      fontSize: 9.5,
                      color: "rgba(255,255,255,0.6)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {media.artist || media.sourceApp}
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
                  <button
                    onClick={() => void mediaControlAction("prev")}
                    title="Previous track"
                    style={mediaBtnStyle}
                  >
                    <SkipBack size={12} />
                  </button>
                  <button
                    onClick={() => void mediaControlAction("toggle")}
                    title={media.isPlaying ? "Pause" : "Play"}
                    style={{
                      ...mediaBtnStyle,
                      background: "rgba(255,255,255,0.2)",
                    }}
                  >
                    {media.isPlaying ? (
                      <Pause size={12} />
                    ) : (
                      <Play size={12} />
                    )}
                  </button>
                  <button
                    onClick={() => void mediaControlAction("next")}
                    title="Next track"
                    style={mediaBtnStyle}
                  >
                    <SkipForward size={12} />
                  </button>
                </div>
              </>
            ) : (
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 560,
                  color: "rgba(255,255,255,0.58)",
                  paddingRight: 4,
                  whiteSpace: "nowrap",
                }}
              >
                No media
              </span>
            )}
          </div>

          {/* ^ Up-Arrow Button: Running Background Apps & Hidden Tasks */}
          <button
            onClick={() => {
              setContextMenu(null);
              setDrawerOpen(false);
              setTrayOpen(false);
              setNotifOpen(false);
              setHoverPreview(null);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setBgTrayOpen((v) => !v);
            }}
            title="Show Background Apps & Tasks"
            style={{
              width: "clamp(28px, 3.2vh, 32px)",
              height: "clamp(32px, 3.8vh, 36px)",
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.16)",
              background: bgTrayOpen
                ? "rgba(255,255,255,0.2)"
                : "rgba(255,255,255,0.08)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              padding: 0,
              flexShrink: 0,
            }}
          >
            <ChevronUp
              size={15}
              style={{
                transform: bgTrayOpen ? "rotate(180deg)" : "none",
                transition: "transform 0.16s ease",
              }}
            />
          </button>

          {/* Increment 4: Live Quick Settings Pill (Wi-Fi, Volume, Battery) */}
          <button
            onClick={() => {
              setContextMenu(null);
              setDrawerOpen(false);
              setBgTrayOpen(false);
              setNotifOpen(false);
              setHoverPreview(null);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setTrayOpen((v) => !v);
            }}
            title="Quick Settings (Wi-Fi, Bluetooth, Brightness, Volume, Power)"
            style={{
              height: "clamp(32px, 3.8vh, 36px)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "0 clamp(8px, 0.8vw, 11px)",
              borderRadius: 999,
              background: trayOpen
                ? "rgba(255,255,255,0.18)"
                : "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.16)",
              color: "#ffffff",
              cursor: "pointer",
              flexShrink: 0,
              whiteSpace: "nowrap",
            }}
          >
            {!sysStatus.isConnected ? (
              <WifiOff size={14} color="#fca5a5" />
            ) : sysStatus.connectionType === "wifi" ? (
              <Wifi size={14} color="rgba(255,255,255,0.9)" />
            ) : (
              <Cable size={14} color="rgba(255,255,255,0.9)" />
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
              {sysStatus.isMuted || sysStatus.volumePercent === 0 ? (
                <VolumeX size={14} color="rgba(255,255,255,0.75)" />
              ) : (
                <Volume2 size={14} color="rgba(255,255,255,0.9)" />
              )}
              <span style={{ fontSize: 11, fontWeight: 620 }}>
                {sysStatus.isMuted ? "0%" : `${sysStatus.volumePercent}%`}
              </span>
            </div>

            {sysStatus.hasBattery && (
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                {sysStatus.isCharging ? (
                  <BatteryCharging size={14} color="#4ade80" />
                ) : (
                  <Battery size={14} color="rgba(255,255,255,0.9)" />
                )}
                <span style={{ fontSize: 11, fontWeight: 620 }}>
                  {sysStatus.batteryPercent}%
                </span>
              </div>
            )}
          </button>

          {/* Windows Notifications Bell & Counter */}
          <motion.button
            whileHover={{ scale: 1.07 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => {
              setContextMenu(null);
              setDrawerOpen(false);
              setTrayOpen(false);
              setBgTrayOpen(false);
              setHoverPreview(null);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setNotifOpen((v) => {
                const next = !v;
                if (next && notifSnapshot.accessStatus !== "allowed") {
                  void refreshNotifications(true);
                }
                return next;
              });
            }}
            title={
              dndEnabled
                ? "Do Not Disturb ON — Click for Notifications"
                : `Windows Notifications (${notifSnapshot.items.length})`
            }
            style={{
              position: "relative",
              width: "clamp(32px, 3.8vh, 36px)",
              height: "clamp(32px, 3.8vh, 36px)",
              padding: 0,
              borderRadius: 999,
              border: notifOpen
                ? "1px solid rgba(96, 205, 255, 0.72)"
                : "1px solid rgba(255,255,255,0.2)",
              background: notifOpen
                ? "rgba(76, 194, 255, 0.28)"
                : "rgba(255,255,255,0.1)",
              color: dndEnabled ? "#fde68a" : "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            {dndEnabled ? <BellOff size={14} /> : <Bell size={14} />}
            {notifSnapshot.items.length > 0 && (
              <span
                style={{
                  position: "absolute",
                  top: -3,
                  right: -3,
                  minWidth: 15,
                  height: 15,
                  padding: "0 3px",
                  borderRadius: 999,
                  background: "#38bdf8",
                  color: "#06121f",
                  fontSize: 9.5,
                  fontWeight: 800,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {notifSnapshot.items.length > 9 ? "9+" : notifSnapshot.items.length}
              </span>
            )}
          </motion.button>

          {/* Show Desktop Button (Minimize / Restore all OS windows cleanly) */}
          <motion.button
            whileHover={{ scale: 1.07 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => {
              setContextMenu(null);
              void toggleShowDesktop().then((shown) => setDesktopShown(shown));
            }}
            title={
              desktopShown
                ? "Restore Minimized Windows"
                : "Show Desktop (Minimize Open Windows)"
            }
            style={{
              width: "clamp(32px, 3.8vh, 36px)",
              height: "clamp(32px, 3.8vh, 36px)",
              padding: 0,
              borderRadius: 999,
              border: desktopShown
                ? "1px solid rgba(96, 205, 255, 0.72)"
                : "1px solid rgba(255,255,255,0.2)",
              background: desktopShown
                ? "rgba(76, 194, 255, 0.28)"
                : "rgba(255,255,255,0.1)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <Monitor size={14} />
          </motion.button>
        </motion.nav>
      </div>
    </div>
  );
}

interface DockAppButtonProps {
  name: string;
  target: string;
  iconDataUrl?: string | null;
  fallbackIcon?: string | null;
  tooltip: string;
  isOpen: boolean;
  isFocused: boolean;
  windowCount?: number;
  progressPercent?: number | null;
  hasActiveTransfer?: boolean;
  onMouseEnter?: (e: React.MouseEvent) => void;
  onMouseLeave?: () => void;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function DockAppButton({
  name,
  target,
  iconDataUrl,
  fallbackIcon,
  tooltip: _tooltip,
  isOpen,
  isFocused,
  windowCount = 0,
  progressPercent = null,
  hasActiveTransfer = false,
  onMouseEnter,
  onMouseLeave,
  onClick,
  onContextMenu,
}: DockAppButtonProps) {
  return (
    <motion.button
      whileHover={{ scale: 1.09, y: -2 }}
      whileTap={{ scale: 0.94 }}
      transition={SPRING_SPEC}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-label={name}
      style={{
        position: "relative",
        width: "clamp(34px, 4.1vh, 40px)",
        height: "clamp(34px, 4.1vh, 40px)",
        flexShrink: 0,
        overflow: "hidden",
        borderRadius: "clamp(10px, 1.3vh, 14px)",
        padding: 0,
        border: isFocused
          ? "1px solid rgba(255,255,255,0.62)"
          : isOpen
            ? "1px solid rgba(255,255,255,0.34)"
            : "1px solid rgba(255,255,255,0.18)",
        background: isFocused
          ? "linear-gradient(155deg, rgba(255,255,255,0.32) 0%, rgba(255,255,255,0.14) 100%)"
          : isOpen
            ? "linear-gradient(155deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.09) 100%)"
            : "linear-gradient(155deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.05) 100%)",
        color: "#ffffff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.28)",
      }}
    >
      {/* Windows 11-style green translucent taskbar fill for active file copy/move/extract/download */}
      {(progressPercent != null || hasActiveTransfer) && (
        <div
          style={{
            position: "absolute",
            left: 0,
            bottom: 0,
            width: `${progressPercent ?? 100}%`,
            height: progressPercent != null ? `${Math.max(22, progressPercent)}%` : "18%",
            background:
              progressPercent != null
                ? "linear-gradient(180deg, rgba(34, 197, 94, 0.34) 0%, rgba(16, 185, 129, 0.56) 100%)"
                : "linear-gradient(90deg, rgba(34, 197, 94, 0.45), rgba(56, 189, 248, 0.55))",
            pointerEvents: "none",
          }}
        />
      )}

      <AppGlyph
        name={name}
        target={target}
        iconDataUrl={iconDataUrl}
        fallbackIcon={fallbackIcon}
        size={20}
      />

      {progressPercent != null && (
        <span
          style={{
            position: "absolute",
            top: 2,
            right: 2,
            fontSize: 8.5,
            fontWeight: 800,
            padding: "0 3px",
            borderRadius: 999,
            background: "rgba(16, 185, 129, 0.92)",
            color: "#052e16",
            lineHeight: 1.25,
          }}
        >
          {progressPercent}%
        </span>
      )}

      {progressPercent == null && windowCount > 1 && (
        <span
          style={{
            position: "absolute",
            top: 2,
            right: 3,
            fontSize: 8.5,
            fontWeight: 800,
            color: "rgba(255,255,255,0.85)",
          }}
        >
          {windowCount}
        </span>
      )}

      {isOpen && (
        <span
          style={{
            position: "absolute",
            bottom: 2,
            width: isFocused ? 14 : 5,
            height: 3,
            borderRadius: 999,
            background: hasActiveTransfer
              ? "#4ade80"
              : isFocused
                ? "#ffffff"
                : "rgba(255,255,255,0.72)",
            boxShadow: isFocused ? "0 0 8px rgba(255,255,255,0.8)" : "none",
            transition: "width 0.16s ease",
          }}
        />
      )}
    </motion.button>
  );
}

const dividerStyle: React.CSSProperties = {
  width: 1,
  height: 24,
  background: "rgba(255,255,255,0.18)",
  flexShrink: 0,
};

const subDividerStyle: React.CSSProperties = {
  width: 1,
  height: 18,
  background: "rgba(255,255,255,0.24)",
  margin: "0 2px",
  flexShrink: 0,
};

const mediaBtnStyle: React.CSSProperties = {
  width: 24,
  height: 24,
  borderRadius: 999,
  border: "none",
  background: "rgba(255,255,255,0.1)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};

const ctxBtnStyle: React.CSSProperties = {
  border: "none",
  background: "transparent",
  color: "#ffffff",
  borderRadius: 10,
  padding: "6px 9px",
  fontSize: 12,
  fontWeight: 560,
  display: "flex",
  alignItems: "center",
  gap: 8,
  textAlign: "left",
  cursor: "pointer",
};
