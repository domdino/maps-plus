/**
 * Walkability estimate, modelled loosely on the published Walk Score method: weighted amenity
 * categories, full credit within 400 m, smoothly decaying to zero at 2 km. Not the official
 * Walk Score. Ported from PNW Scout.
 */
import type { LatLng, OsmItem } from './osm';

const WALK_CATEGORIES = {
  grocery: [3],
  restaurant: [0.75, 0.45, 0.25, 0.25, 0.225, 0.225, 0.225, 0.225, 0.2, 0.2],
  shopping: [0.5, 0.45, 0.4, 0.35, 0.3],
  coffee: [1.25, 0.75],
  bank: [1],
  park: [1],
  school: [1],
  books: [1],
  entertainment: [1],
  transit: [0.5, 0.3, 0.2],
} as const;
type Cat = keyof typeof WALK_CATEGORIES;
const CATS = Object.keys(WALK_CATEGORIES) as Cat[];
const WALK_TOTAL = CATS.reduce((s, c) => s + WALK_CATEGORIES[c].reduce((x, y) => x + y, 0), 0);

export function walkCategory(t: Record<string, string>): Cat | null {
  const a = t.amenity;
  const s = t.shop;
  const l = t.leisure;
  if (s && ['supermarket', 'greengrocer', 'grocery', 'butcher', 'deli'].includes(s))
    return 'grocery';
  if (a === 'cafe') return 'coffee';
  if (a && ['restaurant', 'bar', 'pub', 'fast_food', 'ice_cream', 'biergarten'].includes(a))
    return 'restaurant';
  if (s === 'books' || a === 'library') return 'books';
  if (a === 'bank' || a === 'post_office' || a === 'pharmacy' || s === 'chemist') return 'bank';
  if (l === 'park' || l === 'playground') return 'park';
  if (a === 'school' || a === 'kindergarten') return 'school';
  if (a && ['cinema', 'theatre', 'arts_centre', 'community_centre'].includes(a))
    return 'entertainment';
  if (t.highway === 'bus_stop' || ['station', 'tram_stop', 'halt'].includes(t.railway ?? ''))
    return 'transit';
  if (s && !['vacant', 'car', 'car_repair', 'storage_rental', 'fuel'].includes(s))
    return 'shopping';
  return null;
}

export function decay(d: number): number {
  if (d <= 400) return 1;
  if (d >= 2000) return 0;
  const x = (d - 400) / 1600;
  return Math.max(0, 1 - x * x * (3 - 2 * x)); // smoothstep falloff
}

/** Scores 0–100 for each cell. Items are bucketed on a 400 m grid so big areas stay fast. */
export function computeWalkScores(items: OsmItem[], cells: LatLng[], refLat = 45): Float32Array {
  const k = Math.cos((refLat * Math.PI) / 180);
  const B = 400;
  const buckets = new Map<string, Array<{ x: number; y: number; cat: Cat }>>();
  for (const it of items) {
    const cat = walkCategory(it.tags);
    if (!cat) continue;
    const x = it.lng * 111320 * k;
    const y = it.lat * 111320;
    const key = `${Math.floor(x / B)},${Math.floor(y / B)}`;
    let arr = buckets.get(key);
    if (!arr) buckets.set(key, (arr = []));
    arr.push({ x, y, cat });
  }
  const reach = Math.ceil(2000 / B);
  const scores = new Float32Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!;
    const cx = cell.lng * 111320 * k;
    const cy = cell.lat * 111320;
    const bx = Math.floor(cx / B);
    const by = Math.floor(cy / B);
    const best = Object.fromEntries(CATS.map((c) => [c, [] as number[]])) as Record<Cat, number[]>;
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        for (const p of buckets.get(`${bx + dx},${by + dy}`) ?? []) {
          const v = decay(Math.hypot(p.x - cx, p.y - cy));
          if (v <= 0) continue;
          const list = best[p.cat];
          const cap = WALK_CATEGORIES[p.cat].length;
          if (list.length < cap) list.push(v);
          else if (v > list[cap - 1]!) list[cap - 1] = v;
          else continue;
          list.sort((a, b) => b - a);
        }
      }
    }
    let sum = 0;
    for (const c of CATS) best[c].forEach((v, j) => (sum += WALK_CATEGORIES[c][j]! * v));
    scores[i] = Math.min(100, (sum / WALK_TOTAL) * 100);
  }
  return scores;
}

/** 0 = red, 50 = amber, 100 = green. */
export function walkColor(score: number): [number, number, number] {
  const s = Math.max(0, Math.min(100, score)) / 100;
  const stops: Array<[number, [number, number, number]]> = [
    [0, [214, 48, 49]],
    [0.5, [245, 176, 65]],
    [1, [39, 174, 96]],
  ];
  const [a, b] = s <= 0.5 ? [stops[0]!, stops[1]!] : [stops[1]!, stops[2]!];
  const t = (s - a[0]) / (b[0] - a[0]);
  return a[1].map((v, i) => Math.round(v + (b[1][i]! - v) * t)) as [number, number, number];
}

export function walkLabel(score: number): string {
  if (score >= 90) return "Walker's paradise";
  if (score >= 70) return 'Very walkable';
  if (score >= 50) return 'Somewhat walkable';
  if (score >= 25) return 'Car-dependent';
  return 'Very car-dependent';
}
