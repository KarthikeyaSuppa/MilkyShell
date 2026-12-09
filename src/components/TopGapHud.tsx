import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { AnimatePresence, motion } from "framer-motion";
import { Eye, EyeOff, Layers, Moon, Power, RotateCcw, SlidersHorizontal, Timer } from "lucide-react";
import { getLocalDateTime, isTauriRuntime, toggleNativeTaskbar } from "../lib/tauri";
import { PowerCountdownStatus, TransparencyWidgetId } from "../types/shell";
import { PowerMenuList } from "./PowerMenuList";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

export interface TopGapTarget {
  selectedId: TransparencyWidgetId;
  label: string;
  opacity: number;
  canToggleLastWidget: boolean;
}

interface TopGapHudProps {
  bootComplete: boolean;
  target: TopGapTarget;
  powerTimerStatus: PowerCountdownStatus | null;
  onOpenPowerTimer: () => void;
  onToggleMode: () => void;
  onSliderChange: (opacity: number) => void;
  onResetOpacity: () => void;
}

function formatCountdownClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

/**
 * Top-gap desktop bar rendered inside DesktopCanvas (--top-gap height).
 * Houses the background transparency slider + Power options on the left,
 * dedicated Shutdown/Sleep Countdown trigger in the top middle,
 * and live day/date/time + taskbar Eye toggle on the right.
 */
