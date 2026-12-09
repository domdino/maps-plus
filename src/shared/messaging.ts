import { browser } from 'wxt/browser';
import type { Catchment } from '@/features/neighborhood/catchment';
import type { Bbox, OsmItem } from '@/features/neighborhood/osm';

/**
 * Typed messages from content scripts to the background worker. The background worker is the
 * only place that makes network requests (rate limiting + CORS live there).
 */
export interface PanoDateProgress {
  step: number;
  total: number;
}

export interface PanoDateResult {
  /** Unix seconds (midpoint of the final ≤2 s window). */
  timestamp: number;
  /** Half-width of the uncertainty window, in seconds. */
  accuracy: number;
  year: number;
  month: number;
  /** IANA time zone of the photo location, from the bundled offline lookup. */
  timeZone?: string;
}

export interface PlaceDetails {
  name?: string;
  address?: string;
  category?: string;
  photoUrl?: string;
}

/** Neighborhood Scorecard: places for the visible map, and everything about one spot. */
export interface AreaData {
  pois: OsmItem[];
  walkItems?: OsmItem[];
}

export interface SpotData {
  pois: OsmItem[];
  walkItems: OsmItem[];
  roads: OsmItem[];
  tj?: { item: OsmItem; meters: number };
  catchments: Catchment[];
  /** Parts that failed (the rest of the card still shows). */
  errors: string[];
  /** Which parts actually loaded, so the card never presents a failed lookup as "none nearby". */
  ok: { places: boolean; walk: boolean; roads: boolean; schools: boolean };
}

export type Request =
  | { type: 'pano-date/resolve'; lat: number; lng: number; panoId?: string; requestId: string }
  | { type: 'places/details'; key: string; name: string; lat: number; lng: number }
  | { type: 'image/data-url'; url: string; maxWidth: number; quality: number }
  | { type: 'options/open'; section?: string }
  | { type: 'nbhd/access' }
  | { type: 'nbhd/area'; bbox: Bbox; walk: boolean }
  | { type: 'nbhd/spot'; lat: number; lng: number };

export type Response<T extends Request['type']> = T extends 'pano-date/resolve'
  ? PanoDateResult
  : T extends 'places/details'
    ? PlaceDetails
    : T extends 'image/data-url'
      ? string | null
      : T extends 'options/open'
        ? true
        : T extends 'nbhd/access'
          ? boolean
          : T extends 'nbhd/area'
            ? AreaData
            : T extends 'nbhd/spot'
              ? SpotData
              : never;

export type Envelope<T> = { ok: true; value: T } | { ok: false; error: string };

/** Progress pushed from background to the tab that asked for a pano date. */
export interface PanoProgressMessage {
  type: 'pano-date/progress';
  requestId: string;
  progress: PanoDateProgress;
}

export async function send<R extends Request>(req: R): Promise<Response<R['type']>> {
  const env = (await browser.runtime.sendMessage(req)) as Envelope<Response<R['type']>> | undefined;
  if (!env) throw new Error('No response from background worker');
  if (!env.ok) throw new Error(env.error);
  return env.value;
}
