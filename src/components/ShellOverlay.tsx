import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import {
  Battery,
  BatteryCharging,
  Cable,
  Disc3,
  ExternalLink,
  Eye,
  LayoutGrid,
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
  setSystemVolume,
  toggleSystemMute,
} from "../lib/tauri";
import {
  DockAppItem,
  MediaSessionInfo,
  OpenWindowInfo,
  OverlayRect,
  ShellState,
  SystemStatusInfo,
  TransparencyWidgetId,
} from "../types/shell";
import { AppGlyph } from "./AppGlyph";
import { StartMenuPopover } from "./StartMenuPopover";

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
  const [contextMenu, setContextMenu] = useState<DockContextState | null>(null);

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
    hasBattery: false,
    batteryPercent: 100,
    isCharging: false,
    volumePercent: 65,
    isMuted: false,
  });

  // Live background-only transparency sync from DesktopCanvas HUD slider
  const [liveDockOpacity, setLiveDockOpacity] = useState<number | null>(null);
  const [isDockSelected, setIsDockSelected] = useState(false);

  const navRef = useRef<HTMLElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const trayRef = useRef<HTMLDivElement | null>(null);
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
    void setOverlayClickthrough(true);
    void loadShellState()
      .then((loaded) => setShellState(loaded))
      .catch(() => {});

    let unlistenBoot: (() => void) | undefined;
    let unlistenState: (() => void) | undefined;
    let unlistenDockOpacity: (() => void) | undefined;
    let unlistenSelectedWidget: (() => void) | undefined;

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
    } else {
      setBootComplete(true);
    }

    return () => {
      unlistenBoot?.();
      unlistenState?.();
      unlistenDockOpacity?.();
      unlistenSelectedWidget?.();
    };
  }, []);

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

    const observer = new ResizeObserver(() => syncInteractiveRects());
    for (const el of [
      navRef.current,
      popupRef.current,
      trayRef.current,
      ctxRef.current,
    ]) {
      if (el) observer.observe(el);
    }
    window.addEventListener("resize", syncInteractiveRects);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("resize", syncInteractiveRects);
    };
  }, [
    syncInteractiveRects,
    bootComplete,
    drawerOpen,
    trayOpen,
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

        {/* System Quick Settings Popover (Volume, Network, Battery) */}
        <AnimatePresence>
          {bootComplete && trayOpen && (
            <motion.div
              ref={trayRef}
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.96 }}
              transition={SPRING_SPEC}
              onAnimationComplete={syncInteractiveRects}
              className="glossy-panel-dark specular-sheen"
              style={{
                position: "fixed",
                bottom: "calc(var(--taskbar-height) + 22px)",
                right: 24,
                pointerEvents: "auto",
                width: 260,
                borderRadius: 20,
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 12,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 12.5,
                  fontWeight: 700,
                }}
              >
                <span>Quick System Controls</span>
                <span style={{ fontSize: 10.5, color: "rgba(255,255,255,0.6)" }}>
                  {sysStatus.isConnected
                    ? sysStatus.connectionType === "wifi"
                      ? "Wi-Fi Connected"
                      : "Ethernet Online"
                    : "Offline"}
                </span>
              </div>

              {/* Master Volume Control */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: 14,
                  background: "rgba(255,255,255,0.08)",
                  border: "1px solid rgba(255,255,255,0.14)",
                }}
              >
                <button
                  onClick={() => {
                    void toggleSystemMute().then((muted) =>
                      setSysStatus((prev) => ({ ...prev, isMuted: muted }))
                    );
                  }}
                  title={sysStatus.isMuted ? "Unmute" : "Mute"}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 999,
                    border: "none",
                    background: "rgba(255,255,255,0.14)",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                  }}
                >
                  {sysStatus.isMuted || sysStatus.volumePercent === 0 ? (
                    <VolumeX size={14} />
                  ) : (
                    <Volume2 size={14} />
                  )}
                </button>

                <input
                  type="range"
                  min={0}
                  max={100}
                  value={sysStatus.isMuted ? 0 : sysStatus.volumePercent}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setSysStatus((prev) => ({
                      ...prev,
                      volumePercent: next,
                      isMuted: next === 0,
                    }));
                    void setSystemVolume(next);
                  }}
                  className="milk-slider"
                  style={{ flex: 1 }}
                />

                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    fontWeight: 650,
                    minWidth: 32,
                    textAlign: "right",
                  }}
                >
                  {sysStatus.isMuted ? "0%" : `${sysStatus.volumePercent}%`}
                </span>
              </div>

              {sysStatus.hasBattery && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: 11.5,
                    color: "rgba(255,255,255,0.82)",
                    padding: "4px 4px 0",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {sysStatus.isCharging ? (
                      <BatteryCharging size={14} color="#4ade80" />
                    ) : (
                      <Battery size={14} />
                    )}
                    {sysStatus.isCharging ? "Charging" : "On Battery"}
                  </span>
                  <span style={{ fontWeight: 700 }}>
                    {sysStatus.batteryPercent}%
                  </span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Full Start Menu Popover */}
        <AnimatePresence>
          {bootComplete && drawerOpen && (
            <div ref={popupRef}>
              <StartMenuPopover
                pinnedApps={shellState.pinnedApps}
                onClose={() => setDrawerOpen(false)}
                onTogglePinApp={handleTogglePinApp}
                onLayoutSync={syncInteractiveRects}
              />
            </div>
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
              setDrawerOpen((v) => !v);
            }}
            title="Start Menu (Pin & Launch Apps)"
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

          {/* Increment 4: Live System Tray (Wi-Fi, Volume, Battery — No Redundant Clock!) */}
          <button
            onClick={() => {
              setContextMenu(null);
              setDrawerOpen(false);
              setTrayOpen((v) => !v);
            }}
            title="System Controls (Volume, Network, Battery)"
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
