import { describe, expect, it } from 'vitest';
import ok from './fixtures/single-image-search.ok.json';
import noResults from './fixtures/single-image-search.no-results.json';
import historical from './fixtures/single-image-search.historical.json';
import {
  buildSingleImageSearchRequest,
  parseSingleImageSearchResponse,
  type SearchParams,
} from '@/features/pano-date/protobuf';
import {
  CONTROL_WINDOW,
  monthWindow,
  newerCapture,
  resolvePanoDate,
  stepsNeeded,
  PanoDateError,
} from '@/features/pano-date/resolver';

describe('buildSingleImageSearchRequest', () => {
  it('builds the month lookup (with image key)', () => {
    expect(
      buildSingleImageSearchRequest({
        lat: 40.758,
        lng: -73.9855,
        panoId: 'ywskIOsAFskiKHt5fwIUWA',
      }),
    ).toEqual([
      ['apiv3'],
      [[null, null, 40.758, -73.9855], 30],
      [null, null, null, null, null, null, null, null, [2], null, [[[2, true, 2]]]],
      [[2, 6]],
      [2, 'ywskIOsAFskiKHt5fwIUWA'],
    ]);
  });
  it('puts photoAge at queryOptions.filterOptions[10]', () => {
    const req = buildSingleImageSearchRequest({
      lat: 1,
      lng: 2,
      photoAge: { startSeconds: 10, endSeconds: 20 },
    });
    const q = req[2] as unknown[];
    expect((q[0] as unknown[])[10]).toEqual([10, 20]);
    expect((q[0] as unknown[]).slice(0, 10).every((x) => x === null)).toBe(true);
    expect(req).toHaveLength(4); // no image key
  });
});

describe('parseSingleImageSearchResponse', () => {
  it('reads a real success response (captured 2026-11, public Times Square pano)', () => {
    expect(parseSingleImageSearchResponse(ok)).toEqual({
      ok: true,
      statusCode: 0,
      panoId: 'ywskIOsAFskiKHt5fwIUWA',
      year: 2024,
      month: 8,
      lat: 40.75800333244899,
      lng: -73.98556809141381,
      otherDates: [
        { year: 2022, month: 8 },
        { year: 2014, month: 6 },
        { year: 2011, month: 8 },
      ],
    });
  });
  it('reads the same pano after newer imagery replaced it (captured 2026-12-09)', () => {
    const r = parseSingleImageSearchResponse(historical);
    expect(r).toMatchObject({ ok: true, panoId: 'ywskIOsAFskiKHt5fwIUWA', year: 2024, month: 8 });
    // The time-machine list now leads with a newer capture than the pano's own month.
    expect(r.otherDates?.[0]).toEqual({ year: 2026, month: 4 });
    expect(r.otherDates).toHaveLength(15);
    expect(newerCapture(2024, 8, r.otherDates)).toEqual({ year: 2026, month: 4 });
  });
  it('reads NO_RESULTS', () => {
    expect(parseSingleImageSearchResponse(noResults)).toEqual({ ok: false, statusCode: 5 });
  });
  it('never throws on junk', () => {
    for (const junk of [null, 1, 'x', [], [null], [[0]], {}]) {
      expect(parseSingleImageSearchResponse(junk).ok).toBe(false);
    }
  });
});

