import { describe, expect, it } from 'vitest';
import {
  bboxAround,
  estDriveMinutes,
  nearest,
  parseOverpass,
  poiQuery,
  roadsQuery,
  splitLayers,
  validBbox,
  type OsmItem,
} from '@/features/neighborhood/osm';
import { computeWalkScores, decay, walkColor, walkLabel } from '@/features/neighborhood/walk';
import { busyRoads, distanceToLine, roadVerdict } from '@/features/neighborhood/roads';
import { guessState, schoolLevel, schoolLinks } from '@/features/neighborhood/schools';
import { parseCatchment, SOURCES, sourcesFor, tidyName } from '@/features/neighborhood/catchment';

const SELLWOOD = { lat: 45.4651, lng: -122.6512 };
const item = (id: string, lat: number, lng: number, tags: Record<string, string>): OsmItem => ({
  id,
  lat,
  lng,
  tags,
});

describe('osm parsing', () => {
  it('normalises nodes, ways with centers, bounds and geometry; drops junk and dupes', () => {
    const items = parseOverpass({
      elements: [
        {
          type: 'node',
          id: 1,
          lat: 45.46,
          lon: -122.65,
          tags: { amenity: 'cafe', name: 'Bertie Lou’s' },
        },
        { type: 'node', id: 1, lat: 45.46, lon: -122.65, tags: {} },
        {
          type: 'way',
          id: 2,
          center: { lat: 45.47, lon: -122.66 },
          tags: { amenity: 'school', name: 'Llewellyn' },
        },
        {
          type: 'way',
          id: 3,
          bounds: { minlat: 45.4, minlon: -122.7, maxlat: 45.41, maxlon: -122.69 },
          tags: { shop: 'mall' },
        },
        {
          type: 'way',
          id: 4,
          geometry: [
            { lat: 45.465, lon: -122.66 },
            { lat: 45.466, lon: -122.64 },
          ],
          tags: { highway: 'primary', name: 'SE Tacoma St', bogus: 7 },
        },
        { type: 'node', id: 5, tags: { amenity: 'cafe' } },
        null,
        'x',
      ],
    });
    expect(items.map((i) => i.id)).toEqual(['n1', 'w2', 'w3', 'w4']);
    expect(items[2]!.bounds).toEqual({ s: 45.4, w: -122.7, n: 45.41, e: -122.69 });
    expect(items[3]!.line).toHaveLength(2);
    expect(items[3]!.tags).toEqual({ highway: 'primary', name: 'SE Tacoma St' });
    expect(parseOverpass({ remark: 'busy' })).toEqual([]);
  });

  it('builds queries from numbers only and caps the area', () => {
    const b = bboxAround(SELLWOOD, 2000);
    expect(validBbox(b)).toBe(true);
    expect(poiQuery(b)).toContain('45.44713,-122.67682,45.48307,-122.62558');
    expect(roadsQuery(SELLWOOD)).toContain('around:400,45.46510,-122.65120');
    expect(validBbox(bboxAround(SELLWOOD, 40_000))).toBe(false);
    expect(validBbox({ s: 1, w: 1, n: 0, e: 2 })).toBe(false);
  });

  it('filters chains, drive-thrus, mall and strip-mall cafés but keeps independents', () => {
    const lot = {
      type: 'way',
      id: 90,
      bounds: { minlat: 45.47, minlon: -122.63, maxlat: 45.471, maxlon: -122.6285 },
      tags: { amenity: 'parking' },
    };
    const l = splitLayers(
      parseOverpass({
        elements: [
          {
            type: 'node',
            id: 1,
            lat: 45.46,
            lon: -122.65,
            tags: { amenity: 'cafe', name: 'Bertie Lou’s Cafe' },
          },
          {
            type: 'node',
            id: 2,
            lat: 45.46,
            lon: -122.651,
            tags: { amenity: 'cafe', name: 'Starbucks' },
          },
          {
            type: 'node',
            id: 3,
            lat: 45.46,
            lon: -122.652,
            tags: { amenity: 'cafe', name: 'Espresso Stand', drive_through: 'yes' },
          },
          {
            type: 'node',
            id: 4,
            lat: 45.4711,
            lon: -122.629,
            tags: { amenity: 'cafe', name: 'Lot Coffee' },
          },
          lot,
          {
            type: 'node',
            id: 5,
            lat: 45.46,
            lon: -122.64,
            tags: { craft: 'brewery', name: 'Ancestry Brewing' },
          },
          {
            type: 'node',
            id: 6,
            lat: 45.46,
            lon: -122.64,
            tags: { craft: 'brewery', name: "BJ's Restaurant & Brewhouse" },
          },
          {
            type: 'node',
            id: 7,
            lat: 45.45,
            lon: -122.63,
            tags: { shop: 'supermarket', name: "Trader Joe's" },
          },
          { type: 'node', id: 8, lat: 45.45, lon: -122.63, tags: { leisure: 'playground' } },
        ],
      }),
    );
    expect(l.coffee.map((c) => c.tags.name)).toEqual(['Bertie Lou’s Cafe']);
    expect(l.filtered.map((f) => f.reason).sort()).toEqual([
      'chain',
      'chain',
      'drive-thru',
      'strip mall?',
    ]);
    expect(l.brewery.map((b) => b.tags.name)).toEqual(['Ancestry Brewing']);
    expect([l.tj.length, l.playground.length]).toEqual([1, 1]);
  });

  it('nearest + drive time', () => {
    const n = nearest(SELLWOOD, [item('a', 45.47, -122.65, {}), item('b', 45.5, -122.65, {})]);
    expect(n?.item.id).toBe('a');
    expect(Math.round(n!.meters)).toBe(553); // 545 m north + 94 m west
    expect(estDriveMinutes(5000)).toBe(10);
    expect(nearest(SELLWOOD, [])).toBeNull();
  });
});

