/**
 * Background-only network code for the Neighborhood Scorecard (OpenStreetMap Overpass + county
 * GIS). Only src/entrypoints/background.ts imports this. Every query is built here from numbers;
 * content scripts can't send raw query text.
 */
import { browser } from 'wxt/browser';
import { NEIGHBORHOOD_ORIGINS, OVERPASS_ENDPOINTS } from '@/features/neighborhood/access';
import { parseCatchment, sourcesFor, type Catchment } from '@/features/neighborhood/catchment';
import {
  bboxAround,
  nearest,
  parseOverpass,
  poiQuery,
  roadsQuery,
  tjQuery,
  validBbox,
  walkQuery,
  type Bbox,
  type LatLng,
  type OsmItem,
} from '@/features/neighborhood/osm';
import type { AreaData, SpotData } from '@/shared/messaging';
import { isRetryableStatus, RateLimiter, RetryableError } from '@/shared/rate-limit';
import { cacheGet, cacheSet, DAY_MS } from '@/shared/storage';
import { logger } from '@/shared/log';

const log = logger('neighborhood');

// Overpass asks for gentle use: one request at a time, a second apart.
const overpassLimiter = new RateLimiter({
  concurrency: 1,
  minSpacingMs: 1000,
  maxRetries: 1,
  baseBackoffMs: 2500,
});
const gisLimiter = new RateLimiter({ concurrency: 2, minSpacingMs: 250 });

const memo = new Map<string, { t: number; v: OsmItem[] }>();
const MEMO_TTL = 60 * 60 * 1000;
const MEMO_MAX = 30;
let preferred = 0;
/**
 * Circuit breaker, per server: after a failure, skip that server for a minute. Queries from
 * several Maps tabs interleave, so a single "all down" flag let each tab wait out the same timeout.
 */
const DOWN_MS = 60_000;
const downUntil = new Map<string, number>();
class ServerDown extends Error {}
const BUSY = 'OpenStreetMap’s free servers are overloaded right now. Try again in a few minutes.';

export async function hasAccess(): Promise<boolean> {
  try {
    return await browser.permissions.contains({ origins: NEIGHBORHOOD_ORIGINS });
  } catch {
    return false;
  }
}

async function requireAccess(): Promise<void> {
  if (!(await hasAccess())) throw new Error('needs-permission');
}

const inflight = new Map<string, Promise<OsmItem[]>>();

/** Identical queries share one request (e.g. two quick refreshes of the same view). */
function overpass(query: string): Promise<OsmItem[]> {
  const hit = memo.get(query);
  if (hit && Date.now() - hit.t < MEMO_TTL) return Promise.resolve(hit.v);
  let p = inflight.get(query);
  if (!p) {
    p = overpassUncached(query).finally(() => inflight.delete(query));
    inflight.set(query, p);
  }
  return p;
}

