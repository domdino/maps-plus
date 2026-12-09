/**
 * OpenStreetMap (Overpass API) queries and parsing for the Neighborhood Scorecard. Pure: no DOM,
 * no network. Ported from Dom's PNW Scout extension (same author, reused with permission) and
 * typed. Queries are built from numbers only; content scripts never send raw Overpass text.
 */
import { haversine } from '@/shared/projection';

export interface Bbox {
  s: number;
  w: number;
  n: number;
  e: number;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface OsmItem extends LatLng {
  id: string;
  tags: Record<string, string>;
  bounds?: Bbox;
  /** Way geometry (roads), when the query asked for `out geom`. */
  line?: LatLng[];
}

const f5 = (n: number) => n.toFixed(5);
export const bboxString = (b: Bbox) => `${f5(b.s)},${f5(b.w)},${f5(b.n)},${f5(b.e)}`;

export function validBbox(b: Bbox): boolean {
  return (
    [b.s, b.w, b.n, b.e].every(Number.isFinite) &&
    b.s < b.n &&
    b.w < b.e &&
    b.s >= -90 &&
    b.n <= 90 &&
    b.w >= -180 &&
    b.e <= 180 &&
    // Politeness cap: about 30 × 30 km at mid latitudes.
    (b.n - b.s) * (b.e - b.w) <= 0.12
  );
}

export function expandBbox(b: Bbox, meters: number): Bbox {
  const dLat = meters / 111320;
  const dLng = meters / (111320 * Math.cos((((b.s + b.n) / 2) * Math.PI) / 180));
  return { s: b.s - dLat, w: b.w - dLng, n: b.n + dLat, e: b.e + dLng };
}

export function bboxAround(c: LatLng, meters: number): Bbox {
  return expandBbox({ s: c.lat, w: c.lng, n: c.lat, e: c.lng }, meters);
}

/** Map layers: coffee, breweries, schools, playgrounds, Trader Joe's, plus malls and parking for the strip-mall filter. */
export function poiQuery(b: Bbox): string {
  const bb = bboxString(b);
  return `[out:json][timeout:30];
(
  nwr["amenity"="cafe"](${bb});
  nwr["craft"="brewery"](${bb});
  nwr["microbrewery"="yes"](${bb});
  nwr["amenity"="biergarten"](${bb});
  nwr["amenity"="school"](${bb});
  nwr["leisure"="playground"](${bb});
  nwr["shop"="supermarket"]["name"~"Trader Joe",i](${bb});
)->.p;
.p out tags center;
(
  way["shop"="mall"](${bb});
  way["amenity"="parking"]["parking"!~"multi-storey|underground|rooftop"](${bb});
)->.r;
.r out tags bb;`;
}

/** Everything the walk score counts. */
export function walkQuery(b: Bbox): string {
  const bb = bboxString(b);
  return `[out:json][timeout:40];
(
  nwr["shop"](${bb});
  nwr["amenity"~"^(restaurant|cafe|bar|pub|fast_food|ice_cream|biergarten|library|pharmacy|school|kindergarten|bank|post_office|cinema|theatre|arts_centre|community_centre)$"](${bb});
  nwr["leisure"~"^(park|playground)$"](${bb});
  node["highway"="bus_stop"](${bb});
  node["railway"~"^(station|tram_stop|halt)$"](${bb});
);
out tags center;`;
}

/** Busy roads and rail lines near a house, with geometry so we can measure the distance. */
export function roadsQuery(c: LatLng, radius = 400): string {
  const a = `around:${Math.round(radius)},${f5(c.lat)},${f5(c.lng)}`;
  return `[out:json][timeout:25];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|secondary)$"](${a});
  way["railway"~"^(rail|light_rail)$"]["service"!~"."](${a});
);
out tags geom;`;
}

export function tjQuery(c: LatLng, radius: number): string {
  return `[out:json][timeout:25];
nwr["shop"="supermarket"]["name"~"Trader Joe",i](around:${Math.round(radius)},${f5(c.lat)},${f5(c.lng)});
out tags center;`;
}

type Num = number | undefined;
interface RawEl {
  type?: string;
  id?: number;
  lat?: Num;
  lon?: Num;
  center?: { lat?: Num; lon?: Num };
  bounds?: { minlat?: Num; minlon?: Num; maxlat?: Num; maxlon?: Num };
  geometry?: Array<{ lat?: Num; lon?: Num } | null>;
  tags?: Record<string, unknown>;
}

const fin = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Overpass element → OsmItem, or null. Tags are coerced to short strings (untrusted data). */
export function normalize(raw: unknown): OsmItem | null {
  const el = raw as RawEl;
  if (!el || typeof el !== 'object' || typeof el.type !== 'string' || !fin(el.id)) return null;
  let lat = el.lat;
  let lng = el.lon;
  if (!fin(lat) && el.center) {
    lat = el.center.lat;
    lng = el.center.lon;
  }
  let bounds: Bbox | undefined;
  const b = el.bounds;
  if (b && fin(b.minlat) && fin(b.minlon) && fin(b.maxlat) && fin(b.maxlon)) {
    bounds = { s: b.minlat, w: b.minlon, n: b.maxlat, e: b.maxlon };
    if (!fin(lat)) {
      lat = (bounds.s + bounds.n) / 2;
      lng = (bounds.w + bounds.e) / 2;
    }
  }
  let line: LatLng[] | undefined;
  if (Array.isArray(el.geometry)) {
    line = el.geometry
      .filter((p): p is { lat: number; lon: number } => !!p && fin(p.lat) && fin(p.lon))
      .map((p) => ({ lat: p.lat, lng: p.lon }));
    if (!fin(lat) && line[0]) {
      lat = line[Math.floor(line.length / 2)]!.lat;
      lng = line[Math.floor(line.length / 2)]!.lng;
    }
  }
  if (!fin(lat) || !fin(lng)) return null;
  const tags: Record<string, string> = {};
  for (const [k, v] of Object.entries(el.tags ?? {})) {
    if (typeof v === 'string' && k.length < 64) tags[k] = v.slice(0, 200);
  }
  return { id: `${el.type[0]}${el.id}`, lat, lng, tags, bounds, line };
}

export function parseOverpass(json: unknown): OsmItem[] {
  const els = (json as { elements?: unknown })?.elements;
  if (!Array.isArray(els)) return [];
  const seen = new Set<string>();
  const out: OsmItem[] = [];
  for (const e of els) {
    const it = normalize(e);
    if (it && !seen.has(it.id)) {
      seen.add(it.id);
      out.push(it);
    }
  }
  return out;
}

// ── Filters (from PNW Scout) ───────────────────────────────────────────────────────────────

const COFFEE_CHAINS = [
  'starbucks',
  'dutch bros',
  "peet'?s",
  'dunkin',
  'tim hortons',
  'caribou',
  'black rock coffee',
  'biggby',
  "scooter'?s",
  'human bean',
  'coffee bean (&|and) tea leaf',
  'panera',
  'mcdonald',
  'mccaf[eé]',
  'krispy kreme',
  "tully'?s",
  "seattle'?s best",
  "ziggi'?s",
  '7 ?brew',
  "pj'?s coffee",
  'philz',
  'blue bottle',
  'la colombe',
  'costa coffee',
  'einstein bros',
  'bigfoot java',
  'jamba',
  'barnes (&|and) noble',
  'target',
  'safeway',
  'fred meyer',
  'costco',
  'whole foods',
  'qfc',
  'albertsons',
  'nordstrom',
  'ihop',
  "denny'?s",
  'paris baguette',
  'tous les jours',
  'kung fu tea',
  'gong cha',
  'sharetea',
  'boba guys',
  'nekter',
  'crumbl',
  'cinnabon',
  'auntie anne',
  'dutch brothers',
  'coffee crossing',
  'java detour',
  'aroma joe',
];
const BREWERY_CHAINS = [
  "bj'?s restaurant",
  "bj'?s brewhouse",
  'rock bottom',
  'old chicago',
  'gordon biersch',
  'yard house',
  'ram restaurant',
  '^the ram\\b',
  'buffalo wild wings',
  'world of beer',
  'iron hill',
];
const coffeeChainRe = new RegExp(COFFEE_CHAINS.join('|'), 'i');
const breweryChainRe = new RegExp(BREWERY_CHAINS.join('|'), 'i');

export type FilterReason = 'chain' | 'drive-thru' | 'mall' | 'strip mall?';

export interface CafeContext {
  malls: Bbox[];
  lots: Array<Bbox & { area: number }>;
}

function inside(p: LatLng, b: Bbox): boolean {
  return p.lat >= b.s && p.lat <= b.n && p.lng >= b.w && p.lng <= b.e;
}

function distToBbox(p: LatLng, b: Bbox): number {
  return haversine(p, {
    lat: Math.min(Math.max(p.lat, b.s), b.n),
    lng: Math.min(Math.max(p.lng, b.w), b.e),
  });
}

export function bboxAreaM2(b: Bbox): number {
  const h = (b.n - b.s) * 111320;
  const w = (b.e - b.w) * 111320 * Math.cos((((b.n + b.s) / 2) * Math.PI) / 180);
  return Math.abs(h * w);
}

/** Keep independent cafés; drop chains, drive-thrus, mall cafés and likely strip-mall spots. */
export function classifyCafe(item: OsmItem, ctx: CafeContext): FilterReason | null {
  const t = item.tags;
  if (coffeeChainRe.test(`${t.name ?? ''} ${t.brand ?? ''} ${t.operator ?? ''}`)) return 'chain';
  if (t.drive_through === 'yes' || t.drive_through === 'only') return 'drive-thru';
  if (/\bkiosk\b/i.test(t.building ?? '') && /espresso|coffee/i.test(t.name ?? ''))
    return 'drive-thru';
  if (ctx.malls.some((m) => inside(item, m))) return 'mall';
  if (ctx.lots.some((l) => l.area >= 4000 && distToBbox(item, l) <= 35)) return 'strip mall?';
  return null;
}

export function classifyBrewery(item: OsmItem): FilterReason | null {
  return breweryChainRe.test(`${item.tags.name ?? ''} ${item.tags.brand ?? ''}`) ? 'chain' : null;
}

export const isTraderJoes = (t: Record<string, string>) =>
  /trader joe/i.test(`${t.name ?? ''} ${t.brand ?? ''}`);

export interface Layers {
  coffee: OsmItem[];
  brewery: OsmItem[];
  school: OsmItem[];
  playground: OsmItem[];
  tj: OsmItem[];
  /** What the filters removed, with the reason (kept for "why isn't X shown?"). */
  filtered: Array<{ item: OsmItem; reason: FilterReason }>;
}

export function splitLayers(items: OsmItem[]): Layers {
  const out: Layers = { coffee: [], brewery: [], school: [], playground: [], tj: [], filtered: [] };
  const ctx: CafeContext = { malls: [], lots: [] };
  const cafes: OsmItem[] = [];
  for (const it of items) {
    const t = it.tags;
    if (t.shop === 'mall' && it.bounds) ctx.malls.push(it.bounds);
    else if (t.amenity === 'parking' && it.bounds)
      ctx.lots.push({ ...it.bounds, area: bboxAreaM2(it.bounds) });
    else if (t.shop === 'supermarket' && isTraderJoes(t)) out.tj.push(it);
    else if (t.craft === 'brewery' || t.microbrewery === 'yes' || t.amenity === 'biergarten') {
      const why = classifyBrewery(it);
      if (why) out.filtered.push({ item: it, reason: why });
      else out.brewery.push(it);
    } else if (t.amenity === 'cafe') cafes.push(it);
    else if (t.amenity === 'school') out.school.push(it);
    else if (t.leisure === 'playground') out.playground.push(it);
  }
  for (const c of cafes) {
    const why = classifyCafe(c, ctx);
    if (why) out.filtered.push({ item: c, reason: why });
    else out.coffee.push(c);
  }
  return out;
}

export function nameOf(t: Record<string, string>): string {
  return t.name || t.brand || t.operator || '';
}

export function addressOf(t: Record<string, string>): string {
  const street = `${t['addr:housenumber'] ?? ''} ${t['addr:street'] ?? ''}`.trim();
  return [street, t['addr:city']].filter(Boolean).join(', ');
}

/** Closest item and its distance in metres. */
export function nearest<T extends LatLng>(
  from: LatLng,
  items: T[],
): { item: T; meters: number } | null {
  let best: { item: T; meters: number } | null = null;
  for (const it of items) {
    const d = haversine(from, it);
    if (!best || d < best.meters) best = { item: it, meters: d };
  }
  return best;
}

/** Rough drive time: straight line × 1.35 road factor at ~24 mph city average (from PNW Scout). */
export function estDriveMinutes(meters: number): number {
  return Math.max(1, Math.round(((meters * 1.35) / 1609.34 / 24) * 60));
}

/** Walking minutes at 4.8 km/h with a 1.25 detour factor. */
export function estWalkMinutes(meters: number): number {
  return Math.max(1, Math.round((meters * 1.25) / 80));
}
