/**
 * Map layers: a walkability heatmap (canvas) plus clustered markers for coffee, breweries,
 * schools, playgrounds and Trader Joe's. Everything lives in OUR shadow host over the map; the
 * host ignores the pointer except on markers and the popup, so the map still pans and zooms.
 */
import { BASE_CSS, h, removeHost, shadowHost } from '@/shared/dom';
import type { Rect } from '@/shared/maps-dom';
import { placeUrl } from '@/shared/maps-url';
import { fromScreen, toScreen, type Viewport } from '@/shared/projection';
import type { NbhdLayer } from '@/shared/storage';
import { addressOf, nameOf, type Layers, type OsmItem } from './osm';
import { schoolLevel, schoolLinks } from './schools';
import { computeWalkScores, walkColor } from './walk';

const HOST_ID = 'maps-plus-nbhd-layers';

export const LAYER_META: Record<
  Exclude<NbhdLayer, 'walk'>,
  { label: string; glyph: string; color: string }
> = {
  coffee: { label: 'Coffee', glyph: '☕', color: '#6f4e37' },
  brewery: { label: 'Breweries', glyph: '🍺', color: '#c07b12' },
  school: { label: 'Schools', glyph: '🏫', color: '#3b5bdb' },
  playground: { label: 'Playgrounds', glyph: '🛝', color: '#2b8a3e' },
  tj: { label: "Trader Joe's", glyph: 'TJ', color: '#c92a2a' },
};

const CSS =
  BASE_CSS +
  `
:host { position: fixed; z-index: 2147480000; pointer-events: none; }
.wrap { position: absolute; inset: 0; transition: opacity .15s; }
.wrap.moving { opacity: 0; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.m {
  position: absolute; transform: translate(-50%, -50%); pointer-events: auto; padding: 0;
  min-width: 26px; height: 26px; border-radius: 13px; border: 2px solid #fff; display: grid; place-items: center;
  font: 700 12px/1 system-ui, sans-serif; color: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.35);
}
.m.tj { min-width: 34px; height: 34px; border-radius: 17px; font-size: 13px; }
.m .n { position: absolute; top: -7px; right: -9px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px;
  background: #1f1f1f; color: #fff; font-size: 10px; line-height: 16px; }
.pop {
  position: absolute; pointer-events: auto; width: 260px; max-height: 320px; overflow: auto; padding: 10px 12px;
  background: var(--mp-bg); color: var(--mp-fg); border-radius: 12px; box-shadow: 0 4px 16px rgba(0,0,0,.3);
}
.pop h3 { margin: 0 0 2px; font-size: 14px; }
.pop .sub { color: var(--mp-muted); font-size: 12px; }
.pop ul { list-style: none; margin: 6px 0 0; padding: 0; }
.pop li + li { border-top: 1px solid var(--mp-line); }
.pop li button { width: 100%; text-align: left; border: none; background: none; padding: 6px 0; color: var(--mp-fg); }
.pop .links { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 6px; }
.pop a { color: var(--mp-accent); font-weight: 600; font-size: 12px; text-decoration: none; }
.pop a:hover { text-decoration: underline; }
.pop .x { position: absolute; top: 4px; right: 6px; border: none; background: none; font-size: 16px; color: var(--mp-muted); }
`;

export interface LayerView {
  vp: Viewport;
  area: Rect;
  layers: Layers | null;
  walkItems?: OsmItem[];
  enabled: Record<NbhdLayer, boolean>;
}

const CELL = 28;

export function setMoving(moving: boolean): void {
  document
    .getElementById(HOST_ID)
    ?.shadowRoot?.querySelector('.wrap')
    ?.classList.toggle('moving', moving);
}

export function removeLayers(): void {
  removeHost(HOST_ID);
}

