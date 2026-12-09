/**
 * Busy-road and railway check for a house: distance from the point to the nearest segment of
 * each busy way from OpenStreetMap. Thresholds are rules of thumb for noise and traffic, not
 * an official standard.
 */
import type { LatLng, OsmItem } from './osm';

export type RoadClass = 'motorway' | 'trunk' | 'primary' | 'secondary' | 'railway';
export type Level = 'high' | 'medium' | 'low';

export interface RoadHit {
  cls: RoadClass;
  name: string;
  meters: number;
  level: Level;
}

const LABEL: Record<RoadClass, string> = {
  motorway: 'Freeway',
  trunk: 'Highway',
  primary: 'Major road',
  secondary: 'Busy road',
  railway: 'Railway',
};
export const roadLabel = (c: RoadClass) => LABEL[c];

/** [high-concern within, medium within] in metres. Beyond the second number it isn't listed. */
const BANDS: Record<RoadClass, [number, number]> = {
  motorway: [150, 400],
  trunk: [100, 300],
  primary: [50, 150],
  secondary: [30, 80],
  railway: [100, 300],
};

export function roadClass(t: Record<string, string>): RoadClass | null {
  const h = (t.highway ?? '').replace(/_link$/, '');
  if (h === 'motorway' || h === 'trunk' || h === 'primary' || h === 'secondary') return h;
  if (t.railway === 'rail' || t.railway === 'light_rail') return 'railway';
  return null;
}

/** Distance in metres from p to the polyline (local equirectangular approximation). */
export function distanceToLine(p: LatLng, line: LatLng[]): number {
  if (!line.length) return Infinity;
  const k = Math.cos((p.lat * Math.PI) / 180) * 111320;
  const toXY = (q: LatLng) => ({ x: (q.lng - p.lng) * k, y: (q.lat - p.lat) * 111320 });
  let prev = toXY(line[0]!);
  let best = Math.hypot(prev.x, prev.y);
  for (let i = 1; i < line.length; i++) {
    const cur = toXY(line[i]!);
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(prev.x * dx + prev.y * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(prev.x + t * dx, prev.y + t * dy));
    prev = cur;
  }
  return best;
}

/** One entry per (class, name), nearest first, only within the bands above. */
export function busyRoads(p: LatLng, ways: OsmItem[]): RoadHit[] {
  const byKey = new Map<string, RoadHit>();
  for (const w of ways) {
    const cls = roadClass(w.tags);
    if (!cls || !w.line?.length) continue;
    const meters = distanceToLine(p, w.line);
    const [hi, med] = BANDS[cls];
    if (meters > med) continue;
    const name =
      w.tags.ref && cls !== 'railway'
        ? [w.tags.ref, w.tags.name].filter(Boolean).join(' · ')
        : w.tags.name || (cls === 'railway' ? 'Rail line' : 'Unnamed');
    const key = `${cls}|${name}`;
    const prev = byKey.get(key);
    if (prev && prev.meters <= meters) continue;
    byKey.set(key, { cls, name, meters, level: meters <= hi ? 'high' : 'medium' });
  }
  return [...byKey.values()].sort((a, b) => a.meters - b.meters);
}

export function roadVerdict(
  hits: RoadHit[],
  fmt: (m: number) => string = (m) => `${Math.round(m)} m`,
): { level: Level; text: string } {
  if (!hits.length) return { level: 'low', text: 'No busy roads or rail lines close by' };
  const top = hits.find((h) => h.level === 'high') ?? hits[0]!;
  return {
    level: top.level,
    text: `${roadLabel(top.cls)} ${fmt(top.meters)} away${top.level === 'high' ? ': expect traffic noise' : ''}`,
  };
}
