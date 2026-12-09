/**
 * The spot card: everything about one address (the dropped pin, or the map centre).
 * Walk score, busy roads, assigned and nearby schools, and the nearest coffee, brewery,
 * playground and Trader Joe's. All text goes through textContent (OSM data is untrusted).
 */
import { BASE_CSS, h, removeHost, shadowHost } from '@/shared/dom';
import { placeUrl } from '@/shared/maps-url';
import type { SpotData } from '@/shared/messaging';
import { haversine } from '@/shared/projection';
import { fmtDistance } from '@/shared/units';
import {
  estDriveMinutes,
  estWalkMinutes,
  nameOf,
  nearest,
  splitLayers,
  type LatLng,
  type OsmItem,
} from './osm';
import { busyRoads, roadLabel, roadVerdict } from './roads';
import { schoolLevel, schoolLinks } from './schools';
import { computeWalkScores, walkColor, walkLabel } from './walk';

const HOST_ID = 'maps-plus-nbhd-card';

const CSS =
  BASE_CSS +
  `
:host { position: fixed; top: 72px; right: 64px; width: min(380px, calc(100vw - 80px)); max-height: calc(100vh - 96px); z-index: 2147482400; display: flex; }
.card { flex: 1; display: flex; flex-direction: column; overflow: hidden; background: var(--mp-bg); border-radius: 16px; box-shadow: 0 6px 24px rgba(0,0,0,.25); }
header { display: flex; align-items: flex-start; gap: 8px; padding: 14px 12px 12px 16px; color: #fff; background: linear-gradient(135deg, #13a97c, #0a5f47); }
header .grow { flex: 1; min-width: 0; }
header h2 { margin: 0; font-size: 15px; overflow-wrap: anywhere; }
header .sub { font-size: 12px; opacity: .85; }
header button { border: none; background: transparent; color: #fff; font-size: 18px; width: 28px; height: 28px; border-radius: 50%; }
header button:hover { background: rgba(255,255,255,.16); }
.body { overflow-y: auto; padding: 4px 0 8px; }
section { padding: 10px 16px; border-top: 1px solid var(--mp-line); }
section:first-child { border-top: none; }
h3 { margin: 0 0 6px; font-size: 11.5px; letter-spacing: .05em; text-transform: uppercase; color: var(--mp-muted); }
.score { display: flex; align-items: center; gap: 12px; }
.score .num { width: 52px; height: 52px; border-radius: 12px; display: grid; place-items: center; color: #fff; font-size: 22px; font-weight: 800; }
.score .lbl { font-weight: 700; font-size: 15px; }
.muted { color: var(--mp-muted); font-size: 12px; }
.row { display: flex; gap: 8px; align-items: baseline; padding: 3px 0; }
.row .k { width: 92px; flex: none; color: var(--mp-muted); font-size: 12px; }
.row .v { flex: 1; min-width: 0; }
.row .d { color: var(--mp-muted); font-size: 12px; white-space: nowrap; }
.pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 700; }
.lv-high { background: #fde2e1; color: #a1251b; }
.lv-medium { background: #fff1d6; color: #8a5300; }
.lv-low { background: #dcf3e8; color: #0b6b4f; }
.warn { margin-top: 6px; padding: 6px 8px; border-radius: 8px; background: #fff7e0; color: #6b4a00; font-size: 12px; }
a { color: var(--mp-accent); font-weight: 600; text-decoration: none; }
a:hover { text-decoration: underline; }
.links { display: inline-flex; flex-wrap: wrap; gap: 2px 8px; font-size: 12px; }
footer { padding: 8px 16px 12px; border-top: 1px solid var(--mp-line); color: var(--mp-muted); font-size: 11.5px; }
.spin { padding: 28px 16px; text-align: center; color: var(--mp-muted); }
`;

export interface SpotTarget extends LatLng {
  title: string;
  isPin: boolean;
}

