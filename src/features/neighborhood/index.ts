import type { Feature } from '../registry';
import { findMapCanvas, mapCanvasRect, sidePanelRect, type Rect } from '@/shared/maps-dom';
import { latLngFromPlaceUrl, parseMapView, parseStreetView } from '@/shared/maps-url';
import { send } from '@/shared/messaging';
import { fromScreen, zoomFromMeters, type Viewport } from '@/shared/projection';
import { onDomChange, onUrlChange, waitForStable } from '@/shared/spa-watch';
import { DEFAULT_NBHD_LAYERS, getUiState, setUiState, type NbhdLayer } from '@/shared/storage';
import { notifyUi } from '@/shared/ui-events';
import { logger } from '@/shared/log';
import { closeCard, isCardOpen, showError, showLoading, showSpot, type SpotTarget } from './card';
import { drawLayers, LAYER_META, removeLayers, setMoving } from './layers-ui';
import { expandBbox, splitLayers, type Bbox, type Layers, type OsmItem } from './osm';
import { computeWalkScores, walkLabel } from './walk';

const log = logger('neighborhood');
const MIN_ZOOM = 13;

let mounted = false;
let cleanups: Array<() => void> = [];
let access: boolean | null = null;
let layersOn: Record<NbhdLayer, boolean> = { ...DEFAULT_NBHD_LAYERS };
let loadedBox: Bbox | null = null;
let layers: Layers | null = null;
let walkItems: OsmItem[] | undefined;
let loading = false;
let lastError = '';
let centreScore: number | null = null;
let spotSeq = 0;
let drawnKey = '';

function anyLayer(): boolean {
  return Object.values(layersOn).some(Boolean);
}

/** Current flat-map viewport, or null (Street View, tilted, unknown). */
function viewport(): Viewport | null {
  const v = parseMapView(location.href);
  if (!v || v.tilt > 0) return null;
  const canvas = mapCanvasRect();
  const zoom = v.zoom ?? zoomFromMeters(v.meters ?? 0, v.lat, canvas.height);
  if (!Number.isFinite(zoom)) return null;
  return { lat: v.lat, lng: v.lng, zoom, canvas };
}

/** The map area to the right of the side panel (what the user can actually see). */
function visibleArea(canvas: Rect): Rect {
  const panel = sidePanelRect();
  if (!panel) return canvas;
  const left = Math.max(canvas.left, panel.left + panel.width);
  return { ...canvas, left, width: Math.max(0, canvas.left + canvas.width - left) };
}

function viewBbox(vp: Viewport, area: Rect): Bbox {
  const nw = fromScreen(area.left, area.top, vp);
  const se = fromScreen(area.left + area.width, area.top + area.height, vp);
  return { s: se.lat, w: nw.lng, n: nw.lat, e: se.lng };
}

const LAYERS_HOST = 'maps-plus-nbhd-layers';

function viewKey(vp: Viewport, area: Rect): string {
  return [
    vp.lat,
    vp.lng,
    vp.zoom,
    area.left,
    area.width,
    area.height,
    JSON.stringify(layersOn),
  ].join('|');
}

const contains = (o: Bbox, i: Bbox) => i.s >= o.s && i.n <= o.n && i.w >= o.w && i.e <= o.e;

async function refresh(): Promise<void> {
  if (!mounted) return;
  const vp = await waitForStable(viewport, 350);
  if (!mounted) return;
  if (!vp || !access || !anyLayer() || vp.zoom < MIN_ZOOM) {
    removeLayers();
    drawnKey = '';
    centreScore = null;
    notifyUi();
    return;
  }
  const area = visibleArea(vp.canvas);
  const key = viewKey(vp, area);
  if (key === drawnKey && document.getElementById(LAYERS_HOST)) {
    setMoving(false); // nothing changed (e.g. a click that didn't move the map)
    return;
  }
  const box = viewBbox(vp, area);
  if (!loadedBox || !contains(loadedBox, box) || (layersOn.walk && !walkItems)) {
    const want = expandBbox(box, 600);
    loading = true;
    lastError = '';
    notifyUi();
    try {
      const data = await send({ type: 'nbhd/area', bbox: want, walk: layersOn.walk });
      layers = splitLayers(data.pois);
      walkItems = data.walkItems;
      loadedBox = want;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      log.debug(e);
    } finally {
      loading = false;
    }
    if (!mounted) return;
  }
  const now = viewport();
  if (!now || now.lat !== vp.lat || now.lng !== vp.lng || now.zoom !== vp.zoom) return; // moved meanwhile
  drawLayers({
    vp,
    area,
    layers,
    walkItems: layersOn.walk ? walkItems : undefined,
    enabled: layersOn,
  });
  centreScore = walkItems?.length ? (computeWalkScores(walkItems, [vp], vp.lat)[0] ?? null) : null;
  notifyUi();
}

// Hide the overlay the moment the user starts moving the map, so it never sits misaligned.
function onPointerDown(e: Event): void {
  const t = e.target as Element | null;
  if (!t || t.closest?.('[data-maps-plus]')) return;
  const map = findMapCanvas();
  if (map && map.contains(t)) setMoving(true);
}
function onPointerUp(): void {
  setTimeout(() => void refresh(), 250);
}
function onWheel(e: Event): void {
  onPointerDown(e);
  onPointerUp();
}