async function overpassUncached(query: string): Promise<OsmItem[]> {
  const failures: string[] = [];
  for (let i = 0; i < OVERPASS_ENDPOINTS.length; i++) {
    const idx = (preferred + i) % OVERPASS_ENDPOINTS.length;
    const url = OVERPASS_ENDPOINTS[idx]!;
    try {
      const json = await overpassLimiter.schedule(async () => {
        // Checked once we have the slot: a query that queued behind a failing one must not
        // retry the same dead servers.
        if (Date.now() < (downUntil.get(url) ?? 0))
          throw new ServerDown('skipped, failed recently');
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 30_000);
        try {
          const res = await fetch(url, {
            method: 'POST',
            credentials: 'omit',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: `data=${encodeURIComponent(query)}`,
            signal: ctrl.signal,
          });
          if (isRetryableStatus(res.status))
            throw new RetryableError(`HTTP ${res.status}`, res.status);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          // Broken mirrors answer 200 with an HTML error page, so parse defensively.
          const text = await res.text();
          try {
            return JSON.parse(text) as unknown;
          } catch {
            throw new Error('not JSON (server error page)');
          }
        } catch (e) {
          // Mark it before the slot is released, or the next queued query starts on this same
          // server first. 429/5xx get their one retry, so those are marked below instead.
          if (!(e instanceof RetryableError)) downUntil.set(url, Date.now() + DOWN_MS);
          throw e;
        } finally {
          clearTimeout(timer);
        }
      });
      const items = parseOverpass(json);
      preferred = idx;
      downUntil.delete(url);
      memo.set(query, { t: Date.now(), v: items });
      if (memo.size > MEMO_MAX) memo.delete(memo.keys().next().value!);
      return items;
    } catch (e) {
      if (!(e instanceof ServerDown)) downUntil.set(url, Date.now() + DOWN_MS);
      failures.push(`${new URL(url).hostname}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  log.debug('overpass failed', failures);
  throw new Error(BUSY);
}

/** Slim walk items to what scoring needs, so the message to the tab stays small. */
const WALK_KEYS = ['amenity', 'shop', 'leisure', 'highway', 'railway'];
function slim(items: OsmItem[]): OsmItem[] {
  return items.map((it) => ({
    id: it.id,
    lat: it.lat,
    lng: it.lng,
    tags: Object.fromEntries(WALK_KEYS.filter((k) => it.tags[k]).map((k) => [k, it.tags[k]!])),
  }));
}

export async function loadArea(bbox: Bbox, walk: boolean): Promise<AreaData> {
  if (!validBbox(bbox)) throw new Error('Zoom in a bit further.');
  await requireAccess();
  const pois = await overpass(poiQuery(bbox));
  // The walk score near the edges needs amenities up to 2 km outside the view.
  const walkBox = expandForWalk(bbox);
  const walkItems =
    walk && validBbox(walkBox) ? slim(await overpass(walkQuery(walkBox))) : undefined;
  return { pois, walkItems };
}

function expandForWalk(b: Bbox): Bbox {
  const dLat = 2000 / 111320;
  const dLng = 2000 / (111320 * Math.cos((((b.s + b.n) / 2) * Math.PI) / 180));
  return { s: b.s - dLat, w: b.w - dLng, n: b.n + dLat, e: b.e + dLng };
}

export async function loadSpot(p: LatLng): Promise<SpotData> {
  await requireAccess();
  const errors: string[] = [];
  const ok = { places: true, walk: true, roads: true, schools: true };
  const box = bboxAround(p, 2200);
  const settle = async <T>(
    part: keyof typeof ok,
    what: string,
    fn: () => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    try {
      return await fn();
    } catch (e) {
      ok[part] = false;
      const msg = e instanceof Error ? e.message : String(e);
      if (!errors.some((x) => x.endsWith(msg))) errors.push(`${what}: ${msg}`);
      return fallback;
    }
  };
  const catchmentsP = settle('schools', 'School areas', () => catchments(p), [] as Catchment[]);
  const pois = await settle('places', 'Places', () => overpass(poiQuery(box)), [] as OsmItem[]);
  const walkItems = await settle(
    'walk',
    'Walk score',
    () => overpass(walkQuery(box)).then(slim),
    [] as OsmItem[],
  );
  const roads = await settle('roads', 'Roads', () => overpass(roadsQuery(p)), [] as OsmItem[]);
  let tj = pois.filter((i) => /trader joe/i.test(`${i.tags.name ?? ''} ${i.tags.brand ?? ''}`));
  if (!tj.length && ok.places)
    tj = await settle(
      'places',
      "Trader Joe's",
      () => overpass(tjQuery(p, 40_000)),
      [] as OsmItem[],
    );
  const near = nearest(p, tj);
  return {
    pois,
    walkItems,
    roads,
    tj: near ? { item: near.item, meters: near.meters } : undefined,
    catchments: await catchmentsP,
    errors,
    ok,
  };
}

async function catchments(p: LatLng): Promise<Catchment[]> {
  const key = `nbhd:catchment:${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
  const cached = await cacheGet<Catchment[]>(key);
  if (cached) return cached;
  const out: Catchment[] = [];
  for (const src of sourcesFor(p)) {
    const bodies = await Promise.all(
      src.urls(p).map((url) =>
        gisLimiter.schedule(async () => {
          const res = await fetch(url, { credentials: 'omit' });
          if (isRetryableStatus(res.status))
            throw new RetryableError(`HTTP ${res.status}`, res.status);
          return res.ok ? ((await res.json()) as unknown) : null;
        }),
      ),
    );
    const c = parseCatchment(src, bodies);
    if (c) out.push(c);
  }
  await cacheSet(key, out, 7 * DAY_MS);
  return out;
}
