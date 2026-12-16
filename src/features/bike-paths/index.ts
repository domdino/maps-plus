import type { Feature } from '../registry';
import { h, removeHost } from '@/shared/dom';
import { mapCanvases } from '@/shared/maps-dom';
import { isBikeLayerOn, parseMapView, parseStreetView } from '@/shared/maps-url';
import { onDomChange, onUrlChange } from '@/shared/spa-watch';
import { DEFAULT_BIKE_STYLE, getUiState, setUiState } from '@/shared/storage';
import { notifyUi } from '@/shared/ui-events';
import { buildFilter, type BikeStyle } from './filter';

const HOST = 'maps-plus-bike-paths';
const FILTER_ID = 'maps-plus-bike-filter';
const FILTER = `url("#${FILTER_ID}")`;

let mounted = false;
let cleanups: Array<() => void> = [];
let style: BikeStyle = { ...DEFAULT_BIKE_STYLE };
let builtFor = '';
/** Matches while the window is on a wide-colour screen; changes when it's dragged to another. */
const wideColor = window.matchMedia('(color-gamut: p3)');
const styled = new Set<HTMLCanvasElement>();

/** Why the bike layer can't be restyled right now, or null when it can. */
function blocked(): string | null {
  const url = location.href;
  if (parseStreetView(url)) return 'Leave Street View to use';
  if (!isBikeLayerOn(url)) return 'Turn on Bicycling in Google’s Layers menu';
  // Satellite URLs give a height in metres instead of a zoom.
  if (parseMapView(url)?.zoom === undefined)
    return 'Switch from satellite to the map: Google draws trails and sharrows the same there';
  return null;
}

function clear(): void {
  for (const c of styled) if (c.style.filter === FILTER) c.style.filter = '';
  styled.clear();
  removeHost(HOST);
  builtFor = '';
}

function sync(): void {
  if (!mounted) return;
  if (blocked() || !(style.boldTrails || style.fadeLanes)) {
    clear();
    return;
  }
  const key = JSON.stringify([style, wideColor.matches]);
  if (builtFor !== key || !document.getElementById(HOST)) {
    removeHost(HOST);
    // In the page itself, not a shadow root: the canvases must be able to reference the filter.
    document.body.append(
      h(
        'div',
        { id: HOST, 'data-maps-plus': true },
        buildFilter(FILTER_ID, style, wideColor.matches),
      ),
    );
    builtFor = key;
  }
  for (const c of styled) if (!c.isConnected) styled.delete(c);
  for (const c of mapCanvases()) {
    if (c.style.filter !== FILTER) c.style.filter = FILTER;
    styled.add(c);
  }
}

async function toggle(key: keyof BikeStyle): Promise<void> {
  style = { ...style, [key]: !style[key] };
  sync();
  notifyUi();
  await setUiState({ bikeStyle: style });
}

export const bikePathsFeature: Feature = {
  id: 'bike-paths',
  name: 'Bike Paths',
  description:
    'Makes real off-street bike paths stand out on Google’s Bicycling layer: trails turn thick and bright green, while on-road lanes and “bicycle friendly” roads (sharrows) turn a faded orange. Works on the map view, not satellite.',
  defaultEnabled: false,
  status: () => blocked() ?? 'Green = trails. Faded orange = on-road lanes and sharrows',
  actions: [
    {
      id: 'bold',
      keepsOpen: true,
      label: () => `${style.boldTrails ? '✓ ' : ''}Bold trails`,
      unavailable: () => null,
      run: () => void toggle('boldTrails'),
    },
    {
      id: 'fade',
      keepsOpen: true,
      label: () => `${style.fadeLanes ? '✓ ' : ''}Minimize sharrows`,
      unavailable: () => null,
      run: () => void toggle('fadeLanes'),
    },
  ],
  async mount() {
    if (mounted) return;
    mounted = true;
    wideColor.addEventListener('change', sync);
    cleanups = [
      () => wideColor.removeEventListener('change', sync),
      onUrlChange(() => {
        sync();
        notifyUi();
      }),
      onDomChange(sync),
    ];
    style = (await getUiState()).bikeStyle;
    sync();
    notifyUi();
  },
  unmount() {
    mounted = false;
    for (const c of cleanups) c();
    cleanups = [];
    clear();
  },
};
