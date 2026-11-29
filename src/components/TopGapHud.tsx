import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Layers, RotateCcw, SlidersHorizontal } from "lucide-react";
import { TransparencyWidgetId } from "../types/shell";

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
 * Because it lives on the desktop-canvas layer rather than alwaysOnTop shell-bar,
 * open Windows application titlebars and Minimize/Maximize/Close controls stay unobstructed.
 */
export function TopGapHud({
  bootComplete,
  target,
  onToggleMode,
  onSliderChange,
  onResetOpacity,
}: TopGapHudProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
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
      {/* Top-Left Gap Pill: Widget Background Transparency Slider */}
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

      {/* Top-Right Gap Pill: Day, Date & Live Time */}
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={bootComplete ? { opacity: 1, y: 0 } : { opacity: 0, y: -8 }}
        transition={SPRING_SPEC}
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
