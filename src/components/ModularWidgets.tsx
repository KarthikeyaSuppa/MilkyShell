import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeftRight,
  Download,
  FileText,
  Folder,
  FolderKanban,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Timer,
  Upload,
  X,
} from "lucide-react";
import { getGlassPanelStyle } from "../lib/glassStyle";
import { launchTarget } from "../lib/tauri";
import { getPresetById, WALLPAPER_PRESETS } from "../lib/wallpapers";
import { DockAppItem, TopSlotMode } from "../types/shell";
import { AppGlyph } from "./AppGlyph";

const SPRING_SPEC = { type: "spring" as const, stiffness: 380, damping: 28 };

const KNOWN_FOLDERS = [
  { label: "Desktop", target: "shell:Desktop", icon: <Folder size={13} /> },
  {
    label: "Downloads",
    target: "shell:Downloads",
    icon: <Download size={13} />,
  },
  {
    label: "Documents",
    target: "shell:Personal",
    icon: <FileText size={13} />,
  },
];

interface TopModularWidgetProps {
  mode: TopSlotMode;
  miniApps: DockAppItem[];
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onCycleMode: () => void;
  onAddMiniApp: () => void;
  onRemoveMiniApp: (id: string) => void;
}

export function TopModularWidget({
  mode,
  miniApps,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onCycleMode,
  onAddMiniApp,
  onRemoveMiniApp,
}: TopModularWidgetProps) {
  const [editing, setEditing] = useState(false);

  const headerMeta =
    mode === "quick-folders"
      ? { title: "Quick Folders", icon: <FolderKanban size={13} /> }
      : mode === "focus-timer"
        ? { title: "Focus Timer", icon: <Timer size={13} /> }
        : { title: "Mini Apps", icon: <Sparkles size={13} /> };

  return (
    <div
      data-milk-widget="top-modular"
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: 22,
        padding: "11px 13px",
        display: "flex",
        flexDirection: "column",
        gap: 9,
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
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontSize: 11.5,
            fontWeight: 680,
            color: "rgba(255,255,255,0.88)",
          }}
        >
          {headerMeta.icon}
          <span>{headerMeta.title}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          {mode === "mini-apps" && (
            <>
              <button
                onClick={() => setEditing((v) => !v)}
                title={editing ? "Done editing" : "Remove mini apps"}
                style={miniActionBtn(editing)}
              >
                <Pencil size={11} />
              </button>
              <button
                onClick={onAddMiniApp}
                title="Add mini app"
                style={miniActionBtn(false)}
              >
                <Plus size={12} />
              </button>
            </>
          )}

          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={onCycleMode}
            title="Swap top widget (Folders / Focus Timer / Mini Apps)"
            style={swapPillStyle}
          >
            <ArrowLeftRight size={11} />
            <span>Swap</span>
          </motion.button>
        </div>
      </div>

      {mode === "quick-folders" && (
        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          {KNOWN_FOLDERS.map((folder) => (
            <motion.button
              key={folder.target}
              whileHover={{ scale: 1.04 }}
              whileTap={{ scale: 0.95 }}
              transition={SPRING_SPEC}
              onClick={() => void launchTarget(folder.target)}
              style={chipBtnStyle}
            >
              {folder.icon}
              <span>{folder.label}</span>
            </motion.button>
          ))}
        </div>
      )}

      {mode === "focus-timer" && <FocusTimerStrip />}

      {mode === "mini-apps" && (
        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
          {miniApps.length === 0 ? (
            <button onClick={onAddMiniApp} style={chipBtnStyle}>
              <Plus size={13} />
              <span>Add Quick App</span>
            </button>
          ) : (
            miniApps.map((app) => (
              <div key={app.id} style={{ position: "relative" }}>
                <motion.button
                  whileHover={{ scale: 1.04 }}
                  whileTap={{ scale: 0.95 }}
                  transition={SPRING_SPEC}
                  onClick={() => void launchTarget(app.target)}
                  style={chipBtnStyle}
                >
                  <AppGlyph
                    name={app.name}
                    target={app.target}
                    iconDataUrl={app.iconDataUrl}
                    fallbackIcon={app.fallbackIcon}
                    size={15}
                  />
                  <span>{app.name}</span>
                </motion.button>
                {editing && (
                  <button
                    onClick={() => onRemoveMiniApp(app.id)}
                    title={`Remove ${app.name}`}
                    style={removeBadgeStyle}
                  >
                    <X size={9} />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function FocusTimerStrip() {
  const DEFAULT_SECONDS = 25 * 60;
  const [secondsLeft, setSecondsLeft] = useState(DEFAULT_SECONDS);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const mins = String(Math.floor(secondsLeft / 60)).padStart(2, "0");
  const secs = String(secondsLeft % 60).padStart(2, "0");

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
      }}
    >
      <span
        style={{
          fontFamily: "var(--font-mono)",
          fontSize: 20,
          fontWeight: 700,
          letterSpacing: "-0.02em",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {mins}:{secs}
      </span>

      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button
          onClick={() => setRunning((r) => !r)}
          style={chipBtnStyle}
          title={running ? "Pause timer" : "Start focus timer"}
        >
          {running ? <Pause size={12} /> : <Play size={12} />}
          <span>{running ? "Pause" : "Start"}</span>
        </button>
        <button
          onClick={() => {
            setRunning(false);
            setSecondsLeft(DEFAULT_SECONDS);
          }}
          style={miniActionBtn(false)}
          title="Reset 25:00"
        >
          <RotateCcw size={12} />
        </button>
      </div>
    </div>
  );
}

interface WallpaperStudioWidgetProps {
  wallpaperMode: "preset" | "custom";
  wallpaperPreset: string;
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onSelectPreset: (id: string) => void;
  onPickImage: () => void;
  onSwapToApps: () => void;
}

export function WallpaperStudioWidget({
  wallpaperMode,
  wallpaperPreset,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onSelectPreset,
  onPickImage,
  onSwapToApps,
}: WallpaperStudioWidgetProps) {
  return (
    <div
      data-milk-widget="bottom-right"
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: 24,
        padding: 13,
        display: "flex",
        flexDirection: "column",
        gap: 9,
        flex: "0 0 auto",
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <Sparkles size={15} />
          <span style={{ fontSize: 13, fontWeight: 650 }}>Wallpaper</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <motion.button
            whileHover={{ scale: 1.04 }}
            whileTap={{ scale: 0.96 }}
            transition={SPRING_SPEC}
            onClick={onPickImage}
            style={{
              border: "1px solid rgba(255,255,255,0.28)",
              background: "rgba(255,255,255,0.18)",
              color: "#ffffff",
              borderRadius: 999,
              padding: "4px 10px",
              fontSize: 11,
              fontWeight: 620,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <Upload size={11} />
            <span>Image</span>
          </motion.button>

          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={onSwapToApps}
            title="Swap slot to Custom App Grid"
            style={swapPillStyle}
          >
            <ArrowLeftRight size={11} />
            <span>Apps</span>
          </motion.button>
        </div>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(2, 1fr)",
          gap: 8,
        }}
      >
        {WALLPAPER_PRESETS.map((preset) => {
          const active =
            wallpaperMode === "preset" && wallpaperPreset === preset.id;
          return (
            <motion.button
              key={preset.id}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              transition={SPRING_SPEC}
              onClick={() => onSelectPreset(preset.id)}
              style={{
                border: active
                  ? "2px solid rgba(255,255,255,0.92)"
                  : "1px solid rgba(255,255,255,0.22)",
                borderRadius: 14,
                padding: "7px 9px",
                textAlign: "left",
                cursor: "pointer",
                background: preset.background,
                color: "#ffffff",
                boxShadow: active ? "0 8px 20px rgba(0,0,0,0.28)" : "none",
              }}
            >
              <div style={{ fontSize: 11.5, fontWeight: 700 }}>{preset.name}</div>
              <div
                style={{
                  fontSize: 9.5,
                  color: "rgba(255,255,255,0.78)",
                  marginTop: 1,
                }}
              >
                {preset.subtitle}
              </div>
            </motion.button>
          );
        })}
      </div>

      <div
        style={{
          marginTop: "auto",
          fontSize: 10.5,
          color: "rgba(255,255,255,0.64)",
        }}
      >
        {wallpaperMode === "custom"
          ? "Custom local image active"
          : `Active: ${getPresetById(wallpaperPreset).name}`}
      </div>
    </div>
  );
}

interface CustomAppGridWidgetProps {
  apps: DockAppItem[];
  bgOpacity: number;
  isSelectedForTransparency: boolean;
  onSelectForTransparency: () => void;
  onAddApp: () => void;
  onRemoveApp: (id: string) => void;
  onSwapToWallpaper: () => void;
}

export function CustomAppGridWidget({
  apps,
  bgOpacity,
  isSelectedForTransparency,
  onSelectForTransparency,
  onAddApp,
  onRemoveApp,
  onSwapToWallpaper,
}: CustomAppGridWidgetProps) {
  const [editing, setEditing] = useState(false);

  return (
    <div
      data-milk-widget="bottom-right"
      onPointerDownCapture={onSelectForTransparency}
      className="glossy-panel specular-sheen"
      style={{
        ...getGlassPanelStyle(bgOpacity, "light", isSelectedForTransparency),
        borderRadius: 24,
        padding: 13,
        display: "flex",
        flexDirection: "column",
        gap: 9,
        flex: "0 0 auto",
        maxHeight: 196,
        minHeight: 0,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
        }}
      >
        <span style={{ fontSize: 13, fontWeight: 650 }}>Custom Apps</span>

        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <button
            onClick={() => setEditing((v) => !v)}
            title={editing ? "Done editing" : "Edit apps"}
            style={miniActionBtn(editing)}
          >
            <Pencil size={11} />
          </button>
          <button onClick={onAddApp} title="Add .exe app" style={miniActionBtn(false)}>
            <Plus size={12} />
          </button>
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING_SPEC}
            onClick={onSwapToWallpaper}
            title="Swap slot to Wallpaper Studio"
            style={swapPillStyle}
          >
            <ArrowLeftRight size={11} />
            <span>Wallpaper</span>
          </motion.button>
        </div>
      </div>

      <div
        className="milk-scroll"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          display: "grid",
          gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
          gap: 8,
          alignContent: "start",
        }}
      >
        {apps.map((app) => (
          <div key={app.id} style={{ position: "relative" }}>
            <motion.button
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              transition={SPRING_SPEC}
              onClick={() => void launchTarget(app.target)}
              style={{
                width: "100%",
                border: "1px solid rgba(255,255,255,0.2)",
                background: "rgba(255,255,255,0.11)",
                color: "#ffffff",
                borderRadius: 14,
                padding: "9px 10px",
                display: "flex",
                alignItems: "center",
                gap: 8,
                cursor: "pointer",
                textAlign: "left",
                minWidth: 0,
              }}
            >
              <div style={{ flexShrink: 0, display: "flex" }}>
                <AppGlyph
                  name={app.name}
                  target={app.target}
                  iconDataUrl={app.iconDataUrl}
                  fallbackIcon={app.fallbackIcon}
                  size={20}
                />
              </div>
              <span
                style={{
                  fontSize: 11.5,
                  fontWeight: 620,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {app.name}
              </span>
            </motion.button>

            {editing && (
              <button
                onClick={() => onRemoveApp(app.id)}
                title={`Remove ${app.name}`}
                style={removeBadgeStyle}
              >
                <X size={10} />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const swapPillStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(255,255,255,0.11)",
  color: "rgba(255,255,255,0.88)",
  borderRadius: 999,
  padding: "4px 9px",
  fontSize: 10.5,
  fontWeight: 650,
  display: "flex",
  alignItems: "center",
  gap: 4,
  cursor: "pointer",
};

const chipBtnStyle: React.CSSProperties = {
  border: "1px solid rgba(255,255,255,0.22)",
  background: "rgba(255,255,255,0.13)",
  color: "#ffffff",
  borderRadius: 12,
  padding: "6px 10px",
  fontSize: 11.5,
  fontWeight: 600,
  display: "flex",
  alignItems: "center",
  gap: 5,
  cursor: "pointer",
};

function miniActionBtn(active: boolean): React.CSSProperties {
  return {
    width: 24,
    height: 24,
    borderRadius: 999,
    border: active
      ? "1px solid rgba(255,255,255,0.6)"
      : "1px solid rgba(255,255,255,0.2)",
    background: active ? "rgba(94, 124, 255, 0.45)" : "rgba(255,255,255,0.1)",
    color: "#ffffff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
    padding: 0,
  };
}

const removeBadgeStyle: React.CSSProperties = {
  position: "absolute",
  top: -5,
  right: -5,
  width: 15,
  height: 15,
  borderRadius: "50%",
  border: "1px solid rgba(255,255,255,0.5)",
  background: "rgba(239, 68, 68, 0.95)",
  color: "#ffffff",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  cursor: "pointer",
  padding: 0,
};
