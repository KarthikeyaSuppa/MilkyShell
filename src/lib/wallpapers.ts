import { WallpaperPreset } from "../types/shell";

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: "sonoma-prism",
    name: "Sonoma Prism",
    subtitle: "Vibrant macOS Silk Gradient",
    accentPrimary: "#5e7cff",
    accentGlow: "rgba(94, 124, 255, 0.45)",
    background: `
      radial-gradient(ellipse 85% 75% at 18% 20%, rgba(255, 92, 168, 0.92) 0%, transparent 58%),
      radial-gradient(ellipse 70% 75% at 82% 16%, rgba(62, 198, 255, 0.92) 0%, transparent 56%),
      radial-gradient(ellipse 80% 70% at 62% 84%, rgba(124, 92, 255, 0.92) 0%, transparent 60%),
      radial-gradient(ellipse 65% 65% at 22% 82%, rgba(255, 179, 71, 0.86) 0%, transparent 56%),
      linear-gradient(135deg, #1b1742 0%, #2a1d66 48%, #102a5c 100%)
    `,
  },
  {
    id: "sequoia-aurora",
    name: "Sequoia Aurora",
    subtitle: "Emerald & Cobalt Gloss",
    accentPrimary: "#2cd4a3",
    accentGlow: "rgba(44, 212, 163, 0.45)",
    background: `
      radial-gradient(ellipse 80% 70% at 24% 24%, rgba(44, 212, 163, 0.9) 0%, transparent 56%),
      radial-gradient(ellipse 75% 75% at 84% 28%, rgba(58, 134, 255, 0.9) 0%, transparent 58%),
      radial-gradient(ellipse 70% 65% at 50% 86%, rgba(173, 102, 255, 0.85) 0%, transparent 58%),
      linear-gradient(145deg, #0b1f2e 0%, #0f3847 50%, #141c3d 100%)
    `,
  },
  {
    id: "ventura-coral",
    name: "Ventura Coral",
    subtitle: "Warm Sunset Acrylic",
    accentPrimary: "#ff6b6b",
    accentGlow: "rgba(255, 107, 107, 0.45)",
    background: `
      radial-gradient(ellipse 80% 70% at 20% 25%, rgba(255, 138, 76, 0.95) 0%, transparent 58%),
      radial-gradient(ellipse 75% 75% at 80% 22%, rgba(255, 72, 146, 0.9) 0%, transparent 58%),
      radial-gradient(ellipse 80% 70% at 52% 85%, rgba(92, 99, 255, 0.88) 0%, transparent 60%),
      linear-gradient(135deg, #2d1233 0%, #4d193a 48%, #1f1b4d 100%)
    `,
  },
  {
    id: "monterey-iris",
    name: "Monterey Iris",
    subtitle: "Deep Violet Studio",
    accentPrimary: "#a67cff",
    accentGlow: "rgba(166, 124, 255, 0.45)",
    background: `
      radial-gradient(ellipse 75% 70% at 26% 18%, rgba(196, 113, 255, 0.92) 0%, transparent 56%),
      radial-gradient(ellipse 80% 75% at 80% 78%, rgba(72, 149, 239, 0.9) 0%, transparent 60%),
      radial-gradient(ellipse 65% 65% at 72% 20%, rgba(247, 37, 133, 0.78) 0%, transparent 54%),
      linear-gradient(140deg, #170d36 0%, #261459 52%, #0e1e45 100%)
    `,
  },
];

export function getPresetById(id: string): WallpaperPreset {
  return WALLPAPER_PRESETS.find((p) => p.id === id) ?? WALLPAPER_PRESETS[0];
}
