/**
 * Results panel: one row per selected place with thumbnail, name, category, address, lists and
 * note. Remove rows, sort (incl. distance from home), filter by list, hide closed places, put
 * stops in order and make a day route, export. All text goes in via textContent.
 */
import { BASE_CSS, downloadBlob, h, removeHost, shadowHost } from '@/shared/dom';
import type { SavedPlace } from '@/shared/places';
import { details, imageDataUrl, withDetails } from './enrich';
import { haversine } from './geometry';
import { fmtDistance } from '@/shared/units';
import type { HomeBase } from '@/shared/home-base';
import type { ClosedMatch } from '@/shared/closed-index';
import { move, routeLinks, withHome, type RouteStop, type TravelMode } from './route';
import { toRouteChecklistHtml, toRouteCsv, type ChecklistStop } from './export/route-checklist';
import { exportFileName, mapsUrl, type ExportPlace, type SelectionSummary } from './export/common';
import { toCsv } from './export/csv';
import { toGeoJson } from './export/geojson';
import { toKml } from './export/kml';
import { toHtmlReport } from './export/html-report';

const PANEL_ID = 'maps-plus-lasso-panel';

const CSS =
  BASE_CSS +
  `
:host { position: fixed; top: 72px; right: 64px; bottom: 24px; width: min(400px, calc(100vw - 80px)); z-index: 2147482500; }
.panel {
  height: 100%; display: flex; flex-direction: column; background: var(--mp-bg); color: var(--mp-fg);
  border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,.3); overflow: hidden;
}
header { padding: 12px 14px 10px; border-bottom: 1px solid var(--mp-line); display: grid; gap: 8px; }
.top { display: flex; align-items: center; gap: 8px; }
h2 { font-size: 15px; margin: 0; flex: 1; }
.sub { color: var(--mp-muted); font-size: 12px; margin: 0; }
.controls, .exports { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
select, .chipbtn, .x {
  font: inherit; color: var(--mp-fg); background: var(--mp-bg); border: 1px solid var(--mp-line);
  border-radius: 999px; padding: 3px 10px;
}
.chipbtn:hover, .x:hover { background: var(--mp-hover); }
.chipbtn[disabled] { opacity: .5; cursor: progress; }
.x { border: none; width: 28px; height: 28px; padding: 0; border-radius: 50%; font-size: 16px; line-height: 1; }
ul { list-style: none; margin: 0; padding: 0; overflow: auto; flex: 1; }
li { display: grid; grid-template-columns: 64px 1fr auto; gap: 10px; padding: 10px 14px; border-bottom: 1px solid var(--mp-line); }
.thumb { width: 64px; height: 64px; border-radius: 8px; object-fit: cover; background: var(--mp-hover); }
.name { font-weight: 600; text-decoration: none; color: inherit; overflow-wrap: anywhere; }
.name:hover { text-decoration: underline; }
.cat { color: var(--mp-accent); font-size: 12px; }
.addr, .lists { color: var(--mp-muted); font-size: 12px; overflow-wrap: anywhere; }
.note { font-size: 12px; white-space: pre-wrap; border-left: 3px solid var(--mp-accent); padding-left: 6px; margin-top: 4px; overflow-wrap: anywhere; }
.empty { padding: 24px 16px; color: var(--mp-muted); display: grid; gap: 10px; }
.empty p { margin: 0; }
.status { font-size: 12px; color: var(--mp-muted); min-height: 16px; }
.badge { display: inline-block; font-size: 11px; font-weight: 700; border-radius: 4px; padding: 1px 6px; margin: 2px 0; }
.badge.permanent { background: #c5221f; color: #fff; }
.badge.temporary { background: #fbbc04; color: #202124; }
.home { color: var(--mp-accent); }
.chk { display: inline-flex; gap: 4px; align-items: center; font-size: 12px; }
li.closed .name { color: var(--mp-muted); }
li[draggable="true"] { cursor: grab; }
li.drag-over { box-shadow: inset 0 3px 0 var(--mp-accent); }
li .side { display: grid; gap: 2px; align-content: start; justify-items: center; }
.mv { font: inherit; border: none; background: none; color: var(--mp-muted); width: 28px; height: 22px; border-radius: 6px; }
.mv:hover { background: var(--mp-hover); color: var(--mp-fg); }
.mv[disabled] { visibility: hidden; }
.route { border: 1px solid var(--mp-line); border-radius: 10px; padding: 8px 10px; display: grid; gap: 6px; font-size: 12px; }
.route .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.route a { color: var(--mp-accent); font-weight: 600; }
.route .hint { color: var(--mp-muted); }
`;