describe('walk score', () => {
  it('decays from full credit at 400 m to zero at 2 km', () => {
    expect([decay(0), decay(400), decay(2000), decay(5000)]).toEqual([1, 1, 0, 0]);
    expect(decay(1200)).toBeCloseTo(0.5, 5);
  });
  it('scores a busy block above an empty one, capped at 100', () => {
    const near = (n: number, tags: Record<string, string>) =>
      Array.from({ length: n }, (_, i) =>
        item(`${tags.amenity ?? tags.shop}${i}`, SELLWOOD.lat + i * 1e-4, SELLWOOD.lng, tags),
      );
    const items = [
      ...near(1, { shop: 'supermarket' }),
      ...near(10, { amenity: 'restaurant' }),
      ...near(5, { shop: 'clothes' }),
      ...near(2, { amenity: 'cafe' }),
      ...near(1, { amenity: 'bank' }),
      ...near(1, { leisure: 'park' }),
      ...near(1, { amenity: 'school' }),
      ...near(1, { amenity: 'library' }),
      ...near(1, { amenity: 'cinema' }),
      ...near(3, { highway: 'bus_stop' }),
    ];
    const [full, empty] = computeWalkScores(items, [SELLWOOD, { lat: 46.5, lng: -121 }], 45.5);
    expect(full).toBeCloseTo(100, 3);
    expect(empty).toBe(0);
    expect(walkLabel(full!)).toBe("Walker's paradise");
    expect(walkLabel(10)).toBe('Very car-dependent');
    expect(walkColor(0)).toEqual([214, 48, 49]);
    expect(walkColor(100)).toEqual([39, 174, 96]);
  });
});

describe('busy roads', () => {
  const road = (
    id: string,
    tags: Record<string, string>,
    line: Array<[number, number]>,
  ): OsmItem => ({
    ...item(id, line[0]![0], line[0]![1], tags),
    line: line.map(([lat, lng]) => ({ lat, lng })),
  });
  it('measures distance to a segment, not just to vertices', () => {
    const d = distanceToLine({ lat: 45.4651, lng: -122.65 }, [
      { lat: 45.466, lng: -122.66 },
      { lat: 45.466, lng: -122.64 },
    ]);
    expect(Math.round(d)).toBe(100);
  });
  it('flags close freeways and rail, ignores far side streets, dedupes by name', () => {
    const p = { lat: 45.4651, lng: -122.65 };
    const hits = busyRoads(p, [
      road('m', { highway: 'motorway', ref: 'I 5', name: 'Interstate 5' }, [
        [45.466, -122.66],
        [45.466, -122.64],
      ]),
      road('m2', { highway: 'motorway', ref: 'I 5', name: 'Interstate 5' }, [
        [45.467, -122.66],
        [45.467, -122.64],
      ]),
      road('s', { highway: 'secondary', name: 'SE 17th Ave' }, [
        [45.46, -122.66],
        [45.47, -122.66],
      ]),
      road('r', { railway: 'rail', name: 'UP Brooklyn Sub' }, [
        [45.4675, -122.66],
        [45.4675, -122.64],
      ]),
    ]);
    expect(hits.map((h) => [h.cls, h.name, Math.round(h.meters), h.level])).toEqual([
      ['motorway', 'I 5 · Interstate 5', 100, 'high'],
      ['railway', 'UP Brooklyn Sub', 267, 'medium'],
    ]);
    expect(roadVerdict(hits).text).toBe('Freeway 100 m away: expect traffic noise');
    expect(roadVerdict([]).level).toBe('low');
  });
});

