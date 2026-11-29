import type { CSSProperties } from "react";
import { ShellState, WidgetKey } from "../types/shell";

export type GlassVariant = "light" | "dark";

/**
 * Returns inline background, backdrop blur, border, sheen opacity, and shadow styles
 * for a glassmorphic widget panel while keeping child text and icons at opacity 1.
 */
export function getGlassPanelStyle(
  opacityPercent: number,
  variant: GlassVariant = "light",
  isSelected = false
): CSSProperties {
  const clamped = Math.max(0, Math.min(100, opacityPercent));
  const t = clamped / 100;
  const blurPx = (28 * t).toFixed(1);
  const satPct = Math.round(100 + 85 * t);
  const backdrop =
    t <= 0.01 ? "none" : `blur(${blurPx}px) saturate(${satPct}%)`;

  const border = isSelected
    ? "1.5px solid rgba(255, 255, 255, 0.72)"
    : `1px solid rgba(255, 255, 255, ${(0.24 * t).toFixed(3)})`;

  const selectionRing = isSelected
    ? "0 0 0 2px rgba(255, 255, 255, 0.2), "
    : "";

  const background =
    variant === "dark"
      ? `linear-gradient(160deg, rgba(22, 24, 34, ${(0.72 * t).toFixed(3)}) 0%, rgba(14, 16, 24, ${(0.58 * t).toFixed(3)}) 100%)`
      : `linear-gradient(155deg, rgba(255, 255, 255, ${(0.22 * t).toFixed(3)}) 0%, rgba(255, 255, 255, ${(0.08 * t).toFixed(3)}) 100%)`;

  const insetAlpha = (isSelected ? Math.max(t, 0.4) : t) * 0.42;
  const shadow =
    variant === "dark"
      ? `0 20px 44px -10px rgba(0, 0, 0, ${(0.52 * t).toFixed(3)})`
      : `0 24px 48px -14px rgba(10, 14, 28, ${(0.36 * t).toFixed(3)})`;

  return {
    background,
    backdropFilter: backdrop,
    WebkitBackdropFilter: backdrop,
    border,
    boxShadow: `${selectionRing}inset 0 1px 0 rgba(255, 255, 255, ${insetAlpha.toFixed(3)}), ${shadow}`,
    transition:
      "background 0.14s ease, border-color 0.16s ease, box-shadow 0.16s ease",
    ["--panel-sheen-opacity" as string]: t.toFixed(3),
  };
}

export function resolveWidgetBgOpacity(
  state: Pick<ShellState, "globalWidgetOpacity" | "widgetOpacities"> | null | undefined,
  widgetId: WidgetKey
): number {
  if (!state) return 100;
  const override = state.widgetOpacities?.[widgetId];
  if (typeof override === "number" && Number.isFinite(override)) {
    return Math.max(0, Math.min(100, override));
  }
  const globalVal = state.globalWidgetOpacity;
  return typeof globalVal === "number" && Number.isFinite(globalVal)
    ? Math.max(0, Math.min(100, globalVal))
    : 100;
}
