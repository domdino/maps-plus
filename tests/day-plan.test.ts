import { describe, expect, it } from 'vitest';
import {
  MAX_URL,
  directionsUrl,
  move,
  routeLinks,
  withHome,
  type RouteStop,
} from '@/features/saved-lasso/route';
import { toRouteChecklistHtml, toRouteCsv } from '@/features/saved-lasso/export/route-checklist';
import { closedMatcher, normName, sanitizeScans } from '@/shared/closed-index';
import { sanitizeHomeBase } from '@/shared/home-base';
import { mapTarget } from '@/shared/map-target';

const stop = (i: number, placeId?: string): RouteStop => ({
  name: `Stop ${i}`,
  lat: 45.5 + i / 1000,
  lng: -122.6 - i / 1000,
  placeId,
});
const stops = (n: number) => Array.from({ length: n }, (_, i) => stop(i + 1));

describe('directionsUrl', () => {
  it('uses exact coordinates and Google’s documented parameters', () => {
    const u = new URL(directionsUrl(stops(3), 'walking'));
    expect(u.origin + u.pathname).toBe('https://www.google.com/maps/dir/');
    expect(u.searchParams.get('api')).toBe('1');
    expect(u.searchParams.get('origin')).toBe('45.501000,-122.601000');
    expect(u.searchParams.get('destination')).toBe('45.503000,-122.603000');
    expect(u.searchParams.get('waypoints')).toBe('45.502000,-122.602000');
    expect(u.searchParams.get('travelmode')).toBe('walking');
    expect(u.search).toContain('45.501000%2C-122.601000'); // commas encoded
  });

  it('uses names + place IDs only when every stop has one', () => {
    const all = [stop(1, 'ChIJa'), stop(2, 'ChIJb'), stop(3, 'ChIJc')];
    const u = new URL(directionsUrl(all, 'driving'));
    expect(u.searchParams.get('origin')).toBe('Stop 1');
    expect(u.searchParams.get('origin_place_id')).toBe('ChIJa');
    expect(u.searchParams.get('waypoints')).toBe('Stop 2');
    expect(u.searchParams.get('waypoint_place_ids')).toBe('ChIJb');
    const mixed = new URL(directionsUrl([stop(1, 'ChIJa'), stop(2), stop(3, 'ChIJc')], 'driving'));
    expect(mixed.searchParams.has('origin_place_id')).toBe(false);
    expect(mixed.searchParams.has('waypoint_place_ids')).toBe(false);
  });

  it('separates waypoints with an encoded pipe', () => {
    const u = directionsUrl(stops(4), 'driving');
    expect(u).toContain('%7C');
    expect(new URL(u).searchParams.get('waypoints')!.split('|')).toHaveLength(2);
  });

  it('needs two stops', () => {
    expect(() => directionsUrl(stops(1), 'driving')).toThrow();
  });
});

describe('routeLinks', () => {
  it('fits up to 11 stops in one link', () => {
    const links = routeLinks(stops(11), 'driving');
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ from: 0, to: 10 });
    expect(new URL(links[0]!.url).searchParams.get('waypoints')!.split('|')).toHaveLength(9);
  });

  it('chains longer routes: each part starts where the last ended', () => {
    const links = routeLinks(stops(25), 'driving');
    expect(links.map((l) => [l.from, l.to])).toEqual([
      [0, 10],
      [10, 20],
      [20, 24],
    ]);
  });

  it('returns nothing for fewer than two stops', () => {
    expect(routeLinks(stops(1), 'driving')).toEqual([]);
    expect(routeLinks([], 'driving')).toEqual([]);
  });

  it('shortens a part when the URL would pass 2,048 characters', () => {
    const long = Array.from({ length: 11 }, (_, i) => ({
      ...stop(i, `ChIJ${'x'.repeat(150)}${i}`),
      name: `${'Very long place name '.repeat(4)}${i}`,
    }));
    const links = routeLinks(long, 'driving');
    expect(links.length).toBeGreaterThan(1);
    for (const l of links) expect(l.url.length).toBeLessThanOrEqual(MAX_URL);
    expect(links.at(-1)!.to).toBe(10);
  });
});

