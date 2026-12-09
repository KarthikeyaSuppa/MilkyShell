import { RefObject, useState } from "react";
import { motion } from "framer-motion";
import {
  Columns2,
  Layers,
  LayoutGrid,
  PanelLeft,
  X,
} from "lucide-react";
import { OpenWindowInfo, TileLayout } from "../types/shell";
import { AppGlyph } from "./AppGlyph";

interface WindowSwitcherOverlayProps {
  panelRef?: RefObject<HTMLDivElement | null>;
  windows: OpenWindowInfo[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
  onFocusWindow: (hwnd: number) => void;
  onTileLayout: (layout: TileLayout) => Promise<number>;
  onClose: () => void;
  onLayoutSync: () => void;
}

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const TILE_LAYOUTS: {
  id: TileLayout;
  label: string;
  icon: React.ReactNode;
}[] = [
  { id: "side-by-side", label: "Side by Side", icon: <Columns2 size={13} /> },
  { id: "grid", label: "Grid", icon: <LayoutGrid size={13} /> },
  { id: "focus-split", label: "Focus Split", icon: <PanelLeft size={13} /> },
  { id: "cascade", label: "Cascade", icon: <Layers size={13} /> },
];

/**
 * Glossy Alt+Tab Window Switcher & Win32 SetWindowPos Auto-Tiler overlay.
 */
export function WindowSwitcherOverlay({
  panelRef,
  windows,
  selectedIndex,
  onSelectIndex,
  onFocusWindow,
  onTileLayout,
  onClose,
  onLayoutSync,
}: WindowSwitcherOverlayProps) {
  const [tileNotice, setTileNotice] = useState<string | null>(null);

  const handleTile = async (layout: TileLayout) => {
    const count = await onTileLayout(layout);
    setTileNotice(
      count > 0 ? `Tiled ${count} window${count === 1 ? "" : "s"}` : "No windows to tile"
    );
    window.setTimeout(() => {
      onClose();
    }, 320);
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.14 }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 50,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <motion.div
        ref={panelRef}
        initial={{ opacity: 0, scale: 0.94, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.94, y: 8 }}
        transition={SPRING_SPEC}
        onAnimationComplete={onLayoutSync}
        className="glossy-panel-dark specular-sheen"
        style={{
          pointerEvents: "auto",
          width: "clamp(500px, 72vw, 960px)",
          maxWidth: "94vw",
          maxHeight: "min(78vh, 680px)",
          borderRadius: "clamp(18px, 2vw, 26px)",
          padding: "clamp(14px, 1.5vw, 20px)",
          display: "flex",
          flexDirection: "column",
          gap: "clamp(10px, 1.2vh, 14px)",
        }}
      >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Columns2 size={16} />
          <span style={{ fontSize: 14, fontWeight: 700 }}>
            Window Switcher &amp; Smart Tiling
          </span>
          <span style={{ fontSize: 11, color: "rgba(255,255,255,0.58)" }}>
            Alt+Tab cycle • Alt+` toggle
          </span>
        </div>

        <button
          onClick={onClose}
          aria-label="Close Window Switcher"
          style={{
            width: 26,
            height: 26,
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

      {/* Open Desktop Windows Cards */}
      <div
        className="milk-scroll"
        style={{
          flex: 1,
          minHeight: 120,
          overflowY: "auto",
          display: "grid",
          gridTemplateColumns:
            "repeat(auto-fill, minmax(clamp(148px, 15.5vw, 210px), 1fr))",
          gap: "clamp(8px, 0.9vw, 12px)",
          paddingRight: 2,
          alignContent: "start",
        }}
      >
        {windows.length === 0 ? (
          <div
            style={{
              gridColumn: "1 / -1",
              padding: 24,
              textAlign: "center",
              fontSize: 12.5,
              color: "rgba(255,255,255,0.68)",
              borderRadius: 16,
              border: "1px dashed rgba(255,255,255,0.2)",
            }}
          >
            No open desktop windows right now.
          </div>
        ) : (
          windows.map((win, idx) => {
            const selected = idx === selectedIndex;
            return (
              <motion.button
                key={win.hwnd}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                transition={SPRING_SPEC}
                onMouseEnter={() => onSelectIndex(idx)}
                onClick={() => onFocusWindow(win.hwnd)}
                style={{
                  borderRadius: 16,
                  padding: "11px 12px",
                  border: selected
                    ? "1.5px solid rgba(96, 205, 255, 0.9)"
                    : "1px solid rgba(255,255,255,0.16)",
                  background: selected
                    ? "linear-gradient(155deg, rgba(76, 194, 255, 0.28) 0%, rgba(94, 124, 255, 0.22) 100%)"
                    : "rgba(255,255,255,0.08)",
                  boxShadow: selected
                    ? "0 0 0 2px rgba(96, 205, 255, 0.24)"
                    : "none",
                  color: "#ffffff",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 9,
                  textAlign: "left",
                  cursor: "pointer",
                  minWidth: 0,
                }}
              >
                <div
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 11,
                      background: "rgba(255,255,255,0.12)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      flexShrink: 0,
                    }}
                  >
                    <AppGlyph
                      name={win.title}
                      target={win.exePath || win.processName}
                      iconDataUrl={win.iconDataUrl}
                      fallbackIcon={win.processName}
                      size={24}
                    />
                  </div>
                  <span
                    style={{
                      fontSize: 9.5,
                      fontWeight: 680,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      padding: "2px 7px",
                      borderRadius: 999,
                      background: win.isForeground
                        ? "rgba(74, 222, 128, 0.22)"
                        : "rgba(255,255,255,0.12)",
                      color: win.isForeground
                        ? "#86efac"
                        : "rgba(255,255,255,0.7)",
                    }}
                  >
                    {win.isForeground
                      ? "Active"
                      : win.isMinimized
                        ? "Minimized"
                        : "Open"}
                  </span>
                </div>

                <div style={{ width: "100%", minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 660,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {win.title}
                  </div>
                  <div
                    style={{
                      fontSize: 10,
                      color: "rgba(255,255,255,0.56)",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                  >
                    {win.processName}
                  </div>
                </div>
              </motion.button>
            );
          })
        )}
      </div>

      {/* Auto-Tiling Bar (respects --top-gap, Far-Left Dock & Bottom Pill Taskbar) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          paddingTop: 8,
          borderTop: "1px solid rgba(255,255,255,0.14)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 650,
              color: "rgba(255,255,255,0.72)",
              marginRight: 4,
            }}
          >
            Auto-Tile Layout:
          </span>
          {TILE_LAYOUTS.map((layout) => (
            <motion.button
              key={layout.id}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.96 }}
              transition={SPRING_SPEC}
              onClick={() => void handleTile(layout.id)}
              style={{
                border: "1px solid rgba(255,255,255,0.2)",
                background: "rgba(255,255,255,0.1)",
                color: "#ffffff",
                borderRadius: 999,
                padding: "6px 11px",
                fontSize: 11.5,
                fontWeight: 640,
                display: "flex",
                alignItems: "center",
                gap: 6,
                cursor: "pointer",
              }}
            >
              {layout.icon}
              <span>{layout.label}</span>
            </motion.button>
          ))}
        </div>

        {tileNotice && (
          <span
            style={{
              fontSize: 11,
              fontWeight: 650,
              color: "#86efac",
            }}
          >
            {tileNotice}
          </span>
        )}
      </div>
      </motion.div>
    </motion.div>
  );
}