type SortKey = 'distance' | 'home' | 'name' | 'list' | 'custom';

export interface PanelData {
  places: SavedPlace[];
  selection: SelectionSummary;
  embedImages: boolean;
  /** The user's home base, if they set one. */
  home: HomeBase | null;
  /** Matches places against saved Closed Places Finder scans (null when none were saved). */
  closed: ((p: SavedPlace) => ClosedMatch | null) | null;
}

const CLOSED_LABEL = { permanent: 'Permanently closed', temporary: 'Temporarily closed' } as const;

function ago(t: number, now = Date.now()): string {
  const d = Math.round((now - t) / 86_400_000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

export interface EmptyStateActions {
  onLoadLists: () => void;
  onImport: (files: FileList) => void;
}

let observer: IntersectionObserver | null = null;

export function closePanel(): void {
  observer?.disconnect();
  observer = null;
  removeHost(PANEL_ID);
}

export function isPanelOpen(): boolean {
  return !!document.getElementById(PANEL_ID);
}

function frame(
  title: string,
  sub: string,
  onClose: () => void,
): { root: ShadowRoot; body: HTMLElement; header: HTMLElement } {
  closePanel();
  const root = shadowHost(PANEL_ID, CSS);
  const close = h(
    'button',
    { class: 'x', type: 'button', 'aria-label': 'Close', title: 'Close' },
    '×',
  );
  close.addEventListener('click', () => {
    closePanel();
    onClose();
  });
  const header = h(
    'header',
    {},
    h('div', { class: 'top' }, h('h2', {}, title), close),
    h('p', { class: 'sub' }, sub),
  );
  const body = h('div', { style: 'display:contents' });
  root.append(
    h(
      'section',
      { class: 'mp panel', role: 'dialog', 'aria-label': 'Maps Plus: selected places' },
      header,
      body,
    ),
  );
  return { root, body, header };
}

/** Shown when there's no saved-place data yet. */
export function openEmptyState(
  actions: EmptyStateActions,
  onClose: () => void,
  captured: number,
): void {
  const { body } = frame(
    captured ? 'No saved places in that area' : 'No saved places loaded yet',
    captured
      ? `${captured} saved places known — none inside your selection.`
      : 'Maps Plus reads the lists Google Maps has already loaded in this tab.',
    onClose,
  );
  const file = h('input', {
    type: 'file',
    accept: '.json,.csv,application/json,text/csv',
    multiple: true,
    style: 'display:none',
  });
  file.addEventListener('change', () => {
    if (file.files?.length) actions.onImport(file.files);
  });
  const load = h('button', { class: 'chipbtn', type: 'button' }, 'Open my Saved lists');
  load.addEventListener('click', actions.onLoadLists);
  const imp = h('button', { class: 'chipbtn', type: 'button' }, 'Import Google Takeout file…');
  imp.addEventListener('click', () => file.click());
  body.append(
    h(
      'div',
      { class: 'empty' },
      h(
        'p',
        {},
        'Open “Saved” in the Maps sidebar and click into each list you want to use. Maps Plus picks the places up as Google loads them — nothing is sent anywhere.',
      ),
      h('p', {}, 'Or import “Saved Places.json” / list CSVs from Google Takeout.'),
      h('div', { class: 'controls' }, load, imp, file),
    ),
  );
}

export function openResults(data: PanelData, onClose: () => void): void {
  let places = data.places.slice();
  let sort: SortKey = 'distance';
  let listFilter = '';
  let hideClosed = false;
  /** Keys in the user's own order (sort = 'custom'). */
  let order: string[] = [];
  let routeOpen = false;
  let mode: TravelMode = 'driving';
  let homeStart = !!data.home;
  let homeEnd = !!data.home;
  const enriched = new Map<string, SavedPlace>();
  const home = data.home;
  const closedOf = new Map<string, ClosedMatch>();
  if (data.closed) {
    for (const p of places) {
      const m = data.closed(p);
      if (m) closedOf.set(p.key, m);
    }
  }

  const selDesc =
    data.selection.kind === 'circle'
      ? `Circle · ${fmtDistance((data.selection.radiusKm ?? 0) * 1000)} radius`
      : 'Freehand lasso';
  const { body, header } = frame(
    `${places.length} saved place${places.length === 1 ? '' : 's'}`,
    home ? `${selDesc} · Home: ${home.label}` : selDesc,
    onClose,
  );
  const titleEl = header.querySelector('h2')!;

  const allLists = [...new Set(places.flatMap((p) => p.lists))].sort((a, b) => a.localeCompare(b));
  const sortSel = h(
    'select',
    { 'aria-label': 'Sort by' },
    h('option', { value: 'distance' }, 'Distance'),
    home ? h('option', { value: 'home' }, 'From home') : null,
    h('option', { value: 'name' }, 'Name'),
    h('option', { value: 'list' }, 'List'),
    h('option', { value: 'custom' }, 'Your order'),
  );
  const listSel = h(
    'select',
    { 'aria-label': 'Filter by list' },
    h('option', { value: '' }, 'All lists'),
    ...allLists.map((l) => h('option', { value: l }, l)),
  );
  sortSel.addEventListener('change', () => {
    setSort(sortSel.value as SortKey);
    renderList();
  });
  listSel.addEventListener('change', () => {
    listFilter = listSel.value;
    renderList();
  });
  const hideBox = h('input', { type: 'checkbox' });
  hideBox.addEventListener('change', () => {
    hideClosed = hideBox.checked;
    renderList();
  });
  const hideLabel = closedOf.size
    ? h('label', { class: 'chk' }, hideBox, `Hide closed (${closedOf.size})`)
    : null;
  const status = h('div', { class: 'status', role: 'status' });
  const exportBtns = (['CSV', 'GeoJSON', 'KML', 'HTML report'] as const).map((label) => {
    const b = h('button', { class: 'chipbtn', type: 'button' }, label);
    b.addEventListener('click', () => void doExport(label, b));
    return b;
  });
  const routeBtn = h(
    'button',
    { class: 'chipbtn', type: 'button', 'aria-expanded': 'false' },
    'Day route…',
  );
  routeBtn.addEventListener('click', () => {
    routeOpen = !routeOpen;
    routeBtn.setAttribute('aria-expanded', String(routeOpen));
    if (routeOpen && sort !== 'custom') setSort('custom');
    renderList();
  });
  const routeBox = h('div', { class: 'route', hidden: '' });
  header.append(
    h('div', { class: 'controls' }, sortSel, listSel, hideLabel),
    h('div', { class: 'exports' }, ...exportBtns, routeBtn),
    routeBox,
    status,
  );
  if (closedOf.size) {
    status.textContent = `${closedOf.size} of these ${closedOf.size === 1 ? 'is' : 'are'} closed, from your Find closed places scans.`;
  }

  const ul = h('ul');
  body.append(ul);

  observer = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        observer?.unobserve(e.target);
        const key = (e.target as HTMLElement).dataset.key!;
        const p = places.find((x) => x.key === key);
        if (p) void hydrate(p, e.target as HTMLElement);
      }
    },
    { root: ul, rootMargin: '200px' },
  );

  async function hydrate(p: SavedPlace, li: HTMLElement): Promise<void> {
    const d = await details(p);
    const full = withDetails(p, d);
    enriched.set(p.key, full);
    if (!li.isConnected) return;
    const img = li.querySelector<HTMLImageElement>('img.thumb');
    if (img && full.photoUrl && /^https:\/\//.test(full.photoUrl)) img.src = full.photoUrl;
    const cat = li.querySelector('.cat');
    if (cat && !cat.textContent && full.category) cat.textContent = full.category;
    const addr = li.querySelector('.addr');
    if (addr && !addr.textContent && full.address) addr.textContent = full.address;
  }

  /** Switch sort; entering 'custom' starts from whatever order is on screen. */
  function setSort(next: SortKey): void {
    if (next === 'custom' && sort !== 'custom') order = sorted(sort).map((p) => p.key);
    sort = next;
    sortSel.value = next;
  }

  function sorted(key: SortKey): SavedPlace[] {
    const c = data.selection.center;
    const rank = new Map(order.map((k, i) => [k, i]));
    const by: Record<SortKey, (a: SavedPlace, b: SavedPlace) => number> = {
      distance: (a, b) => haversine(c, a) - haversine(c, b),
      home: (a, b) => (home ? haversine(home, a) - haversine(home, b) : 0),
      name: (a, b) => a.name.localeCompare(b.name),
      list: (a, b) =>
        (a.lists[0] ?? '').localeCompare(b.lists[0] ?? '') || a.name.localeCompare(b.name),
      custom: (a, b) => (rank.get(a.key) ?? 1e9) - (rank.get(b.key) ?? 1e9),
    };
    return places.slice().sort(by[key]);
  }

  function visible(): SavedPlace[] {
    return sorted(sort).filter(
      (p) => (!listFilter || p.lists.includes(listFilter)) && !(hideClosed && closedOf.has(p.key)),
    );
  }

  /** Reorder within the visible rows; hidden rows keep their place. */
  function reorder(key: string, toKey: string | null, delta = 0): void {
    if (sort !== 'custom') setSort('custom');
    const from = order.indexOf(key);
    if (from < 0) return;
    let to: number;
    if (toKey) {
      to = order.indexOf(toKey);
      if (to < 0 || to === from) return;
    } else {
      const vis = visible().map((p) => p.key);
      const vi = vis.indexOf(key) + delta;
      const target = vis[vi];
      if (!target) return;
      to = order.indexOf(target);
    }
    order = move(order, from, to);
    renderList();
    ul.querySelector<HTMLElement>(
      `li[data-key="${globalThis.CSS.escape(key)}"] .mv[data-dir="${delta < 0 ? 'up' : 'down'}"]`,
    )?.focus();
  }

  let dragKey: string | null = null;

  function renderRoute(items: SavedPlace[]): void {
    routeBox.hidden = !routeOpen;
    if (!routeOpen) return;
    const modeSel = h(
      'select',
      { 'aria-label': 'Travel mode' },
      h('option', { value: 'driving' }, 'Driving'),
      h('option', { value: 'walking' }, 'Walking'),
      h('option', { value: 'bicycling' }, 'Cycling'),
    );
    modeSel.value = mode;
    modeSel.addEventListener('change', () => {
      mode = modeSel.value as TravelMode;
      renderList();
    });
    const startBox = h('input', { type: 'checkbox' });
    startBox.checked = homeStart && !!home;
    startBox.disabled = !home;
    startBox.addEventListener('change', () => {
      homeStart = startBox.checked;
      renderList();
    });
    const endBox = h('input', { type: 'checkbox' });
    endBox.checked = homeEnd && !!home;
    endBox.disabled = !home;
    endBox.addEventListener('change', () => {
      homeEnd = endBox.checked;
      renderList();
    });
    const homeTip = home ? '' : 'Set a home base from the Maps Plus box first';
    const stops = routeStops(items);
    const links = stops.length >= 2 ? routeLinks(stops, mode) : [];
    const linkEls = links.map((l, i) =>
      h(
        'a',
        { href: l.url, target: '_blank', rel: 'noopener noreferrer' },
        links.length === 1
          ? `Open route in Google Maps (${stops.length} stops)`
          : `Part ${i + 1}: stops ${l.from + 1}–${l.to + 1}`,
      ),
    );
    const html = h('button', { class: 'chipbtn', type: 'button' }, 'Checklist (HTML)');
    const csv = h('button', { class: 'chipbtn', type: 'button' }, 'Checklist (CSV)');
    html.disabled = csv.disabled = !links.length;
    html.addEventListener('click', () => void exportRoute('html', items, html));
    csv.addEventListener('click', () => void exportRoute('csv', items, csv));
    routeBox.replaceChildren(
      h(
        'div',
        { class: 'row' },
        modeSel,
        h('label', { class: 'chk', title: homeTip }, startBox, 'Start at home'),
        h('label', { class: 'chk', title: homeTip }, endBox, 'End at home'),
      ),
      links.length
        ? h('div', { class: 'row' }, ...linkEls)
        : h('div', { class: 'hint' }, 'A route needs at least two stops.'),
      h('div', { class: 'row' }, html, csv),
      h(
        'div',
        { class: 'hint' },
        links.length > 1
          ? 'Google allows 11 stops per directions link, so this route is split into parts that start where the last one ended.'
          : 'Drag places (or use ↑ ↓) to change the order. Hidden and removed places are left out.',
      ),
    );
  }

  /** The route's stops: optional home, then the places in on-screen order, then optional home. */
  function routeStops(items: SavedPlace[]): RouteStop[] {
    const homeStop: RouteStop | null = home ? { name: 'Home', lat: home.lat, lng: home.lng } : null;
    return withHome(
      items.map((p) => ({ name: p.name, lat: p.lat, lng: p.lng, placeId: p.placeId })),
      homeStop,
      { start: homeStart, end: homeEnd },
    );
  }

  async function exportRoute(
    kind: 'html' | 'csv',
    items: SavedPlace[],
    btn: HTMLButtonElement,
  ): Promise<void> {
    btn.disabled = true;
    try {
      const full: ExportPlace[] = [];
      for (let i = 0; i < items.length; i++) {
        const p = items[i]!;
        status.textContent = `Gathering details ${i + 1}/${items.length}…`;
        full.push(enriched.get(p.key) ?? withDetails(p, await details(p)));
      }
      const homeItem: ChecklistStop | null = home
        ? { kind: 'home', label: home.label, lat: home.lat, lng: home.lng }
        : null;
      const stops: ChecklistStop[] = [
        ...(homeItem && homeStart ? [homeItem] : []),
        ...full.map((place): ChecklistStop => ({ kind: 'place', place })),
        ...(homeItem && homeEnd ? [homeItem] : []),
      ];
      const links = routeLinks(routeStops(items), mode);
      const blob =
        kind === 'html'
          ? new Blob([toRouteChecklistHtml(stops, links, mode)], {
              type: 'text/html;charset=utf-8',
            })
          : new Blob([toRouteCsv(stops)], { type: 'text/csv;charset=utf-8' });
      downloadBlob(blob, exportFileName(full, kind).replace(/^maps-plus-/, 'maps-plus-route-'));
      status.textContent = `Exported a ${stops.length}-stop route checklist.`;
    } catch {
      status.textContent = 'Export failed. Try again, or turn on debug logging in options.';
    } finally {
      btn.disabled = false;
    }
  }

  function renderList(): void {
    observer?.disconnect();
    const items = visible();
    titleEl.textContent = `${items.length} saved place${items.length === 1 ? '' : 's'}`;
    const custom = sort === 'custom';
    ul.replaceChildren(
      ...items.map((p, idx) => {
        const e = enriched.get(p.key) ?? p;
        const closed = closedOf.get(p.key);
        const remove = h(
          'button',
          {
            class: 'x',
            type: 'button',
            title: 'Remove from selection',
            'aria-label': `Remove ${p.name}`,
          },
          '×',
        );
        remove.addEventListener('click', () => {
          places = places.filter((x) => x.key !== p.key);
          order = order.filter((k) => k !== p.key);
          renderList();
        });
        const up = h(
          'button',
          {
            class: 'mv',
            type: 'button',
            'data-dir': 'up',
            'aria-label': `Move ${p.name} up`,
            title: 'Move up',
          },
          '↑',
        );
        const down = h(
          'button',
          {
            class: 'mv',
            type: 'button',
            'data-dir': 'down',
            'aria-label': `Move ${p.name} down`,
            title: 'Move down',
          },
          '↓',
        );
        up.disabled = idx === 0;
        down.disabled = idx === items.length - 1;
        up.addEventListener('click', () => reorder(p.key, null, -1));
        down.addEventListener('click', () => reorder(p.key, null, 1));
        const meta = [
          p.lists.join(', '),
          `${fmtDistance(haversine(data.selection.center, p))} from centre`,
        ].filter(Boolean);
        const li = h(
          'li',
          { 'data-key': p.key, draggable: 'true', class: closed ? 'closed' : '' },
          h('img', { class: 'thumb', alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' }),
          h(
            'div',
            {},
            closed
              ? h(
                  'span',
                  {
                    class: `badge ${closed.status}`,
                    title: `Found by Find closed places on “${closed.list}”, ${ago(closed.at)}`,
                  },
                  CLOSED_LABEL[closed.status],
                )
              : null,
            h(
              'a',
              { class: 'name', href: mapsUrl(p), target: '_blank', rel: 'noopener noreferrer' },
              p.name,
            ),
            h('div', { class: 'cat' }, e.category ?? ''),
            h('div', { class: 'addr' }, e.address ?? ''),
            h(
              'div',
              { class: 'lists' },
              meta.join(' · '),
              home
                ? h('span', { class: 'home' }, ` · ${fmtDistance(haversine(home, p))} from home`)
                : null,
            ),
            p.note ? h('div', { class: 'note' }, p.note) : null,
          ),
          h('div', { class: 'side' }, remove, custom ? up : null, custom ? down : null),
        );
        li.addEventListener('dragstart', (ev) => {
          dragKey = p.key;
          ev.dataTransfer?.setData('text/plain', p.name);
          if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
        });
        li.addEventListener('dragover', (ev) => {
          if (!dragKey || dragKey === p.key) return;
          ev.preventDefault();
          li.classList.add('drag-over');
        });
        li.addEventListener('dragleave', () => li.classList.remove('drag-over'));
        li.addEventListener('drop', (ev) => {
          ev.preventDefault();
          li.classList.remove('drag-over');
          const k = dragKey;
          dragKey = null;
          if (k && k !== p.key) {
            if (sort !== 'custom') setSort('custom');
            reorder(k, p.key);
          }
        });
        li.addEventListener('dragend', () => (dragKey = null));
        if (e.photoUrl) li.querySelector('img')!.src = e.photoUrl;
        observer?.observe(li);
        return li;
      }),
    );
    if (!items.length)
      ul.append(
        h(
          'li',
          {},
          h('span'),
          h('span', { class: 'addr' }, 'Nothing left in this view.'),
          h('span'),
        ),
      );
    renderRoute(items);
  }

  async function doExport(
    kind: 'CSV' | 'GeoJSON' | 'KML' | 'HTML report',
    btn: HTMLButtonElement,
  ): Promise<void> {
    const items = visible();
    if (!items.length) return;
    btn.disabled = true;
    try {
      const full: ExportPlace[] = [];
      for (let i = 0; i < items.length; i++) {
        const p = items[i]!;
        status.textContent = `Gathering details ${i + 1}/${items.length}…`;
        full.push(enriched.get(p.key) ?? withDetails(p, await details(p)));
      }
      let blob: Blob;
      let ext: string;
      switch (kind) {
        case 'CSV':
          blob = new Blob([toCsv(full)], { type: 'text/csv;charset=utf-8' });
          ext = 'csv';
          break;
        case 'GeoJSON':
          blob = new Blob([toGeoJson(full)], { type: 'application/geo+json' });
          ext = 'geojson';
          break;
        case 'KML':
          blob = new Blob([toKml(full)], { type: 'application/vnd.google-earth.kml+xml' });
          ext = 'kml';
          break;
        case 'HTML report': {
          if (data.embedImages) {
            for (let i = 0; i < full.length; i++) {
              const p = full[i]!;
              status.textContent = `Embedding images ${i + 1}/${full.length}…`;
              if (p.photoUrl) p.imageDataUrl = (await imageDataUrl(p.photoUrl)) ?? undefined;
            }
          }
          blob = new Blob([toHtmlReport(full, data.selection)], {
            type: 'text/html;charset=utf-8',
          });
          ext = 'html';
          break;
        }
      }
      downloadBlob(blob, exportFileName(full, ext));
      status.textContent = `Exported ${full.length} place${full.length === 1 ? '' : 's'}.`;
    } catch {
      status.textContent = 'Export failed. Try again, or turn on debug logging in options.';
    } finally {
      btn.disabled = false;
    }
  }

  renderList();
}