function frame(t: SpotTarget, onClose: () => void): HTMLElement {
  const root = shadowHost(HOST_ID, CSS);
  root.querySelector('.card')?.remove();
  const body = h('div', { class: 'body' });
  root.append(
    h(
      'div',
      { class: 'mp card', role: 'dialog', 'aria-label': 'Neighborhood scorecard' },
      h(
        'header',
        {},
        h(
          'div',
          { class: 'grow' },
          h('h2', {}, t.title),
          h(
            'div',
            { class: 'sub' },
            t.isPin ? 'Neighborhood scorecard' : 'Neighborhood scorecard · map centre',
          ),
        ),
        h(
          'button',
          { type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', onclick: onClose },
          '×',
        ),
      ),
      body,
      h(
        'footer',
        {},
        'Estimates from ',
        h(
          'a',
          {
            href: 'https://www.openstreetmap.org/copyright',
            target: '_blank',
            rel: 'noopener noreferrer',
          },
          '© OpenStreetMap contributors',
        ),
        ' and county GIS. The walk score models the Walk Score method but isn’t official. Drive times are straight-line guesses.',
      ),
    ),
  );
  return body;
}

export function showLoading(t: SpotTarget, onClose: () => void): void {
  frame(t, onClose).append(
    h(
      'div',
      { class: 'spin', role: 'status' },
      'Checking OpenStreetMap and county records… (usually a few seconds)',
    ),
  );
}

export function showError(t: SpotTarget, message: string, onClose: () => void): void {
  frame(t, onClose).append(h('div', { class: 'spin', role: 'status' }, message));
}

export function closeCard(): void {
  removeHost(HOST_ID);
}

export function isCardOpen(): boolean {
  return !!document.getElementById(HOST_ID);
}

const link = (label: string, url: string) =>
  h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, label);

function nearRow(
  label: string,
  from: LatLng,
  items: OsmItem[],
  mode: 'walk' | 'drive' = 'walk',
): HTMLElement {
  const n = nearest(from, items);
  if (!n)
    return h(
      'div',
      { class: 'row' },
      h('span', { class: 'k' }, label),
      h('span', { class: 'v muted' }, 'None found nearby'),
    );
  const name = nameOf(n.item.tags) || label;
  const time =
    mode === 'walk'
      ? `${estWalkMinutes(n.meters)} min walk`
      : `~${estDriveMinutes(n.meters)} min drive`;
  return h(
    'div',
    { class: 'row' },
    h('span', { class: 'k' }, label),
    h('span', { class: 'v' }, link(name, placeUrl({ name, lat: n.item.lat, lng: n.item.lng }))),
    h('span', { class: 'd' }, `${fmtDistance(n.meters)} · ${time}`),
  );
}

