import { motion } from "framer-motion";
import { getPresetById } from "../lib/wallpapers";

interface WallpaperLayerProps {
  mode: "preset" | "custom";
  presetId: string;
  customImageUrl: string | null;
}

export function WallpaperLayer({
  mode,
  presetId,
  customImageUrl,
}: WallpaperLayerProps) {
  const preset = getPresetById(presetId);
  const showCustom = mode === "custom" && Boolean(customImageUrl);

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 0,
        overflow: "hidden",
        backgroundColor: "#0e1326",
      }}
    >
      {/* Vibrant macOS-style default glossy gradient layer */}
      <motion.div
        key={preset.id}
        initial={{ opacity: 0.7 }}
        animate={{ opacity: showCustom ? 0 : 1 }}
        transition={{ duration: 0.55 }}
        style={{
          position: "absolute",
          inset: -24,
          background: preset.background,
          transform: "scale(1.04)",
        }}
      />

      {/* Custom local image wallpaper */}
      {showCustom && customImageUrl && (
        <motion.img
          key={customImageUrl.slice(0, 64)}
          src={customImageUrl}
          alt="MilkyShell Wallpaper"
          initial={{ opacity: 0, scale: 1.03 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.55 }}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
          }}
        />
      )}

      {/* Subtle glossy silk sheen & edge vignette for readable glass cards */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background:
            "radial-gradient(circle at 50% 18%, rgba(255,255,255,0.12) 0%, transparent 55%), linear-gradient(180deg, rgba(10,12,24,0.12) 0%, transparent 25%, rgba(8,10,20,0.28) 100%)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
