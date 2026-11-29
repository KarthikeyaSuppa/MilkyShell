import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import {
  Battery,
  BatteryCharging,
  Cable,
  ChevronUp,
  Columns2,
  Disc3,
  ExternalLink,
  Eye,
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
  focusOrToggleWindow,
  focusWindowStrict,
  getMediaSession,
  getSystemStatus,
  isBootComplete,
  launchTarget,
  listOpenWindows,
  loadShellState,
  mediaControlAction,
  restoreNativeTaskbar,
  saveShellState,
  setOverlayClickthrough,
  setOverlayInteractiveRects,
  tileOpenWindows,
  toggleShowDesktop,
} from "../lib/tauri";
import {
  DockAppItem,
  MediaSessionInfo,
  OpenWindowInfo,
  OverlayRect,
  ShellState,
  SystemStatusInfo,
  TileLayout,
  TransparencyWidgetId,
} from "../types/shell";
import { AppGlyph } from "./AppGlyph";
import { BackgroundAppsPopover } from "./BackgroundAppsPopover";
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
  if (baseTarget.endsWith(".lnk")) {
    const stem = baseTarget.replace(/\.lnk$/, "");
    return proc.includes(stem) || win.title.toLowerCase().includes(stem);
  }
  return false;
}

export function ShellOverlay() {
  const [bootComplete, setBootComplete] = useState(false);
  const [shellState, setShellState] = useState<ShellState>(DEFAULT_SHELL_STATE);
  const [taskbarVisibleHint, setTaskbarVisibleHint] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [bgTrayOpen, setBgTrayOpen] = useState(false);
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
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const ctxRef = useRef<HTMLDivElement | null>(null);

  const syncInteractiveRects = useCallback(() => {
    if (!bootComplete) {
      void setOverlayInteractiveRects([]);
      return;
    }
    const rects: OverlayRect[] = [];
    for (const el of [
      navRef.current,
      popupRef.current,
      trayRef.current,
      bgTrayRef.current,
      switcherRef.current,
      ctxRef.current,
    ]) {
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
  }, [bootComplete]);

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

    if ("__TAURI_INTERNALS__" in window) {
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
    };
  }, [openSwitcherSnapshot]);

  // Poll live running Windows, GSMTC Media, and System Tray status once booted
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
      } catch {
        // Ignore transient audio endpoint errors
      }
    };

    void refreshFast();
    void refreshSystem();

    const fastTimer = window.setInterval(() => void refreshFast(), 950);
    const sysTimer = window.setInterval(() => void refreshSystem(), 2500);

    return () => {
      cancelled = true;
      window.clearInterval(fastTimer);
      window.clearInterval(sysTimer);
    };
  }, [bootComplete]);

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
      switcherRef.current,
      ctxRef.current,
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
    drawerOpen,
    trayOpen,
    bgTrayOpen,
    switcherOpen,
    contextMenu,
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

  const handleRestoreTaskbar = async () => {
    await restoreNativeTaskbar();
    setTaskbarVisibleHint(true);
    window.setTimeout(() => setTaskbarVisibleHint(false), 2600);
  };

  const openContextForDock = (
    e: React.MouseEvent,
    state: Omit<DockContextState, "x">
  ) => {
    e.preventDefault();
    setDrawerOpen(false);
    setTrayOpen(false);
    setBgTrayOpen(false);
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const clampedX = Math.max(120, Math.min(window.innerWidth - 120, center));
    setContextMenu({ ...state, x: clampedX });
  };

  const bottomDockOpacity =
    liveDockOpacity ?? resolveWidgetBgOpacity(shellState, "bottom-dock");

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

        {/* Bottom Floating Pill Dock: Start + Pinned & Opened Windows + Live Media + System Indicators */}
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
            bootComplete
              ? { opacity: 1, y: 0, scale: 1 }
              : { opacity: 0, y: 28, scale: 0.96 }
          }
          transition={SPRING_SPEC}
          onAnimationComplete={syncInteractiveRects}
          className="glossy-panel-dark"
          style={{
            ...getGlassPanelStyle(bottomDockOpacity, "dark", isDockSelected),
            pointerEvents: bootComplete ? "auto" : "none",
            height: "var(--taskbar-height)",
            maxWidth: "94vw",
            borderRadius: 999,
            padding: "0 12px",
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          {/* Start Menu Button */}
          <motion.button
            whileHover={{ scale: 1.08 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => {
              setContextMenu(null);
              setTrayOpen(false);
              setBgTrayOpen(false);
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setDrawerOpen((v) => !v);
            }}
            title="Start Menu (Apps, Settings & Power)"
            style={{
              width: 40,
              height: 40,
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
              width: 36,
              height: 36,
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
            }}
          >
            <Columns2 size={16} />
          </motion.button>

          <div style={dividerStyle} />

          {/* Unified Pinned Applications + Running Opened Windows (Native Taskbar Behavior) */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 7,
            }}
          >
            {pinnedWithWindows.map(({ pinned, matches, primary }) => {
              const isOpen = matches.length > 0;
              const isFocused = Boolean(primary?.isForeground);
              return (
                <DockAppButton
                  key={pinned.id}
                  name={pinned.name}
                  target={pinned.target}
                  iconDataUrl={pinned.iconDataUrl ?? primary?.iconDataUrl}
                  fallbackIcon={pinned.fallbackIcon}
                  tooltip={
                    primary ? `${pinned.name} — ${primary.title}` : pinned.name
                  }
                  isOpen={isOpen}
                  isFocused={isFocused}
                  onClick={() => {
                    setContextMenu(null);
                    if (primary) {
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
                tooltip={`${win.title} (Right-click to Pin)`}
                isOpen={true}
                isFocused={win.isForeground}
                onClick={() => {
                  setContextMenu(null);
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
              gap: 8,
              padding: "4px 10px 4px 6px",
              borderRadius: 999,
              background: "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.14)",
              maxWidth: 270,
            }}
          >
            {media.hasSession && media.thumbnailDataUrl ? (
              <img
                src={media.thumbnailDataUrl}
                alt={media.title}
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 8,
                  objectFit: "cover",
                  flexShrink: 0,
                }}
              />
            ) : (
              <div
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 999,
                  background: "rgba(255,255,255,0.12)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Disc3
                  size={15}
                  color={media.isPlaying ? "#4ade80" : "rgba(255,255,255,0.72)"}
                />
              </div>
            )}

            {media.hasSession ? (
              <>
                <div style={{ minWidth: 0, maxWidth: 118 }}>
                  <div
                    style={{
                      fontSize: 11.5,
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

                <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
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
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setBgTrayOpen((v) => !v);
            }}
            title="Show Background Apps & Tasks"
            style={{
              width: 30,
              height: 36,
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
              switcherOpenRef.current = false;
              setSwitcherOpen(false);
              setTrayOpen((v) => !v);
            }}
            title="Quick Settings (Wi-Fi, Bluetooth, Brightness, Volume, Power)"
            style={{
              height: 36,
              display: "flex",
              alignItems: "center",
              gap: 9,
              padding: "0 11px",
              borderRadius: 999,
              background: trayOpen
                ? "rgba(255,255,255,0.18)"
                : "rgba(255,255,255,0.08)",
              border: "1px solid rgba(255,255,255,0.16)",
              color: "#ffffff",
              cursor: "pointer",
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
              height: 36,
              padding: "0 10px",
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
            }}
          >
            <Monitor size={14} />
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.07 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={() => void handleRestoreTaskbar()}
            title="Show Native Windows Taskbar (Quit: Ctrl+Alt+Q)"
            style={{
              height: 36,
              padding: taskbarVisibleHint ? "0 12px" : "0 10px",
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.2)",
              background: taskbarVisibleHint
                ? "rgba(52, 199, 89, 0.35)"
                : "rgba(255,255,255,0.1)",
              color: "#ffffff",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              cursor: "pointer",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            <Eye size={14} />
            {taskbarVisibleHint && <span>Restored</span>}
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
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function DockAppButton({
  name,
  target,
  iconDataUrl,
  fallbackIcon,
  tooltip,
  isOpen,
  isFocused,
  onClick,
  onContextMenu,
}: DockAppButtonProps) {
  return (
    <motion.button
      whileHover={{ scale: 1.12, y: -3 }}
      whileTap={{ scale: 0.94 }}
      transition={SPRING_SPEC}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title={tooltip}
      style={{
        position: "relative",
        width: 40,
        height: 40,
        borderRadius: 14,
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
      <AppGlyph
        name={name}
        target={target}
        iconDataUrl={iconDataUrl}
        fallbackIcon={fallbackIcon}
        size={22}
      />

      {isOpen && (
        <span
          style={{
            position: "absolute",
            bottom: 2,
            width: isFocused ? 14 : 5,
            height: 3,
            borderRadius: 999,
            background: isFocused ? "#ffffff" : "rgba(255,255,255,0.72)",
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
