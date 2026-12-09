export interface WorkspaceBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ArrangedRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AutoArrangeOptions {
  gap?: number;
  maxColumns?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}

/**
 * Shared spatial auto-arrangement helper used by popped-out sticky notes
 * (Increment 2) and smart window auto-tiling (Increment 5).
 * Computes clean, non-overlapping grid cells strictly inside workspace bounds.
 */
export function computeAutoArrangeRects(
  ids: string[],
  bounds: WorkspaceBounds,
  options: AutoArrangeOptions = {}
): ArrangedRect[] {
  const count = ids.length;
  if (count === 0) return [];

  const gap = options.gap ?? 16;
  const maxColumns = options.maxColumns ?? 4;
  const minWidth = options.minWidth ?? 230;
  const maxWidth = options.maxWidth ?? 380;
  const minHeight = options.minHeight ?? 190;
  const maxHeight = options.maxHeight ?? 340;

  // Choose balanced column count based on aspect ratio and item count
  const approxCols = Math.ceil(
    Math.sqrt((count * bounds.width) / Math.max(bounds.height, 1))
  );
  const cols = Math.max(
    1,
    Math.min(count, maxColumns, Math.max(1, approxCols))
  );
  const rows = Math.ceil(count / cols);

  const rawCellWidth = (bounds.width - gap * (cols - 1)) / cols;
  const rawCellHeight = (bounds.height - gap * (rows - 1)) / rows;

  const cellWidth = Math.max(minWidth, Math.min(maxWidth, rawCellWidth));
  const cellHeight = Math.max(minHeight, Math.min(maxHeight, rawCellHeight));

  const gridWidth = cols * cellWidth + (cols - 1) * gap;
  const gridHeight = rows * cellHeight + (rows - 1) * gap;

  // Center the arranged block cleanly inside available safe workspace bounds
  const startX =
    bounds.left + Math.max(0, Math.round((bounds.width - gridWidth) / 2));
  const startY =
    bounds.top + Math.max(0, Math.round((bounds.height - gridHeight) / 2));

  return ids.map((id, index) => {
    const row = Math.floor(index / cols);
    const col = index % cols;
    const isLastRow = row === rows - 1;
    const itemsInRow = isLastRow ? count - row * cols : cols;
    const rowWidth = itemsInRow * cellWidth + (itemsInRow - 1) * gap;
    const rowOffsetX = Math.round((gridWidth - rowWidth) / 2);

    return {
      id,
      x: Math.round(startX + rowOffsetX + col * (cellWidth + gap)),
      y: Math.round(startY + row * (cellHeight + gap)),
      width: Math.round(cellWidth),
      height: Math.round(cellHeight),
    };
  });
}

/**
 * Returns safe desktop workspace bounds respecting far-left dock,
 * --top-gap, and bottom pill taskbar height.
 */
export function getDesktopSafeBounds(): WorkspaceBounds {
  const rootStyles = getComputedStyle(document.documentElement);
  const taskbarHeight =
    parseFloat(rootStyles.getPropertyValue("--taskbar-height")) || 62;
  const topGap = taskbarHeight / 2;

  const leftMargin = 114; // Far-left dock (78px) + outer padding + gutter
  const rightMargin = 22;
  const topMargin = topGap + 10;
  const bottomMargin = taskbarHeight + 28;

  return {
    left: leftMargin,
    top: topMargin,
    width: Math.max(320, window.innerWidth - leftMargin - rightMargin),
    height: Math.max(240, window.innerHeight - topMargin - bottomMargin),
  };
}

/**
 * Computes viewport coordinates for a portaled right-click context menu,
 * flipping left or upward if opening near the viewport edge.
 */
export function clampPopupPosition(
  clientX: number,
  clientY: number,
  menuWidth: number,
  menuHeight: number,
  margin = 10
): { x: number; y: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const x =
    clientX + menuWidth + margin > vw
      ? Math.max(margin, clientX - menuWidth)
      : Math.max(margin, clientX);
  const y =
    clientY + menuHeight + margin > vh
      ? Math.max(margin, clientY - menuHeight)
      : Math.max(margin, clientY);
  return { x, y };
}