async function checkAccess(): Promise<void> {
  try {
    const was = access;
    access = await send({ type: 'nbhd/access' });
    if (access !== was) void refresh();
  } catch {
    access = false;
  }
  notifyUi();
}

function onFocus(): void {
  if (!document.hidden) void checkAccess();
}

function spotTarget(): SpotTarget | null {
  const href = location.href;
  const pin = /!3d-?\d/.test(href) ? latLngFromPlaceUrl(href) : null;
  if (pin) {
    const m = /\/maps\/place\/([^/@]+)/.exec(location.pathname);
    const name = m?.[1] ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
    return {
      ...pin,
      title: name.slice(0, 120) || `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`,
      isPin: true,
    };
  }
  const v = parseMapView(href);
  return v
    ? { lat: v.lat, lng: v.lng, title: `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`, isPin: false }
    : null;
}

async function scoreSpot(): Promise<void> {
  const t = spotTarget();
  if (!t) return;
  const seq = ++spotSeq;
  const close = () => {
    spotSeq++;
    closeCard();
    notifyUi();
  };
  showLoading(t, close);
  notifyUi();
  try {
    const data = await send({ type: 'nbhd/spot', lat: t.lat, lng: t.lng });
    if (seq === spotSeq) showSpot(t, data, close);
  } catch (e) {
    if (seq !== spotSeq) return;
    const msg = e instanceof Error ? e.message : String(e);
    showError(
      t,
      msg === 'needs-permission' ? 'Maps Plus needs your OK to use OpenStreetMap first.' : msg,
      close,
    );
  }
  notifyUi();
}

async function toggleLayer(id: NbhdLayer): Promise<void> {
  layersOn = { ...layersOn, [id]: !layersOn[id] };
  await setUiState({ nbhdLayers: layersOn });
  void refresh();
  notifyUi();
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && isCardOpen()) {
    spotSeq++;
    closeCard();
    notifyUi();
  }
}

const LAYER_ORDER: NbhdLayer[] = ['walk', 'coffee', 'brewery', 'school', 'playground', 'tj'];
const layerLabel = (id: NbhdLayer) => (id === 'walk' ? 'Walkability' : LAYER_META[id].label);

export const neighborhoodFeature: Feature = {
  id: 'neighborhood',
  name: 'Neighborhood Scorecard',
  description:
    'Walkability heatmap, local coffee, breweries, schools, playgrounds and Trader Joe’s on the map, plus a scorecard for any address: busy roads, assigned schools (Portland area) and what’s nearby. Uses OpenStreetMap and county GIS, so it asks your permission first.',
  defaultEnabled: false,
  status() {
    if (access === null) return 'Checking…';
    if (!access) return 'Needs your OK to use OpenStreetMap and county map data';
    if (loading) return 'Loading places for this area…';
    if (lastError) return lastError;
    if (parseStreetView(location.href)) return 'Leave Street View to use';
    const vp = viewport();
    if (anyLayer() && vp && vp.zoom < MIN_ZOOM) return 'Zoom in to street level to show the layers';
    if (centreScore !== null)
      return `Walk score ${Math.round(centreScore)} at map centre: ${walkLabel(centreScore)}`;
    return 'Drop a pin on a house, then Score this spot';
  },
  actions: [
    {
      id: 'allow',
      label: () => 'Allow map data…',
      unavailable: () => null,
      hidden: () => access !== false,
      run: () => void send({ type: 'options/open', section: 'neighborhood' }),
    },
    {
      id: 'spot',
      label: () => (/!3d-?\d/.test(location.href) ? 'Score this address' : 'Score the map centre'),
      unavailable: () =>
        !access
          ? 'Allow map data first'
          : parseStreetView(location.href)
            ? 'Leave Street View first'
            : null,
      hidden: () => access === false,
      run: () => void scoreSpot(),
    },
    ...LAYER_ORDER.map((id) => ({
      id: `layer-${id}`,
      label: () => `${layersOn[id] ? '✓ ' : ''}${layerLabel(id)}`,
      unavailable: () => null,
      hidden: () => !access,
      run: () => void toggleLayer(id),
    })),
  ],
  async mount() {
    if (mounted) return;
    mounted = true;
    layersOn = (await getUiState()).nbhdLayers;
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    document.addEventListener('keydown', onKey);
    cleanups = [
      () => window.removeEventListener('pointerdown', onPointerDown, true),
      () => window.removeEventListener('pointerup', onPointerUp, true),
      () => window.removeEventListener('wheel', onWheel, true),
      () => window.removeEventListener('focus', onFocus),
      () => document.removeEventListener('visibilitychange', onFocus),
      () => document.removeEventListener('keydown', onKey),
      onUrlChange(() => {
        setMoving(true);
        void refresh();
      }),
      onDomChange(() => {
        // Only the side panel opening/closing matters here (it changes the visible area).
        const vp = document.getElementById(LAYERS_HOST) ? viewport() : null;
        if (vp && viewKey(vp, visibleArea(vp.canvas)) !== drawnKey) void refresh();
      }),
    ];
    await checkAccess();
  },
  unmount() {
    mounted = false;
    for (const c of cleanups) c();
    cleanups = [];
    removeLayers();
    drawnKey = '';
    closeCard();
    spotSeq++;
    loadedBox = null;
    layers = null;
    walkItems = undefined;
    centreScore = null;
    notifyUi();
  },
};
