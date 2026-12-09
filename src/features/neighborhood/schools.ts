/** School helpers: a level label and look-up links (ratings sites don't allow embedding scores). */
import type { OsmItem } from './osm';

export function schoolLevel(t: Record<string, string>): string {
  const n = (t.name ?? '').toLowerCase();
  if (t.grades) return `Grades ${t.grades}`;
  if (/high school|\bhs\b|academy/.test(n)) return 'High school';
  if (/middle|junior high/.test(n)) return 'Middle school';
  if (/elementary|primary|grade school/.test(n)) return 'Elementary';
  if (/k-?8\b/.test(n)) return 'K-8';
  return 'School';
}

/** Two-letter US state from tags, or Oregon / Washington guessed from position near Portland. */
export function guessState(item: {
  lat: number;
  lng: number;
  tags: Record<string, string>;
}): string {
  const st = (item.tags['addr:state'] ?? '').toUpperCase();
  if (/^[A-Z]{2}$/.test(st)) return st;
  if (st === 'OREGON') return 'OR';
  if (st === 'WASHINGTON') return 'WA';
  if (item.lng < -116.4 && item.lng > -124.9) {
    if (item.lat > 45.65) return 'WA';
    if (item.lat < 45.55 && item.lat > 41.99) return 'OR';
  }
  return '';
}

export interface Link {
  label: string;
  url: string;
}

const g = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`;

export function schoolLinks(item: OsmItem): Link[] {
  const name = item.tags.name || 'school';
  const city = item.tags['addr:city'] ?? '';
  const state = guessState(item);
  const q = `${name} ${city} ${state}`.trim();
  const links: Link[] = [
    {
      label: 'GreatSchools',
      url: `https://www.greatschools.org/search/search.page?q=${encodeURIComponent(q)}`,
    },
    { label: 'Niche', url: g(`${name} ${city} site:niche.com`) },
  ];
  if (state === 'OR')
    links.push({
      label: 'Oregon report card',
      url: g(`${name} at-a-glance report card site:oregon.gov`),
    });
  else if (state === 'WA')
    links.push({
      label: 'WA report card',
      url: g(`${name} site:washingtonstatereportcard.ospi.k12.wa.us`),
    });
  else links.push({ label: 'Report card', url: g(`${name} ${city} school report card`) });
  return links;
}
