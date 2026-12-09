/** Pure placement maths for the control box (unit-tested; no DOM). */
import type { Rect } from '@/shared/maps-dom';

export interface BoxLayout {
  /** Distance from the window's right edge to the box's right edge. */
  right: number;
  /** Distance from the window's bottom edge to the collapsed button's bottom edge. */
  bottom: number;
  /** Collapsed button size (matches the Street View pegman). */
  size: number;
  /** Max height for the expanded panel so it never runs under Google's search bar. */
  panelMaxHeight: number;
}

export const GAP = 8;
const TOP_RESERVE = 80; // search box + category chips
const FALLBACK = { right: 10, bottom: 140 };

/**
 * Sit directly above Google's my-location / zoom column, right edges aligned. Without the
 * column (Street View, very small windows), fall back to bottom-right.
 */
export function layoutBox(
  column: Rect | null,
  pegman: Rect | null,
  win: { width: number; height: number },
): BoxLayout {
  const size = clamp(Math.round(pegman?.width ?? column?.width ?? 30), 28, 40);
  let right = FALLBACK.right;
  let bottom = FALLBACK.bottom;
  if (column && column.width > 0) {
    right = Math.max(4, Math.round(win.width - (column.left + column.width)));
    bottom = Math.max(4, Math.round(win.height - column.top + GAP));
  }
  const buttonTop = win.height - bottom - size;
  const panelMaxHeight = Math.max(160, Math.round(buttonTop - GAP - TOP_RESERVE));
  return { right, bottom, size, panelMaxHeight };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