describe('schools', () => {
  it('labels levels and guesses OR / WA around Portland', () => {
    expect(schoolLevel({ name: 'Sellwood Middle School' })).toBe('Middle school');
    expect(schoolLevel({ name: 'X', grades: 'K-5' })).toBe('Grades K-5');
    expect(guessState({ ...SELLWOOD, tags: {} })).toBe('OR');
    expect(guessState({ lat: 45.63, lng: -122.67, tags: {} })).toBe(''); // the river band: unknown
    expect(guessState({ lat: 45.7, lng: -122.67, tags: {} })).toBe('WA');
    const links = schoolLinks(
      item('s', SELLWOOD.lat, SELLWOOD.lng, { name: 'Llewellyn Elementary' }),
    );
    expect(links.map((l) => l.label)).toEqual(['GreatSchools', 'Niche', 'Oregon report card']);
    expect(links.every((l) => l.url.startsWith('https://'))).toBe(true);
  });
});

describe('catchments (real responses, 2026-12-09)', () => {
  it('only queries a county the point is in', () => {
    expect(sourcesFor(SELLWOOD).map((s) => s.id)).toEqual(['multnomah']);
    // The boxes overlap along the Columbia; the county that doesn't cover the point answers "no match".
    expect(sourcesFor({ lat: 45.627, lng: -122.673 }).map((s) => s.id)).toEqual([
      'multnomah',
      'clark',
    ]);
    expect(sourcesFor({ lat: 45.75, lng: -122.6 }).map((s) => s.id)).toEqual(['clark']);
    expect(sourcesFor({ lat: 45.4871, lng: -122.8037 + -0.2 })).toEqual([]); // west of Beaverton
  });
  it('parses Multnomah (Sellwood) and marks it possibly out of date', () => {
    const src = SOURCES.find((s) => s.id === 'multnomah')!;
    const c = parseCatchment(src, [
      {
        features: [
          {
            attributes: {
              OBJECTID: 64,
              HIGH_SCH: 'CLEVELAND HS',
              MIDDLE_SCH: 'SELLWOOD MIDDLE',
              ELEM_SCH: 'LLEWELLYN',
              MS_GRADE: '6-8',
              ES_GRADE: 'K-5',
            },
          },
        ],
      },
    ]);
    expect(c).toMatchObject({
      elementary: 'Llewellyn',
      middle: 'Sellwood Middle',
      high: 'Cleveland HS',
      stale: true,
      asOf: '2021-03-03',
    });
    expect(src.urls(SELLWOOD)[0]).toContain('geometry=-122.651200,45.465100');
  });
  it('parses Clark County (downtown Vancouver) with its publish date', () => {
    const src = SOURCES.find((s) => s.id === 'clark')!;
    const c = parseCatchment(src, [
      { features: [{ attributes: { desc_: 'Hough', PublishDt: 1791581543000 } }] },
      { features: [{ attributes: { desc_: 'Discovery', PublishDt: 1791585221000 } }] },
      { features: [{ attributes: { desc_: 'Hudsons Bay', PublishDt: 1791581459000 } }] },
    ]);
    expect(c).toMatchObject({
      elementary: 'Hough',
      middle: 'Discovery',
      high: 'Hudsons Bay',
      stale: false,
      asOf: '2026-10-09',
    });
  });
  it('returns null outside every area and tidies odd names', () => {
    expect(parseCatchment(SOURCES[0]!, [{ features: [] }])).toBeNull();
    expect(parseCatchment(SOURCES[0]!, [{ error: { code: 400 } }])).toBeNull();
    expect(tidyName('ROOS-JEFF')).toBe('Roos-Jefferson');
    expect(tidyName('Hudsons Bay')).toBe('Hudsons Bay');
    expect(tidyName(7)).toBeUndefined();
  });
});
