import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Layers, Power, RotateCcw, SlidersHorizontal } from "lucide-react";
import { getLocalDateTime, isTauriRuntime } from "../lib/tauri";
import { TransparencyWidgetId } from "../types/shell";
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
  onToggleMode: () => void;
  onSliderChange: (opacity: number) => void;
  onResetOpacity: () => void;
}

/**
 * Top-gap desktop bar rendered inside DesktopCanvas (--top-gap height).
 * Houses the background transparency slider + Power options on the left,
 * and live day/date/time on the right, staying behind OS app windows.
 */
export function TopGapHud({
  bootComplete,
  target,
  onToggleMode,
  onSliderChange,
  onResetOpacity,
}: TopGapHudProps) {
  const [now, setNow] = useState(() => new Date());
  const [powerOpen, setPowerOpen] = useState(false);
  const clockOffsetMsRef = useRef(0);
  const lastWallTickRef = useRef(Date.now());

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
        left: 18,
        right: 18,
        height: "var(--top-gap)",
        zIndex: 25,
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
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

      {/* Top-Right Gap Pill: Day, Date & Live Time */}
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
    </div>
  );
}
