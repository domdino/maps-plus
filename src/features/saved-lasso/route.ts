/**
 * Day routes: turn an ordered list of stops into Google Maps directions links. No requests.
 *
 * Maps URLs rules (developers.google.com/maps/documentation/urls/get-started, checked 2026-12-09):
 * - https://www.google.com/maps/dir/?api=1&origin=…&destination=…&waypoints=a|b&travelmode=…
 * - at most 9 waypoints per link (3 on mobile browsers), so 11 stops counting start and end;
 * - origin/destination/waypoints take a name, an address or "lat,lng";
 * - *_place_id parameters need their name parameter too, and waypoint_place_ids must line up
 *   one-to-one with waypoints;
 * - URLs are limited to 2,048 characters.
 * Longer routes are split into links that chain: each link starts where the last one ended.
 */
export type TravelMode = 'driving' | 'walking' | 'bicycling';

export interface RouteStop {
  name: string;
  lat: number;
  lng: number;
  /** Google Places ID (ChIJ…), when known. */
  placeId?: string;
}

export interface RouteLink {
  url: string;
  /** Indexes into the stops array, inclusive. */
  from: number;
  to: number;
}

export const MAX_WAYPOINTS = 9;
export const MAX_URL = 2048;

/** Add home as the start and/or end. */
export function withHome(
  stops: readonly RouteStop[],
  home: RouteStop | null,
  opts: { start: boolean; end: boolean },
): RouteStop[] {
  if (!home || !stops.length) return stops.slice();
  return [...(opts.start ? [home] : []), ...stops, ...(opts.end ? [home] : [])];
}

const ll = (s: RouteStop) => `${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;

/** One directions link for stops[from..to]. */
export function directionsUrl(stops: readonly RouteStop[], mode: TravelMode): string {
  if (stops.length < 2) throw new Error('A route needs at least two stops.');
  const first = stops[0]!;
  const last = stops[stops.length - 1]!;
  const mid = stops.slice(1, -1);
  // Names + place IDs only when every stop has an ID (waypoint IDs must pair one-to-one);
  // otherwise exact coordinates, which never resolve to the wrong place.
  const ids = stops.every((s) => !!s.placeId);
  const q = new URLSearchParams({ api: '1' });
  q.set('origin', ids ? first.name : ll(first));
  if (ids) q.set('origin_place_id', first.placeId!);
  q.set('destination', ids ? last.name : ll(last));
  if (ids) q.set('destination_place_id', last.placeId!);
  if (mid.length) {
    q.set('waypoints', mid.map((s) => (ids ? s.name.replace(/\|/g, ' ') : ll(s))).join('|'));
    if (ids) q.set('waypoint_place_ids', mid.map((s) => s.placeId!).join('|'));
  }
  q.set('travelmode', mode);
  return `https://www.google.com/maps/dir/?${q.toString()}`;
}

/** Split the stops into chained directions links that respect Google's limits. */
export function routeLinks(
  stops: readonly RouteStop[],
  mode: TravelMode,
  maxWaypoints = MAX_WAYPOINTS,
): RouteLink[] {
  const links: RouteLink[] = [];
  let i = 0;
  while (i < stops.length - 1) {
    let end = Math.min(i + maxWaypoints + 1, stops.length - 1);
    let url = directionsUrl(stops.slice(i, end + 1), mode);
    while (url.length > MAX_URL && end - i > 1) {
      end--;
      url = directionsUrl(stops.slice(i, end + 1), mode);
    }
    links.push({ url, from: i, to: end });
    i = end;
  }
  return links;
}

/** Move one item in an array (for drag-and-drop and ↑/↓ reordering). */
export function move<T>(arr: readonly T[], from: number, to: number): T[] {
  const out = arr.slice();
  if (from < 0 || from >= out.length) return out;
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x!);
  return out;
}
