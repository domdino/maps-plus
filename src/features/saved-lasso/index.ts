import type { Feature, FeatureContext } from '../registry';
import { isBridgeMessage } from '@/shared/bridge';
import { findSavedNavButton, mapCanvasRect, sidePanelRect, type Rect } from '@/shared/maps-dom';
import { parseMapView, parseStreetView } from '@/shared/maps-url';
import { mergePlaces, sanitizePlace, type SavedPlace } from '@/shared/places';
import { onDomChange, onUrlChange, waitForStable } from '@/shared/spa-watch';
import { getSavedPlaces, setSavedPlaces } from '@/shared/storage';
import { logger } from '@/shared/log';
import { parseTakeoutFile } from './data-source';
import { centroid, pointInCircle, pointInPolygon } from './geometry';
import {
  clearHighlights,
  isSelecting,
  showHighlights,
  startSelection,
  stopSelection,
  type Shape,
} from './overlay';
import { toast } from '@/shared/toast';
import { notifyUi } from '@/shared/ui-events';
import { closePanel, openEmptyState, openResults } from './panel';
import {
  fromScreen,
  metersPerPixel,
  toScreen,
  zoomFromMeters,
  type Viewport,
} from '@/shared/projection';
import type { SelectionSummary } from './export/common';
import {
  clearHomeBase,
  getHomeBase,
  onHomeBaseChanged,
  setHomeBase,
  type HomeBase,
} from '@/shared/home-base';
import { closedMatcher, getClosedScans } from '@/shared/closed-index';
import { mapTarget } from '@/shared/map-target';

const log = logger('saved-lasso');

let places: Record<string, SavedPlace> = {};
let cleanups: Array<() => void> = [];
let ctx: FeatureContext | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let highlightUrl = '';
let home: HomeBase | null = null;

function count(): number {
  return Object.keys(places).length;
}

function ingest(incoming: SavedPlace[]): number {
  let added = 0;
  for (const p of incoming) {
    const prev = places[p.key];
    if (!prev) added++;
    places[p.key] = prev ? mergePlaces(prev, p) : p;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void setSavedPlaces(places), 500);
  sync();
  return added;
}

function onWindowMessage(ev: MessageEvent): void {
  if (!isBridgeMessage(ev)) return;
  const valid = ev.data.places.map(sanitizePlace).filter((p): p is SavedPlace => !!p);
  const added = ingest(valid);
  log.debug(`captured ${valid.length} places from ${ev.data.endpoint} (${added} new)`);
  if (added > 0) toast(`Maps Plus: picked up ${added} saved place${added === 1 ? '' : 's'}.`);
}

async function importFiles(files: FileList): Promise<void> {
  let added = 0;
  let unresolved = 0;
  for (const f of Array.from(files)) {
    if (f.size > 20 * 1024 * 1024) continue;
    const res = parseTakeoutFile(await f.text(), f.name);
    added += ingest(res.places);
    unresolved += res.unresolved.length;
  }
  closePanel();
  toast(
    `Imported ${added} place${added === 1 ? '' : 's'}` +
      (unresolved ? `; ${unresolved} had no coordinates in their URL and were skipped.` : '.'),
    7000,
  );
}

function selectableArea(): Rect {
  const canvas = mapCanvasRect();
  const panel = sidePanelRect();
  if (!panel) return canvas;
  const left = Math.max(canvas.left, panel.left + panel.width);
  return { ...canvas, left, width: Math.max(0, canvas.left + canvas.width - left) };
}

async function begin(): Promise<void> {
  if (isSelecting()) {
    stopSelection();
    sync();
    return;
  }
  closePanel();
  clearHighlights();
  const view = await waitForStable(() => parseMapView(location.href), 300);
  if (!view) {
    toast('Switch to the map (not Street View or a place photo) to select.');
    return;
  }
  if (view.tilt > 0) {
    toast('Please switch to a flat, untilted map to select (turn off 3D / Globe view).');
    return;
  }
  const canvas = mapCanvasRect();
  const zoom = view.zoom ?? zoomFromMeters(view.meters ?? 0, view.lat, canvas.height);
  if (!Number.isFinite(zoom) || zoom < 2) {
    toast('Zoom in a little — selection needs a flat map view.');
    return;
  }
  if (view.zoom === undefined) toast('Satellite view: selection is approximate.', 3000);
  const vp: Viewport = { lat: view.lat, lng: view.lng, zoom, canvas };
  startSelection({
    area: selectableArea(),
    onDone: (shape) => finish(shape, vp),
    onCancel: () => sync(),
  });
  sync();
}