/** Redraw everything for the current view. Idempotent. */
export function drawLayers(v: LayerView): void {
  const root = shadowHost(HOST_ID, CSS);
  const host = root.host as HTMLElement;
  Object.assign(host.style, {
    left: `${v.area.left}px`,
    top: `${v.area.top}px`,
    width: `${v.area.width}px`,
    height: `${v.area.height}px`,
  });
  root.querySelector('.wrap')?.remove();
  const wrap = h('div', { class: 'mp wrap' });
  root.append(wrap);

  if (v.enabled.walk && v.walkItems?.length) wrap.append(heatmap(v));

  if (!v.layers) return;
  const kinds = (Object.keys(LAYER_META) as Array<keyof typeof LAYER_META>).filter(
    (k) => v.enabled[k],
  );
  for (const kind of kinds) {
    const pts = v.layers[kind]
      .map((item) => ({ item, p: toScreen(item.lat, item.lng, v.vp) }))
      .map(({ item, p }) => ({ item, x: p.x - v.area.left, y: p.y - v.area.top }))
      .filter(({ x, y }) => x > -20 && y > -20 && x < v.area.width + 20 && y < v.area.height + 20);
    for (const c of cluster(pts, kind === 'tj' ? 34 : 26)) {
      const meta = LAYER_META[kind];
      const btn = h(
        'button',
        {
          class: `m ${kind}`,
          type: 'button',
          title:
            c.items.length === 1
              ? nameOf(c.items[0]!.tags) || meta.label
              : `${c.items.length} ${meta.label.toLowerCase()}`,
          style: `left:${c.x}px;top:${c.y}px;background:${meta.color}`,
          onclick: (e: Event) => {
            e.stopPropagation();
            openPopup(wrap, c.x, c.y, kind, c.items);
          },
        },
        meta.glyph,
      );
      if (c.items.length > 1) btn.append(h('span', { class: 'n' }, String(c.items.length)));
      wrap.append(btn);
    }
  }
}

function heatmap(v: LayerView): HTMLCanvasElement {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cols = Math.ceil(v.area.width / CELL);
  const rows = Math.ceil(v.area.height / CELL);
  const cells = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      cells.push(fromScreen(v.area.left + (c + 0.5) * CELL, v.area.top + (r + 0.5) * CELL, v.vp));
  const scores = computeWalkScores(v.walkItems!, cells, v.vp.lat);
  // Draw one pixel per cell, then let the browser smooth it up to size.
  const small = document.createElement('canvas');
  small.width = cols;
  small.height = rows;
  const sctx = small.getContext('2d')!;
  const img = sctx.createImageData(cols, rows);
  scores.forEach((s, i) => {
    const [r, g, b] = walkColor(s);
    img.data.set([r, g, b, 86], i * 4);
  });
  sctx.putImageData(img, 0, 0);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(v.area.width * dpr);
  canvas.height = Math.round(v.area.height * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(small, 0, 0, cols * CELL * dpr, rows * CELL * dpr);
  return canvas;
}

interface Pt {
  item: OsmItem;
  x: number;
  y: number;
}

export function cluster(
  points: Pt[],
  radius: number,
): Array<{ x: number; y: number; items: OsmItem[] }> {
  const out: Array<{ x: number; y: number; items: OsmItem[] }> = [];
  for (const p of points) {
    const hit = out.find((c) => Math.abs(c.x - p.x) <= radius && Math.abs(c.y - p.y) <= radius);
    if (hit) hit.items.push(p.item);
    else out.push({ x: p.x, y: p.y, items: [p.item] });
  }
  return out;
}

function openPopup(
  wrap: HTMLElement,
  x: number,
  y: number,
  kind: keyof typeof LAYER_META,
  items: OsmItem[],
): void {
  wrap.querySelector('.pop')?.remove();
  const pop = h('div', { class: 'pop', role: 'dialog' });
  const close = h(
    'button',
    { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => pop.remove() },
    '×',
  );
  const showOne = (it: OsmItem) => {
    pop.replaceChildren(close, ...details(kind, it));
  };
  if (items.length === 1) showOne(items[0]!);
  else {
    pop.append(
      close,
      h('h3', {}, `${items.length} ${LAYER_META[kind].label.toLowerCase()} here`),
      h(
        'ul',
        {},
        ...items
          .slice(0, 20)
          .map((it) =>
            h(
              'li',
              {},
              h(
                'button',
                { type: 'button', onclick: () => showOne(it) },
                nameOf(it.tags) || 'Unnamed',
              ),
            ),
          ),
      ),
    );
  }
  const left = Math.min(Math.max(8, x + 18), wrap.clientWidth - 270);
  const top = Math.min(Math.max(8, y - 20), wrap.clientHeight - 200);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  wrap.append(pop);
}

function details(kind: keyof typeof LAYER_META, it: OsmItem): HTMLElement[] {
  const name = nameOf(it.tags) || LAYER_META[kind].label;
  const sub = [
    kind === 'school' ? schoolLevel(it.tags) : LAYER_META[kind].label,
    addressOf(it.tags),
  ]
    .filter(Boolean)
    .join(' · ');
  const links = [
    { label: 'Open in Google Maps', url: placeUrl({ name, lat: it.lat, lng: it.lng }) },
    ...(kind === 'school' ? schoolLinks(it) : []),
  ];
  return [
    h('h3', {}, name),
    h('div', { class: 'sub' }, sub),
    h(
      'div',
      { class: 'links' },
      ...links.map((l) =>
        h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.label),
      ),
    ),
  ];
}