describe('withHome and move', () => {
  const home = { name: 'Home', lat: 1, lng: 2 };
  it('adds home at the start and/or end', () => {
    expect(withHome(stops(2), home, { start: true, end: true }).map((s) => s.name)).toEqual([
      'Home',
      'Stop 1',
      'Stop 2',
      'Home',
    ]);
    expect(withHome(stops(2), home, { start: false, end: true })).toHaveLength(3);
    expect(withHome(stops(2), null, { start: true, end: true })).toHaveLength(2);
    expect(withHome([], home, { start: true, end: true })).toEqual([]);
  });
  it('moves items', () => {
    expect(move(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(move(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(move(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
});

describe('route checklist exports', () => {
  const place = {
    key: 'k',
    name: '<script>alert(1)</script>',
    lat: 45.5,
    lng: -122.6,
    lists: ['=SUM(A1)'],
    note: 'a "note"',
    source: 'intercepted' as const,
  };
  const items = [
    { kind: 'home' as const, label: 'Home & co', lat: 45.4, lng: -122.7 },
    { kind: 'place' as const, place },
  ];
  it('escapes everything in the HTML checklist', () => {
    const html = toRouteChecklistHtml(items, routeLinks(stops(2), 'driving'), 'driving');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('Home (Home &amp; co)');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('https://www.google.com/maps/dir/?api=1&amp;');
  });
  it('makes a formula-safe CSV', () => {
    const csv = toRouteCsv(items);
    expect(csv.split('\r\n')[0]).toBe('﻿stop,name,address,lat,lng,lists,note,google_maps_url');
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain('"a ""note"""');
  });
});

describe('closed-scan index', () => {
  it('normalises names', () => {
    expect(normName('  Café   Olé’s!  ')).toBe('cafe oles');
    expect(normName('BACK DOOR')).toBe(normName('back-door'));
  });

  it('matches only on name AND a shared list', () => {
    const scans = sanitizeScans({
      'Want to go': {
        list: 'Want to go',
        at: 1,
        total: 10,
        complete: true,
        closed: [
          { name: 'Back Door', status: 'permanent' },
          { name: 'Roberts Pool', status: 'temporary' },
          { name: 'Bad', status: 'maybe' },
        ],
      },
      junk: 5,
    });
    expect(scans['Want to go']!.closed).toHaveLength(2);
    const m = closedMatcher(scans);
    expect(m({ name: 'BACK DOOR', lists: ['want to go'] })).toMatchObject({
      status: 'permanent',
      list: 'Want to go',
    });
    expect(m({ name: 'Roberts Pool', lists: ['Favorites', 'Want to go'] })?.status).toBe(
      'temporary',
    );
    expect(m({ name: 'Back Door', lists: ['Favorites'] })).toBeNull();
    expect(m({ name: 'Somewhere else', lists: ['Want to go'] })).toBeNull();
  });
});

describe('home base and map target', () => {
  it('validates stored home bases', () => {
    expect(sanitizeHomeBase({ lat: 45.5, lng: -122.6, label: ' My place ', setAt: 3 })).toEqual({
      lat: 45.5,
      lng: -122.6,
      label: 'My place',
      setAt: 3,
    });
    expect(sanitizeHomeBase({ lat: 95, lng: 0 })).toBeNull();
    expect(sanitizeHomeBase({ lat: '45', lng: 0 })).toBeNull();
    expect(sanitizeHomeBase({ lat: 1, lng: 2 })?.label).toBe('1.00000, 2.00000');
  });

  it('prefers a dropped pin, else the map centre', () => {
    const pin = mapTarget(
      'https://www.google.com/maps/place/1436+SE+Spokane+St,+Portland,+OR/@45.46,-122.65,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d45.4636!4d-122.6517',
    );
    expect(pin).toMatchObject({ lat: 45.4636, lng: -122.6517, isPin: true });
    expect(pin!.title).toBe('1436 SE Spokane St, Portland, OR');
    const centre = mapTarget('https://www.google.com/maps/@45.5,-122.6,15z');
    expect(centre).toMatchObject({ lat: 45.5, lng: -122.6, isPin: false });
    expect(mapTarget('https://www.google.com/maps')).toBeNull();
  });
});