function finish(shape: Shape, vp: Viewport): void {
  const all = Object.values(places);
  const hits: SavedPlace[] = [];
  const pts = [];
  for (const p of all) {
    const s = toScreen(p.lat, p.lng, vp);
    const inside =
      shape.kind === 'circle'
        ? pointInCircle(s, shape.center, shape.radius)
        : pointInPolygon(s, shape.points);
    if (inside) {
      hits.push(p);
      pts.push(s);
    }
  }
  const centerPx = shape.kind === 'circle' ? shape.center : centroid(shape.points);
  const center = fromScreen(centerPx.x, centerPx.y, vp);
  const selection: SelectionSummary =
    shape.kind === 'circle'
      ? {
          kind: 'circle',
          center,
          radiusKm: (shape.radius * metersPerPixel(vp.lat, vp.zoom)) / 1000,
        }
      : { kind: 'lasso', center };

  highlightUrl = location.href;
  showHighlights(pts, shape);
  const onClose = () => {
    clearHighlights();
    sync();
  };
  if (!hits.length) {
    openEmptyState(
      { onLoadLists: openSaved, onImport: (f) => void importFiles(f) },
      onClose,
      count(),
    );
  } else {
    void getClosedScans()
      .catch(() => ({}))
      .then((scans) => {
        openResults(
          {
            places: hits,
            selection,
            embedImages: ctx?.settings.export.embedImages ?? true,
            home,
            closed: Object.keys(scans).length ? closedMatcher(scans) : null,
          },
          onClose,
        );
      });
  }
  sync();
}

async function setHomeHere(): Promise<void> {
  const t = mapTarget(location.href);
  if (!t) {
    toast('Open the map first, then drop a pin or centre the map on your home.');
    return;
  }
  home = await setHomeBase({ lat: t.lat, lng: t.lng, label: t.title });
  toast(
    t.isPin
      ? `Home base set to ${t.title}.`
      : `Home base set to the map centre (${t.title}). Tip: drop a pin on your address first for a precise spot.`,
    6000,
  );
  notifyUi();
}

async function clearHome(): Promise<void> {
  await clearHomeBase();
  home = null;
  toast('Home base cleared.');
  notifyUi();
}

function openSaved(): void {
  const btn = findSavedNavButton();
  if (btn) btn.click();
  else toast('Open “Saved” from the Maps menu, then click into a list.');
}

function sync(): void {
  if (!ctx) return;
  // Highlights are in screen space: drop them once the map moves.
  if (highlightUrl && location.href !== highlightUrl) {
    clearHighlights();
    highlightUrl = '';
  }
  // No lasso in Street View: the flat-map maths doesn't apply there.
  if (parseStreetView(location.href) && isSelecting()) stopSelection();
  notifyUi();
}

export const savedLassoFeature: Feature = {
  id: 'saved-lasso',
  name: 'Saved Places Lasso',
  description:
    'Circle or lasso an area of the map and list every saved place inside it, with distances from home and closed-place badges. Turn the list into a day route, or export it to CSV, GeoJSON, KML or a printable HTML report.',
  defaultEnabled: true,
  status() {
    const n = count();
    if (isSelecting()) return 'Drag on the map · Shift = freehand · Esc cancels';
    const known = n
      ? `${n.toLocaleString()} saved place${n === 1 ? '' : 's'} known`
      : 'No saved places yet: open a saved list once so Maps Plus can see it';
    return home ? `${known} · Home: ${home.label.slice(0, 40)}` : known;
  },
  actions: [
    {
      id: 'select',
      label: () => (isSelecting() ? 'Cancel selection' : 'Select an area'),
      unavailable: () => (parseStreetView(location.href) ? 'Leave Street View to select' : null),
      run: () => void begin(),
    },
    {
      id: 'open-saved',
      label: () => 'Open my saved lists',
      unavailable: () => null,
      run: openSaved,
    },
    {
      id: 'home',
      label: () => {
        const pin = mapTarget(location.href)?.isPin;
        const where = pin ? 'this place' : 'the map centre';
        return home ? `Move home to ${where}` : `Set home to ${where}`;
      },
      unavailable: () => (mapTarget(location.href) ? null : 'Open the map first'),
      run: () => void setHomeHere(),
    },
    {
      id: 'clear-home',
      label: () => 'Clear home',
      hidden: () => !home,
      unavailable: () => null,
      run: () => void clearHome(),
    },
  ],
  async mount(c) {
    ctx = c;
    if (cleanups.length) return;
    window.addEventListener('message', onWindowMessage);
    cleanups = [
      () => window.removeEventListener('message', onWindowMessage),
      onDomChange(sync),
      onUrlChange(sync),
      onHomeBaseChanged((hb) => {
        home = hb;
        notifyUi();
      }),
    ];
    home = await getHomeBase().catch(() => null);
    // Merge rather than overwrite: the page may have posted places while storage was loading.
    const stored = await getSavedPlaces();
    for (const [k, v] of Object.entries(places)) {
      const prev = stored[k];
      stored[k] = prev ? mergePlaces(prev, v) : v;
    }
    places = stored;
    sync();
  },
  unmount() {
    for (const c of cleanups) c();
    cleanups = [];
    clearTimeout(saveTimer);
    stopSelection();
    closePanel();
    clearHighlights();
    ctx = null;
    notifyUi();
  },
};