describe('resolvePanoDate', () => {
  const LIVE = 'ywskIOsAFskiKHt5fwIUWA';
  /** Fake server: one pano captured at `truth` (Unix s), in 2024-08. */
  function fakeSearch(truth: number) {
    const calls: SearchParams[] = [];
    const fn = async (p: SearchParams) => {
      calls.push(p);
      if (p.panoId)
        return { ok: true, statusCode: 0, year: 2024, month: 8, lat: 40.758, lng: -73.985 };
      // Unfiltered location lookup: this pano is the live one here.
      if (!p.photoAge) return { ok: true, statusCode: 0, panoId: LIVE, year: 2024, month: 8 };
      const a = p.photoAge;
      const hit = truth >= a.startSeconds && truth <= a.endSeconds;
      return hit ? { ok: true, statusCode: 0 } : { ok: false, statusCode: 5 };
    };
    return { fn, calls };
  }

  it('finds the capture time within ±2 s in ~24 requests', async () => {
    const truth = Date.UTC(2024, 7, 17, 14, 3, 27) / 1000;
    const { fn, calls } = fakeSearch(truth);
    const progress: number[] = [];
    const r = await resolvePanoDate(
      { lat: 40.758, lng: -73.985, panoId: 'ywskIOsAFskiKHt5fwIUWA' },
      fn,
      {
        onProgress: (s) => progress.push(s),
      },
    );
    expect(Math.abs(r.timestamp - truth)).toBeLessThanOrEqual(2);
    expect(r.accuracy).toBeLessThanOrEqual(1);
    expect(calls.length).toBeGreaterThanOrEqual(20);
    expect(calls.length).toBeLessThanOrEqual(24);
    expect(progress.at(-1)).toBe(calls.length - 2); // the two lookups aren't counted
    expect(r.steps).toBe(calls.length);
  });

  it('handles captures at the very edges of the month', async () => {
    for (const truth of [Date.UTC(2024, 7, 1) / 1000, Date.UTC(2024, 8, 1) / 1000 - 1]) {
      const r = await resolvePanoDate({ lat: 0, lng: 0, panoId: 'x' }, fakeSearch(truth).fn);
      expect(Math.abs(r.timestamp - truth)).toBeLessThanOrEqual(2);
    }
  });

  it('throws a typed error when nothing is there', async () => {
    await expect(
      resolvePanoDate({ lat: 0, lng: 0 }, async () => ({ ok: false, statusCode: 5 })),
    ).rejects.toBeInstanceOf(PanoDateError);
  });

  it('refuses older imagery without spending the bisection requests', async () => {
    const calls: SearchParams[] = [];
    const first = parseSingleImageSearchResponse(historical);
    const err = await resolvePanoDate(
      { lat: 40.758, lng: -73.9855, panoId: 'ywskIOsAFskiKHt5fwIUWA' },
      async (p) => {
        calls.push(p);
        return first;
      },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PanoDateError);
    expect((err as PanoDateError).code).toBe('historical');
    expect((err as PanoDateError).message).toContain('2026-04');
    expect(calls).toHaveLength(1);
  });

  it('reports "filter ignored" when the negative control still finds imagery', async () => {
    const calls: SearchParams[] = [];
    const err = await resolvePanoDate({ lat: 0, lng: 0, panoId: 'x' }, async (p) => {
      calls.push(p);
      // Google ignoring photoAge: every request returns the pano.
      return { ok: true, statusCode: 0, year: 2024, month: 8 };
    }).catch((e: unknown) => e);
    expect((err as PanoDateError).code).toBe('filter-ignored');
    expect(calls).toHaveLength(3); // month lookup + live check + control, no bisection
    expect(calls[2]!.photoAge).toEqual(CONTROL_WINDOW);
  });

  it('spots older imagery when Google leaves the newer capture out of the list', async () => {
    // Seen live 2026-12-13: the 2024-08 pano listed only 2022-08, 2014-06 and 2011-08, while a
    // plain location lookup returned the 2026-04 pano.
    const calls: SearchParams[] = [];
    const err = await resolvePanoDate({ lat: 40.758, lng: -73.9855, panoId: LIVE }, async (p) => {
      calls.push(p);
      return p.panoId
        ? {
            ok: true,
            statusCode: 0,
            panoId: LIVE,
            year: 2024,
            month: 8,
            otherDates: [{ year: 2022, month: 8 }],
          }
        : { ok: true, statusCode: 0, panoId: 'newer', year: 2026, month: 4 };
    }).catch((e: unknown) => e);
    expect((err as PanoDateError).code).toBe('historical');
    expect((err as PanoDateError).message).toContain('2026-04');
    expect(calls).toHaveLength(2);
  });

  it('never returns a window edge as the answer', async () => {
    // Control passes but every month window matches → would converge on the window start.
    const allHits = async (p: SearchParams) =>
      p.photoAge === CONTROL_WINDOW
        ? { ok: false, statusCode: 5 }
        : { ok: true, statusCode: 0, year: 2024, month: 8 };
    await expect(resolvePanoDate({ lat: 0, lng: 0, panoId: 'x' }, allHits)).rejects.toMatchObject({
      code: 'filter-ignored',
    });
    // No window ever matches (the 2026-12-09 symptom) → would converge on the window end.
    const noHits = async (p: SearchParams) =>
      p.photoAge ? { ok: false, statusCode: 5 } : { ok: true, statusCode: 0, year: 2024, month: 8 };
    await expect(resolvePanoDate({ lat: 0, lng: 0, panoId: 'x' }, noHits)).rejects.toMatchObject({
      code: 'no-match',
    });
  });

  it('can be aborted', async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(
      resolvePanoDate({ lat: 0, lng: 0 }, fakeSearch(0).fn, { signal: ac.signal }),
    ).rejects.toThrow('Cancelled');
  });

  it('month window has slack on both sides', () => {
    const [a, b] = monthWindow(2024, 2);
    expect(a).toBe(Date.UTC(2024, 1, 1) / 1000 - 2 * 86400);
    expect(b).toBe(Date.UTC(2024, 2, 1) / 1000 + 2 * 86400);
    expect(stepsNeeded(a, b, 2)).toBe(21);
  });
});