export function showSpot(t: SpotTarget, d: SpotData, onClose: () => void): void {
  const body = frame(t, onClose);

  const unavailable = (title: string) =>
    h(
      'section',
      {},
      h('h3', {}, title),
      h(
        'div',
        { class: 'muted' },
        'Couldn’t load this part (see below). Try again in a few minutes.',
      ),
    );

  // Walk score
  const [score = 0] = computeWalkScores(d.walkItems, [t], t.lat);
  const [r, g, b] = walkColor(score);
  if (!d.ok.walk) body.append(unavailable('Walkability'));
  else
    body.append(
      h(
        'section',
        {},
        h('h3', {}, 'Walkability'),
        h(
          'div',
          { class: 'score' },
          h(
            'div',
            { class: 'num', style: `background:rgb(${r},${g},${b})` },
            String(Math.round(score)),
          ),
          h(
            'div',
            {},
            h('div', { class: 'lbl' }, walkLabel(score)),
            h(
              'div',
              { class: 'muted' },
              'Groceries, food, shops, parks, schools and transit within a 20-minute walk',
            ),
          ),
        ),
      ),
    );

  // Busy roads
  const hits = busyRoads(t, d.roads);
  const verdict = roadVerdict(hits, (m) => fmtDistance(m));
  if (!d.ok.roads) body.append(unavailable('Busy roads'));
  else
    body.append(
      h(
        'section',
        {},
        h('h3', {}, 'Busy roads'),
        h('span', { class: `pill lv-${verdict.level}` }, verdict.text),
        ...hits
          .slice(0, 4)
          .map((x) =>
            h(
              'div',
              { class: 'row' },
              h('span', { class: 'k' }, roadLabel(x.cls)),
              h('span', { class: 'v' }, x.name),
              h('span', { class: 'd' }, fmtDistance(x.meters)),
            ),
          ),
      ),
    );

  // Schools
  const layers = splitLayers(d.pois);
  const schools = [...layers.school]
    .map((s) => ({ s, m: haversine(t, s) }))
    .sort((a, b2) => a.m - b2.m)
    .slice(0, 3);
  const assigned: HTMLElement[] = [];
  if (d.catchments.length) {
    for (const c of d.catchments) {
      for (const [k, v] of [
        ['Elementary', c.elementary],
        ['Middle', c.middle],
        ['High', c.high],
      ] as const) {
        if (v)
          assigned.push(
            h('div', { class: 'row' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)),
          );
      }
      assigned.push(
        h(
          'div',
          { class: c.stale ? 'warn' : 'muted' },
          c.stale
            ? `From ${c.sourceLabel}, last updated ${c.asOf ?? 'a few years ago'}. Boundaries may have changed since. `
            : `From ${c.sourceLabel}${c.asOf ? `, published ${c.asOf}` : ''}. `,
          link(c.verifyLabel, c.verifyUrl),
        ),
      );
    }
  } else if (!d.ok.schools) {
    assigned.push(
      h(
        'div',
        { class: 'muted' },
        'Couldn’t reach the county school-boundary service. Try again later.',
      ),
    );
  } else {
    assigned.push(
      h(
        'div',
        { class: 'muted' },
        'No attendance-area data here yet. Assigned schools are only available in Multnomah County, OR and Clark County, WA so far.',
      ),
    );
  }
  body.append(
    h(
      'section',
      {},
      h('h3', {}, 'Assigned schools'),
      ...assigned,
      h('h3', { style: 'margin-top:10px' }, 'Closest schools'),
      ...(!d.ok.places
        ? [h('div', { class: 'muted' }, 'Couldn’t load (OpenStreetMap busy).')]
        : schools.length
          ? schools.map(({ s, m }) =>
              h(
                'div',
                { class: 'row' },
                h('span', { class: 'k' }, schoolLevel(s.tags)),
                h(
                  'span',
                  { class: 'v' },
                  nameOf(s.tags) || 'School',
                  h('br'),
                  h('span', { class: 'links' }, ...schoolLinks(s).map((l) => link(l.label, l.url))),
                ),
                h('span', { class: 'd' }, fmtDistance(m)),
              ),
            )
          : [h('div', { class: 'muted' }, 'None mapped within about a mile')]),
    ),
  );

  // Nearby
  if (!d.ok.places) body.append(unavailable('Nearby'));
  else
    body.append(
      h(
        'section',
        {},
        h('h3', {}, 'Nearby'),
        nearRow('Local coffee', t, layers.coffee),
        nearRow('Brewery', t, layers.brewery),
        nearRow('Playground', t, layers.playground),
        d.tj
          ? h(
              'div',
              { class: 'row' },
              h('span', { class: 'k' }, "Trader Joe's"),
              h(
                'span',
                { class: 'v' },
                link(
                  nameOf(d.tj.item.tags) || "Trader Joe's",
                  placeUrl({ name: "Trader Joe's", lat: d.tj.item.lat, lng: d.tj.item.lng }),
                ),
              ),
              h(
                'span',
                { class: 'd' },
                `${fmtDistance(d.tj.meters)} · ~${estDriveMinutes(d.tj.meters)} min drive`,
              ),
            )
          : h(
              'div',
              { class: 'row' },
              h('span', { class: 'k' }, "Trader Joe's"),
              h('span', { class: 'v muted' }, 'None within 25 miles'),
            ),
        layers.filtered.length
          ? h(
              'div',
              { class: 'muted', style: 'margin-top:4px' },
              `Chains, drive-thrus and strip-mall spots are left out (${layers.filtered.length} here).`,
            )
          : null,
      ),
    );

  if (d.errors.length) {
    body.append(
      h(
        'section',
        {},
        h('div', { class: 'warn' }, `Some data didn’t load: ${d.errors.join('; ')}`),
      ),
    );
  }
}