export function TopGapHud({
  bootComplete,
  target,
  powerTimerStatus,
  onOpenPowerTimer,
  onToggleMode,
  onSliderChange,
  onResetOpacity,
}: TopGapHudProps) {
  const [now, setNow] = useState(() => new Date());
  const [powerOpen, setPowerOpen] = useState(false);
  const [taskbarVisible, setTaskbarVisible] = useState(false);
  const clockOffsetMsRef = useRef(0);
  const lastWallTickRef = useRef(Date.now());

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void listen<boolean>("milkyshell:native-taskbar-changed", (ev) => {
      if (typeof ev.payload === "boolean") {
        setTaskbarVisible(ev.payload);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const syncOsClock = async () => {
      if (!isTauriRuntime()) return;
      try {
        const dt = await getLocalDateTime();
        if (cancelled) return;
        const osWall = new Date(
          dt.year,
          dt.month - 1,
          dt.day,
          dt.hour24,
          dt.minute,
          dt.second
        );
        clockOffsetMsRef.current = osWall.getTime() - Date.now();
        setNow(new Date(Date.now() + clockOffsetMsRef.current));
      } catch {
        // Fallback to local Date if IPC unavailable
      }
    };

    void syncOsClock();

    const tick = () => {
      const currentWall = Date.now();
      const gap = Math.abs(currentWall - lastWallTickRef.current);
      lastWallTickRef.current = currentWall;
      if (gap > 8000) {
        void syncOsClock();
      }
      setNow(new Date(currentWall + clockOffsetMsRef.current));
    };

    const timer = window.setInterval(tick, 1000);
    const osResyncTimer = window.setInterval(() => void syncOsClock(), 60_000);
    const handleWakeOrFocus = () => {
      void syncOsClock();
      setNow(new Date(Date.now() + clockOffsetMsRef.current));
    };
    window.addEventListener("focus", handleWakeOrFocus);
    document.addEventListener("visibilitychange", handleWakeOrFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(osResyncTimer);
      window.removeEventListener("focus", handleWakeOrFocus);
      document.removeEventListener("visibilitychange", handleWakeOrFocus);
    };
  }, []);

  const timeStr = now.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const dateDayStr = now.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const fullDateTooltip = now.toLocaleDateString([], {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const isSingleWidget = target.selectedId !== "all";

  return (
    <div
      data-milk-hud="true"
      style={{
        position: "fixed",
        top: 0,
        left: "clamp(10px, 1.2vw, 18px)",
        right: "clamp(10px, 1.2vw, 18px)",
        height: "var(--top-gap)",
        zIndex: 25,
        display: "grid",
        gridTemplateColumns: "1fr auto 1fr",
        alignItems: "center",
        gap: 10,
        pointerEvents: "none",
      }}
    >
      {/* Top-Left Group: Transparency Slider Pill + Power Options Button on its right */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          pointerEvents: "none",
        }}
      >
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
          transition={SPRING_SPEC}
          className="glossy-panel-dark"
          style={{
            pointerEvents: bootComplete ? "auto" : "none",
            height: 26,
            borderRadius: 999,
            padding: "0 10px 0 6px",
            display: "flex",
            alignItems: "center",
            gap: 9,
          }}
        >
          <button
            onClick={onToggleMode}
            title={
              isSingleWidget
                ? `Adjusting "${target.label}" background (click to switch to All Widgets)`
                : target.canToggleLastWidget
                  ? "Adjusting All Widgets (click to switch back to last selected widget, or click any widget)"
                  : "Click any widget background (Calendar, Sticky Notes, Docks...) to adjust it individually"
            }
            style={{
              height: 20,
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.22)",
              background: isSingleWidget
                ? "rgba(94, 124, 255, 0.44)"
                : "rgba(255,255,255,0.14)",
              color: "#ffffff",
              padding: "0 9px",
              fontSize: 10.5,
              fontWeight: 650,
              display: "flex",
              alignItems: "center",
              gap: 5,
              cursor: "pointer",
              maxWidth: 165,
            }}
          >
            {isSingleWidget ? (
              <SlidersHorizontal size={10} />
            ) : (
              <Layers size={10} />
            )}
            <span
              style={{
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {target.label}
            </span>
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={target.opacity}
            onChange={(e) => onSliderChange(Number(e.target.value))}
            className="milk-slider"
            aria-label="Widget background transparency slider"
            style={{ width: 136 }}
          />

          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 10.5,
              fontWeight: 650,
              color: "rgba(255,255,255,0.92)",
              minWidth: 34,
              textAlign: "right",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {target.opacity}%
          </span>

          {target.opacity < 100 && (
            <button
              onClick={onResetOpacity}
              title={
                isSingleWidget
                  ? `Restore ${target.label} background to 100%`
                  : "Restore all widget backgrounds to 100%"
              }
              style={{
                width: 17,
                height: 17,
                borderRadius: "50%",
                border: "none",
                background: "rgba(255,255,255,0.16)",
                color: "#ffffff",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                padding: 0,
              }}
            >
              <RotateCcw size={9} />
            </button>
          )}
        </motion.div>

        {/* Power Options Trigger on the right side of Transparency Slider */}
        <div
          style={{
            position: "relative",
            pointerEvents: bootComplete ? "auto" : "none",
          }}
        >
          <motion.button
            initial={{ opacity: 0, y: -8 }}
            animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
            transition={SPRING_SPEC}
            onClick={() => setPowerOpen((v) => !v)}
            title="Power Options (Lock, Sleep, Restart, Shut down, Quit MilkyShell)"
            className="glossy-panel-dark"
            style={{
              height: 26,
              borderRadius: 999,
              padding: "0 10px",
              display: "flex",
              alignItems: "center",
              gap: 5,
              color: powerOpen ? "#fca5a5" : "rgba(255,255,255,0.92)",
              fontSize: 10.5,
              fontWeight: 650,
              cursor: "pointer",
              borderColor: powerOpen
                ? "rgba(248, 113, 113, 0.55)"
                : "rgba(255, 255, 255, 0.24)",
            }}
          >
            <Power size={11} />
            <span>Power</span>
          </motion.button>

          <AnimatePresence>
            {powerOpen && (
              <PowerMenuList
                onActionDone={() => setPowerOpen(false)}
                style={{
                  position: "absolute",
                  top: 32,
                  left: 0,
                }}
              />
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Top-Middle Group: Dedicated Shutdown / Sleep Countdown Timer Trigger */}
      <div
        style={{
          display: "flex",
          justifyContent: "center",
          pointerEvents: "none",
        }}
      >
        <motion.button
          initial={{ opacity: 0, y: -8 }}
          animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
          transition={SPRING_SPEC}
          onClick={onOpenPowerTimer}
          title={
            powerTimerStatus?.active
              ? `${powerTimerStatus.commandPreview} · Click to modify or abort (shutdown -a)`
              : "Schedule Shutdown / Sleep Countdown (shutdown -s -t / -f / -a)"
          }
          className="glossy-panel-dark"
          style={{
            pointerEvents: bootComplete ? "auto" : "none",
            height: 26,
            borderRadius: 999,
            padding: "0 11px",
            display: "flex",
            alignItems: "center",
            gap: 6,
            color: powerTimerStatus?.active
              ? powerTimerStatus.kind === "sleep"
                ? "#93c5fd"
                : "#fca5a5"
              : "rgba(255,255,255,0.92)",
            background: powerTimerStatus?.active
              ? powerTimerStatus.kind === "sleep"
                ? "rgba(59, 130, 246, 0.28)"
                : "rgba(239, 68, 68, 0.28)"
              : undefined,
            borderColor: powerTimerStatus?.active
              ? powerTimerStatus.kind === "sleep"
                ? "rgba(96, 165, 250, 0.62)"
                : "rgba(248, 113, 113, 0.65)"
              : "rgba(255, 255, 255, 0.24)",
            fontSize: 10.5,
            fontWeight: 680,
            cursor: "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {powerTimerStatus?.active && powerTimerStatus.kind === "sleep" ? (
            <Moon size={11} />
          ) : (
            <Timer size={11} />
          )}
          <span>
            {powerTimerStatus?.active
              ? `${powerTimerStatus.kind === "sleep" ? "Sleep" : powerTimerStatus.force ? "Force Off" : "Shutdown"} · ${formatCountdownClock(powerTimerStatus.secondsRemaining)}`
              : "Power Timer"}
          </span>
        </motion.button>
      </div>

      {/* Top-Right Group: Day, Date & Live Time + Native Taskbar Hide/Unhide Eye Toggle */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 6,
          pointerEvents: "none",
        }}
      >
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
          transition={SPRING_SPEC}
          title={fullDateTooltip}
          className="glossy-panel-dark"
          style={{
            pointerEvents: bootComplete ? "auto" : "none",
            height: 26,
            borderRadius: 999,
            padding: "0 12px",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 620,
              color: "rgba(255,255,255,0.78)",
              letterSpacing: "0.01em",
            }}
          >
            {dateDayStr}
          </span>
          <span
            style={{
              width: 3,
              height: 3,
              borderRadius: "50%",
              background: "rgba(255,255,255,0.45)",
            }}
          />
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 11.5,
              fontWeight: 700,
              color: "#ffffff",
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {timeStr}
          </span>
        </motion.div>

        <motion.button
          initial={{ opacity: 0, y: -8 }}
          animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
          transition={SPRING_SPEC}
          onClick={() => {
            void toggleNativeTaskbar().then((v) => setTaskbarVisible(v));
          }}
          title={
            taskbarVisible
              ? "Hide Native Windows Taskbar"
              : "Show Native Windows Taskbar"
          }
          className="glossy-panel-dark"
          style={{
            pointerEvents: bootComplete ? "auto" : "none",
            height: 26,
            padding: taskbarVisible ? "0 10px" : "0 8px",
            borderRadius: 999,
            borderColor: taskbarVisible
              ? "rgba(74, 222, 128, 0.55)"
              : "rgba(255, 255, 255, 0.24)",
            background: taskbarVisible
              ? "rgba(34, 197, 94, 0.28)"
              : undefined,
            color: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            cursor: "pointer",
            fontSize: 10.5,
            fontWeight: 650,
          }}
        >
          {taskbarVisible ? <EyeOff size={12} /> : <Eye size={12} />}
          {taskbarVisible && <span>Hide Bar</span>}
        </motion.button>
      </div>
    </div>
  );
}
