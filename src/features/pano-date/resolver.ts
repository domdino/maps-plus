/**
 * Pano Date Resolver — finds when a Street View panorama was captured, to within ~2 seconds.
 *
 * Technique by emily / itisem (https://pano-date.emily.bz,
 * https://github.com/itisem/pano-date-resolver), reimplemented from scratch here because the
 * original repo has no license:
 *
 *   1. Ask SingleImageSearch for the pano → it reports the capture year + month.
 *   2. Binary-search the timestamp range around that month: ask again (by location, without the
 *      pano ID) with a `photoAge` filter covering the lower half. If imagery comes back, the
 *      capture time is in that half; otherwise it's in the upper half.
 *   3. Stop when the window is ≤ 2 s (~21 requests).
 *
 * Limits: the date-filtered location search only ever matches the *newest* (live) imagery at a
 * spot, so older captures ("time machine" panos) can't be resolved. Verified 2026-12-09, when
 * Times Square got 2026-04 imagery and the 2024-08 pano stopped matching any window. So we:
 *   - refuse up front when Google lists a newer capture at this spot (`historical`);
 *   - send one negative-control search (a window before Street View existed) and refuse if it
 *     still finds imagery (`filter-ignored`);
 *   - refuse if the bisection never hit or never missed, since a real answer can't sit on the
 *     edge of a window padded by 2 days.
 * Better a clear error than a confident wrong time.
 *
 * No DOM and no network here: the caller injects `search`, so this is fully unit-testable.
 */
import type { SearchParams, SingleImageSearchResult } from './protobuf';

export type SearchFn = (p: SearchParams) => Promise<SingleImageSearchResult>;

export interface ResolveOptions {
  /** Stop when max - min ≤ accuracy seconds. Minimum 2. */
  accuracy?: number;
  /** Seconds of slack added on each side of the reported month (time zones, month edges). */
  slackSeconds?: number;
  onProgress?: (step: number, total: number) => void;
  signal?: AbortSignal;
}

export interface ResolveResult {
  /** Midpoint of the final window, Unix seconds. */
  timestamp: number;
  /** Half the final window, in seconds. */
  accuracy: number;
  year: number;
  month: number;
  steps: number;
}

export class PanoDateError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'unsupported'
      | 'not-found'
      | 'no-date'
      | 'historical'
      | 'filter-ignored'
      | 'no-match'
      | 'aborted',
  ) {
    super(message);
    this.name = 'PanoDateError';
  }
}

const DAY = 86_400;

/**
 * Negative control: a window long before Street View launched (2007). Any imagery here means
 * Google is not applying the date filter. 2000-01-01 → 2005-01-01 UTC.
 */
export const CONTROL_WINDOW = { startSeconds: 946_684_800, endSeconds: 1_104_537_600 } as const;

const ym = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}`;

/** The newest of `dates` that is later than year/month, if any. */
export function newerCapture(
  year: number,
  month: number,
  dates: ReadonlyArray<{ year: number; month: number }> = [],
): { year: number; month: number } | undefined {
  let best: { year: number; month: number } | undefined;
  for (const d of dates) {
    const later = d.year > year || (d.year === year && d.month > month);
    if (!later) continue;
    if (!best || d.year > best.year || (d.year === best.year && d.month > best.month)) best = d;
  }
  return best;
}

/** The search window for a capture month, in Unix seconds, with slack for time zones. */
export function monthWindow(year: number, month: number, slack = 2 * DAY): [number, number] {
  const start = Date.UTC(year, month - 1, 1) / 1000 - slack;
  const end = Date.UTC(year, month, 1) / 1000 + slack;
  return [start, end];
}

/** How many halvings until (max - min) ≤ accuracy. */
export function stepsNeeded(min: number, max: number, accuracy: number): number {
  let steps = 0;
  let span = max - min;
  while (span > accuracy) {
    span = Math.ceil(span / 2);
    steps++;
  }
  return steps;
}

export async function resolvePanoDate(
  loc: { lat: number; lng: number; panoId?: string },
  search: SearchFn,
  opts: ResolveOptions = {},
): Promise<ResolveResult> {
  const accuracy = Math.max(2, opts.accuracy ?? 2);
  const check = () => {
    if (opts.signal?.aborted) throw new PanoDateError('Cancelled', 'aborted');
  };

  check();
  const first = await search({ lat: loc.lat, lng: loc.lng, panoId: loc.panoId });
  if (!first.ok) {
    throw new PanoDateError('No official Street View imagery found here.', 'not-found');
  }
  if (!first.year || !first.month) {
    throw new PanoDateError('Google did not report a capture month for this pano.', 'no-date');
  }
  // Search around the pano's own coordinates when Google gives them back: they're more precise
  // than the URL's and keep the location query pinned to the same capture.
  const lat = first.lat ?? loc.lat;
  const lng = first.lng ?? loc.lng;

  // The date filter only matches the newest imagery at a spot: don't spend 22 requests on a
  // pano that can't match.
  let newer = newerCapture(first.year, first.month, first.otherDates);
  let lookups = 1;
  if (!newer && loc.panoId) {
    // That list can leave newer captures out (seen 2026-12-13), so also ask what Google shows at
    // this exact spot now: the pano itself when it's live, the newer one when it isn't.
    check();
    const live = await search({ lat, lng });
    lookups++;
    if (live.ok && live.panoId !== loc.panoId && live.year && live.month) {
      newer = newerCapture(first.year, first.month, [{ year: live.year, month: live.month }]);
    }
  }
  if (newer) {
    throw new PanoDateError(
      `This is older imagery (${ym(first.year, first.month)}). Google has newer imagery here ` +
        `(${ym(newer.year, newer.month)}), and exact times only work for the newest capture.`,
      'historical',
    );
  }

  const [start, end] = monthWindow(first.year, first.month, opts.slackSeconds);
  let min = start;
  let max = end;
  const total = stepsNeeded(min, max, accuracy) + 1; // +1: the negative control
  let step = 0;
  opts.onProgress?.(0, total);

  check();
  const control = await search({ lat, lng, photoAge: CONTROL_WINDOW });
  step++;
  opts.onProgress?.(step, total);
  if (control.ok) {
    throw new PanoDateError(
      'Google ignored the date filter, so the exact time cannot be found. ' +
        'Its internal service may have changed.',
      'filter-ignored',
    );
  }

  while (max - min > accuracy) {
    check();
    const mid = Math.floor((min + max) / 2);
    const r = await search({ lat, lng, photoAge: { startSeconds: min, endSeconds: mid } });
    // Imagery in [min, mid] → capture is in the lower half; otherwise the upper half.
    if (r.ok) max = mid;
    else min = mid;
    step++;
    opts.onProgress?.(Math.min(step, total), total);
  }

  // The window has 2 days of slack on each side, so a real capture can't sit on its edge.
  // Every window matched → the filter was ignored; none matched → this imagery isn't searchable.
  if (min === start) {
    throw new PanoDateError(
      'Google ignored the date filter, so the exact time cannot be found. ' +
        'Its internal service may have changed.',
      'filter-ignored',
    );
  }
  if (max === end) {
    throw new PanoDateError(
      `No search in ${ym(first.year, first.month)} found this imagery, so the exact time ` +
        'cannot be found. It may be older imagery that Google no longer searches by date.',
      'no-match',
    );
  }

  return {
    timestamp: (min + max) / 2,
    accuracy: (max - min) / 2,
    year: first.year,
    month: first.month,
    steps: step + lookups,
  };
}
