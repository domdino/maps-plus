/**
 * School attendance areas ("catchments") from county GIS services. Portland area only for now.
 * Both services were tested with point queries on 2026-12-09.
 *
 *  - Multnomah County (Portland, Gresham, David Douglas, Parkrose, Reynolds, Centennial…):
 *    portlandmaps.com COP_OpenData_Boundary/MapServer/12 "School Attendance Areas".
 *    Fields ELEM_SCH / MIDDLE_SCH / HIGH_SCH. Metadata dated 2021-03-03 and still says
 *    "WILSON HS" (renamed Ida B. Wells), so it is shown as possibly out of date.
 *  - Clark County, WA (Vancouver, Evergreen, Battle Ground…): gis.clark.wa.gov
 *    MapCatalog/Boundaries/MapServer layers 43 (elementary, `desc_`), 42 (junior high),
 *    41 (senior high), each with PublishDt (epoch ms; Oct 2026 when checked).
 *  Clackamas and Washington counties have no usable live service (see CLAUDE.md).
 */
import type { LatLng } from './osm';

export interface CatchmentSource {
  id: 'multnomah' | 'clark';
  label: string;
  /** Rough service-area box; only queried when the point is inside. */
  box: { s: number; w: number; n: number; e: number };
  /** Query URLs in order elementary, middle, high (Clark) or one URL for all three (Multnomah). */
  urls(p: LatLng): string[];
  verifyUrl: string;
  verifyLabel: string;
}

const q = (base: string, p: LatLng, fields: string) =>
  `${base}/query?geometry=${p.lng.toFixed(6)},${p.lat.toFixed(6)}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=${fields}&returnGeometry=false&f=json`;

const MULT = 'https://www.portlandmaps.com/od/rest/services/COP_OpenData_Boundary/MapServer/12';
const CLARK = 'https://gis.clark.wa.gov/arcgisfed2/rest/services/MapCatalog/Boundaries/MapServer';

export const SOURCES: CatchmentSource[] = [
  {
    id: 'multnomah',
    label: 'Multnomah County GIS (2021 data)',
    box: { s: 45.43, w: -122.93, n: 45.73, e: -121.92 },
    urls: (p) => [q(MULT, p, 'ELEM_SCH,MIDDLE_SCH,HIGH_SCH')],
    verifyUrl: 'https://www.pps.net/Page/21726',
    verifyLabel: 'Check with PPS School Finder',
  },
  {
    id: 'clark',
    label: 'Clark County GIS',
    box: { s: 45.54, w: -122.8, n: 46.06, e: -122.24 },
    urls: (p) => [
      q(`${CLARK}/43`, p, 'desc_,PublishDt'),
      q(`${CLARK}/42`, p, 'desc_,PublishDt'),
      q(`${CLARK}/41`, p, 'desc_,PublishDt'),
    ],
    verifyUrl: 'https://gis.clark.wa.gov/mapsonline/',
    verifyLabel: 'Check on Clark County MapsOnline',
  },
];

export const CATCHMENT_ORIGINS = ['https://www.portlandmaps.com/*', 'https://gis.clark.wa.gov/*'];

export interface Catchment {
  source: CatchmentSource['id'];
  sourceLabel: string;
  elementary?: string;
  middle?: string;
  high?: string;
  /** ISO date of the data, when the service says. */
  asOf?: string;
  /** True when the data is known to be older than the current school year. */
  stale: boolean;
  verifyUrl: string;
  verifyLabel: string;
}

export function sourcesFor(p: LatLng): CatchmentSource[] {
  return SOURCES.filter(
    (s) => p.lat >= s.box.s && p.lat <= s.box.n && p.lng >= s.box.w && p.lng <= s.box.e,
  );
}

/** "SELLWOOD MIDDLE" → "Sellwood Middle"; keeps HS/MS/ES and K-8 upper-case. */
export function tidyName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const s = raw.trim().slice(0, 80);
  if (s !== s.toUpperCase()) return s;
  return s
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\b(Hs|Ms|Es|K-8|Jeff)\b/g, (m) => (m === 'Jeff' ? 'Jefferson' : m.toUpperCase()));
}

function attrs(json: unknown): Record<string, unknown> | null {
  const f = (json as { features?: Array<{ attributes?: Record<string, unknown> }> })?.features;
  return Array.isArray(f) && f[0]?.attributes && typeof f[0].attributes === 'object'
    ? f[0].attributes
    : null;
}

/** Parse the JSON bodies returned for one source's urls(), in the same order. */
export function parseCatchment(src: CatchmentSource, bodies: unknown[]): Catchment | null {
  const base = {
    source: src.id,
    sourceLabel: src.label,
    verifyUrl: src.verifyUrl,
    verifyLabel: src.verifyLabel,
  };
  if (src.id === 'multnomah') {
    const a = attrs(bodies[0]);
    if (!a) return null;
    return {
      ...base,
      elementary: tidyName(a.ELEM_SCH),
      middle: tidyName(a.MIDDLE_SCH),
      high: tidyName(a.HIGH_SCH),
      asOf: '2021-03-03',
      stale: true,
    };
  }
  const [e, m, h] = bodies.map(attrs);
  if (!e && !m && !h) return null;
  const dates = [e, m, h]
    .map((a) => (typeof a?.PublishDt === 'number' ? a.PublishDt : NaN))
    .filter(Number.isFinite);
  const asOf = dates.length ? new Date(Math.max(...dates)).toISOString().slice(0, 10) : undefined;
  return {
    ...base,
    elementary: tidyName(e?.desc_),
    middle: tidyName(m?.desc_),
    high: tidyName(h?.desc_),
    asOf,
    stale: false,
  };
}
