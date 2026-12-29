/** Snap preview / confirm helpers (DIP units, soda-compatible thresholds). */

export const SNAP_PREVIEW_DIP = 99999; // while dragging, always show preview when a dock target exists
export const SNAP_CONFIRM_DIP = 10;

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect
 */

/** @param {Rect} a @param {Rect} b */
export function rectsIntersect(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Axis-aligned gap between two rects; 0 when they overlap. @param {Rect} a @param {Rect} b */
export function edgeDistance(a, b) {
  const dx = a.x + a.width < b.x ? b.x - (a.x + a.width) : b.x + b.width < a.x ? a.x - (b.x + b.width) : 0;
  const dy = a.y + a.height < b.y ? b.y - (a.y + a.height) : b.y + b.height < a.y ? a.y - (b.y + b.height) : 0;
  if (dx === 0 && dy === 0) return 0;
  if (dx === 0) return dy;
  if (dy === 0) return dx;
  return Math.hypot(dx, dy);
}

/**
 * @param {number} distanceDip
 * @returns {'confirm' | 'preview' | null}
 */
export function getSnapStage(distanceDip) {
  if (distanceDip < SNAP_CONFIRM_DIP) return "confirm";
  if (distanceDip < SNAP_PREVIEW_DIP) return "preview";
  return null;
}

/**
 * Resolve snap stage for a floating strip against taskbar + dock target.
 * Intersecting the taskbar forces confirm (soda behavior).
 * @param {Rect} windowRect
 * @param {Rect | null | undefined} taskbarRect
 * @param {Rect | null | undefined} dockRect
 * @returns {'confirm' | 'preview' | null}
 */
export function resolveSnapStage(windowRect, taskbarRect, dockRect) {
  if (!dockRect) return null;
  if (taskbarRect && rectsIntersect(windowRect, taskbarRect)) return "confirm";
  const distance = edgeDistance(windowRect, dockRect);
  return getSnapStage(distance);
}

/**
 * Dock content height inside a taskbar band, with top/bottom padding.
 * @param {number} trayHeightDip
 * @param {{ padMin?: number, padRatio?: number, minHeight?: number }} [opts]
 */
export function dockContentHeight(trayHeightDip, opts = {}) {
  const trayH = Math.max(0, Number(trayHeightDip) || 0);
  const padMin = opts.padMin ?? 3;
  const padRatio = opts.padRatio ?? 0.1;
  const minHeight = opts.minHeight ?? 24;
  const pad = Math.max(padMin, Math.round(trayH * padRatio));
  return Math.max(minHeight, Math.round(trayH - 2 * pad));
}

/**
 * If proposed dock rect overlaps any occupant, shift it left of the leftmost
 * overlapping occupant (icon-slot style). Does not move occupants.
 * @param {{ x: number, y: number, width: number, height: number }} rect
 * @param {Array<{ x: number, y: number, width: number, height: number }>} occupants
 * @param {number} [gap]
 */
export function shiftLeftOfOccupants(rect, occupants, gap = 8) {
  if (!rect || !Array.isArray(occupants) || occupants.length === 0) return rect;
  let x = rect.x;
  const y = rect.y;
  const width = rect.width;
  const height = rect.height;
  // Iterate: overlapping occupant may appear after a shift reveals another.
  for (let i = 0; i < 8; i++) {
    const proposed = { x, y, width, height };
    const blockers = occupants.filter((o) => o && rectsIntersect(proposed, o));
    if (!blockers.length) break;
    const leftmost = blockers.reduce((a, b) => (a.x <= b.x ? a : b));
    x = Math.round(leftmost.x - gap - width);
  }
  return { ...rect, x };
}
