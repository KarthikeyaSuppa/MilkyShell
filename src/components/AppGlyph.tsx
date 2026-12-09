import {
  Activity,
  AppWindow,
  Calculator,
  FolderOpen,
  Globe,
  NotebookPen,
  Palette,
  Scissors,
  Settings,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";

interface AppGlyphProps {
  name: string;
  target: string;
  iconDataUrl?: string | null;
  fallbackIcon?: string | null;
  size?: number;
}

/**
 * Renders the authentic extracted Windows .exe icon PNG when available,
 * gracefully falling back to a crisp vector glyph for URIs or browser previews.
 */
export function AppGlyph({
  name,
  target,
  iconDataUrl,
  fallbackIcon,
  size = 22,
}: AppGlyphProps) {
  if (iconDataUrl) {
    return (
      <img
        src={iconDataUrl}
        alt={name}
        draggable={false}
        style={{
          width: size,
          height: size,
          display: "block",
          flexShrink: 0,
          objectFit: "contain",
          borderRadius: Math.max(4, Math.round(size * 0.2)),
          pointerEvents: "none",
        }}
      />
    );
  }

  const hint = (fallbackIcon || target || name).toLowerCase();
  const iconSize = Math.max(14, Math.round(size * 0.86));

  if (hint.includes("folder") || hint.includes("explorer")) {
    return <FolderOpen size={iconSize} />;
  }
  if (
    hint.includes("terminal") ||
    hint.includes("wt.exe") ||
    hint.includes("cmd")
  ) {
    return <Terminal size={iconSize} />;
  }
  if (hint.includes("notepad")) {
    return <NotebookPen size={iconSize} />;
  }
  if (
    hint.includes("browser") ||
    hint.includes("edge") ||
    hint.includes("chrome") ||
    hint.includes("http")
  ) {
    return <Globe size={iconSize} />;
  }
  if (hint.includes("calc")) {
    return <Calculator size={iconSize} />;
  }
  if (hint.includes("activity") || hint.includes("task") || hint.includes("resmon")) {
    return <Activity size={iconSize} />;
  }
  if (hint.includes("scissors") || hint.includes("snip") || hint.includes("screenclip")) {
    return <Scissors size={iconSize} />;
  }
  if (hint.includes("settings") || hint.includes("systemsettings") || hint.includes("immersivecontrolpanel")) {
    return <Settings size={iconSize} color="#60cdff" />;
  }
  if (hint.includes("palette") || hint.includes("paint")) {
    return <Palette size={iconSize} color="#f472b6" />;
  }
  if (hint.includes("sliders") || hint.includes("control")) {
    return <SlidersHorizontal size={iconSize} color="#93c5fd" />;
  }

  return <AppWindow size={iconSize} />;
}
