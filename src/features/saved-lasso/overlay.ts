/**
 * The transparent selection canvas (the control box starts it). Draws a circle (default) or a freehand
 * lasso (hold Shift, or use the mode toggle). Esc cancels.
 */
import { BASE_CSS, h, removeHost, shadowHost } from '@/shared/dom';
import type { Rect } from '@/shared/maps-dom';
import { simplify } from './geometry';
import type { Point } from '@/shared/projection';

export type Shape =
  { kind: 'circle'; center: Point; radius: number } | { kind: 'lasso'; points: Point[] };

const OVERLAY_ID = 'maps-plus-lasso-overlay';
const HIGHLIGHT_ID = 'maps-plus-lasso-highlight';

const OVERLAY_CSS =
  BASE_CSS +
  `
:host { position: fixed; z-index: 2147481000; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; cursor: crosshair; touch-action: none; }
.bar {
  position: absolute; top: 12px; left: 50%; transform: translateX(-50%); display: flex; gap: 4px; align-items: center;
  padding: 4px; border-radius: 999px; background: var(--mp-bg); box-shadow: 0 2px 8px rgba(0,0,0,.3);
}
.bar span { padding: 0 10px; color: var(--mp-muted); font-size: 12px; }
.bar button { border: none; border-radius: 999px; padding: 6px 12px; background: transparent; color: var(--mp-fg); }
.bar button[aria-pressed="true"] { background: var(--mp-accent); color: var(--mp-accent-fg); }
.bar button:hover:not([aria-pressed="true"]) { background: var(--mp-hover); }
`;

// ── Selection overlay ───────────────────────────────────────────────────────────────────────

export interface SelectOptions {
  area: Rect;
  onDone: (shape: Shape) => void;
  onCancel: () => void;
}

let cleanupOverlay: (() => void) | null = null;

export function startSelection({ area, onDone, onCancel }: SelectOptions): void {
  stopSelection();
  const root = shadowHost(OVERLAY_ID, OVERLAY_CSS);
  const host = root.host as HTMLElement;
  Object.assign(host.style, {
    left: `${area.left}px`,
    top: `${area.top}px`,
    width: `${area.width}px`,
    height: `${area.height}px`,
  });

  let mode: 'circle' | 'lasso' = 'circle';
  const canvas = h('canvas');
  const circleBtn = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Circle');
  const lassoBtn = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Freehand');
  const setMode = (m: 'circle' | 'lasso') => {
    mode = m;
    circleBtn.setAttribute('aria-pressed', String(m === 'circle'));
    lassoBtn.setAttribute('aria-pressed', String(m === 'lasso'));
  };
  circleBtn.addEventListener('click', () => setMode('circle'));
  lassoBtn.addEventListener('click', () => setMode('lasso'));
  const cancelBtn = h('button', { type: 'button' }, 'Cancel');
  const bar = h(
    'div',
    { class: 'bar' },
    h('span', {}, 'Drag to select · Shift = freehand · Esc'),
    circleBtn,
    lassoBtn,
    cancelBtn,
  );
  root.append(h('div', { class: 'mp' }, canvas, bar));

  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(area.width * dpr);
  canvas.height = Math.round(area.height * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const accent =
    getComputedStyle(root.querySelector('.mp')!).getPropertyValue('--mp-accent').trim() ||
    '#0b7a5a';

  let drawing = false;
  let shiftAtStart = false;
  let start: Point = { x: 0, y: 0 };
  let path: Point[] = [];
  let current: Point = { x: 0, y: 0 };

  const local = (e: PointerEvent): Point => ({ x: e.clientX - area.left, y: e.clientY - area.top });
  const effectiveMode = () => (shiftAtStart ? 'lasso' : mode);

  const paint = () => {
    ctx.clearRect(0, 0, area.width, area.height);
    ctx.fillStyle = 'rgba(0,0,0,0.08)';
    ctx.fillRect(0, 0, area.width, area.height);
    if (!drawing) return;
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.fillStyle = accent + '33';
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    if (effectiveMode() === 'circle') {
      const r = Math.hypot(current.x - start.x, current.y - start.y);
      ctx.arc(start.x, start.y, r, 0, Math.PI * 2);
    } else {
      path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
    }
    ctx.fill();
    ctx.stroke();
  };

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    drawing = true;
    shiftAtStart = e.shiftKey;
    start = current = local(e);
    path = [start];
    paint();
  };
  const onMove = (e: PointerEvent) => {
    if (!drawing) return;
    current = local(e);
    if (effectiveMode() === 'lasso') path.push(current);
    paint();
  };
  const onUp = () => {
    if (!drawing) return;
    drawing = false;
    const toClient = (p: Point): Point => ({ x: p.x + area.left, y: p.y + area.top });
    let shape: Shape | null = null;
    if (effectiveMode() === 'circle') {
      const radius = Math.hypot(current.x - start.x, current.y - start.y);
      if (radius >= 4) shape = { kind: 'circle', center: toClient(start), radius };
    } else {
      const pts = simplify(path, 2).map(toClient);
      if (pts.length >= 3) shape = { kind: 'lasso', points: pts };
    }
    stopSelection();
    if (shape) onDone(shape);
    else onCancel();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      stopSelection();
      onCancel();
    }
  };

  cancelBtn.addEventListener('click', () => {
    stopSelection();
    onCancel();
  });
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  window.addEventListener('keydown', onKey, true);
  paint();

  cleanupOverlay = () => {
    window.removeEventListener('keydown', onKey, true);
    removeHost(OVERLAY_ID);
  };
}

export function stopSelection(): void {
  cleanupOverlay?.();
  cleanupOverlay = null;
}

export function isSelecting(): boolean {
  return cleanupOverlay !== null;
}

// ── Highlights (non-interactive) ────────────────────────────────────────────────────────────

/** Draw rings around selected places. Pointer events pass through to the map. */
export function showHighlights(points: Point[], shape: Shape | null): void {
  const root = shadowHost(
    HIGHLIGHT_ID,
    BASE_CSS +
      ':host{position:fixed;inset:0;z-index:2147480000;pointer-events:none}canvas{width:100%;height:100%}',
  );
  let canvas = root.querySelector('canvas');
  if (!canvas) {
    canvas = h('canvas');
    root.append(h('div', { class: 'mp' }, canvas));
  }
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  const accent =
    getComputedStyle(root.querySelector('.mp')!).getPropertyValue('--mp-accent').trim() ||
    '#0b7a5a';
  if (shape) {
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    if (shape.kind === 'circle')
      ctx.arc(shape.center.x, shape.center.y, shape.radius, 0, Math.PI * 2);
    else shape.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const p of points) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = accent;
    ctx.stroke();
  }
}

export function clearHighlights(): void {
  removeHost(HIGHLIGHT_ID);
}
