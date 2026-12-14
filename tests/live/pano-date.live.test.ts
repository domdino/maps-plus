/**
 * Live check against Google's real SingleImageSearch RPC. Skipped unless LIVE=1:
 *   LIVE=1 npx vitest run tests/live
 * Makes ~28 requests, spaced like the extension does. Never run in CI.
 */
import { describe, expect, it } from 'vitest';
import {
  buildSingleImageSearchRequest,
  parseSingleImageSearchResponse,
  SINGLE_IMAGE_SEARCH_URL,
  type SearchParams,
} from '@/features/pano-date/protobuf';
import { PanoDateError, resolvePanoDate } from '@/features/pano-date/resolver';
import { RateLimiter } from '@/shared/rate-limit';

const limiter = new RateLimiter({ concurrency: 1, minSpacingMs: 150 });

async function search(p: SearchParams) {
  return limiter.schedule(async () => {
    const res = await fetch(SINGLE_IMAGE_SEARCH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json+protobuf' },
      body: JSON.stringify(buildSingleImageSearchRequest(p)),
    });
    return parseSingleImageSearchResponse(await res.json());
  });
}

const TIMES_SQUARE = { lat: 40.758003332448993, lng: -73.985568091413811 };
/** 2024-08 Times Square pano; older imagery since Google published 2026-04 there (2026-12-09). */
const OLD_PANO = 'ywskIOsAFskiKHt5fwIUWA';

describe.skipIf(!process.env.LIVE)('live SingleImageSearch', () => {
  it('resolves the newest Times Square pano to a moment inside its capture month', async () => {
    // Pick whatever is newest there today, so re-imaging doesn't break the test again.
    const newest = await search(TIMES_SQUARE);
    expect(newest.ok).toBe(true);
    const panoId = newest.panoId!;
    const r = await resolvePanoDate({ ...TIMES_SQUARE, panoId }, search);
    const d = new Date(r.timestamp * 1000);
    console.log('resolved', panoId, d.toISOString(), `±${r.accuracy}s`, `${r.steps} requests`);
    expect(r.accuracy).toBeLessThanOrEqual(1);
    expect(d.getUTCFullYear()).toBe(r.year);
    // Allow the ±2-day slack across month boundaries.
    expect(Math.abs(d.getUTCMonth() + 1 - r.month) <= 1).toBe(true);
    // Sanity: the pano itself still comes back for a tight window around the answer…
    const tight = await search({
      ...TIMES_SQUARE,
      photoAge: { startSeconds: r.timestamp - 5, endSeconds: r.timestamp + 5 },
    });
    expect(tight.ok).toBe(true);
    // …and not for a window a day away from it (the filter is really applied).
    const away = await search({
      ...TIMES_SQUARE,
      photoAge: { startSeconds: r.timestamp - 86_400 - 5, endSeconds: r.timestamp - 86_400 + 5 },
    });
    expect(away.ok).toBe(false);
  }, 60_000);

  it('refuses the older 2024-08 pano with a clear error instead of guessing', async () => {
    const err = await resolvePanoDate({ ...TIMES_SQUARE, panoId: OLD_PANO }, search).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PanoDateError);
    expect((err as PanoDateError).code).toBe('historical');
  }, 30_000);
});
