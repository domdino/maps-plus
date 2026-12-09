/**
 * Pure parsing for the Closed Places Finder. No DOM: rows arrive as their visible text lines.
 *
 * Verified 2026-12-09 on a signed-in Starred list (en-US). Row text lines look like:
 *   ["Baldassarre Automotive", "5.0(51)", "Auto repair shop"]
 *   ["BACK DOOR", "4.7(123)", "Permanently closed"]
 *   ["Roberts Pool", "4.5(133)", "Temporarily closed"]
 *   ["8224 Elk River Rd", "Eureka, CA 95503"]            (an address-only saved pin)
 *   ["Johnny Doughnuts", "4.6(510)", "$10–20", "Donuts"] (price line, sometimes)
 */
import { closedStatus } from '@/shared/i18n';

export type ClosedStatus = 'permanent' | 'temporary';

export interface ListRow {
  /** Stable key for de-duplicating while scrolling: all lines joined. */
  key: string;
  name: string;
  rating?: number;
  reviews?: number;
  /** Category, or the address's second line for address-only pins. */
  detail?: string;
  status: ClosedStatus | null;
}

const RATING_RE = /^(\d(?:[.,]\d)?)\s*\(([\d.,\s\u00a0\u202f]+)\)$/;

export function parseRow(lines: readonly string[]): ListRow | null {
  const clean = lines.map((l) => l.trim()).filter(Boolean);
  const name = clean[0];
  if (!name) return null;
  let rating: number | undefined;
  let reviews: number | undefined;
  let status: ClosedStatus | null = null;
  const rest: string[] = [];
  for (const l of clean.slice(1)) {
    const m = RATING_RE.exec(l);
    if (m && rating === undefined) {
      rating = Number(m[1]!.replace(',', '.'));
      reviews = Number(m[2]!.replace(/[^\d]/g, ''));
      continue;
    }
    const s = closedStatus(l);
    if (s) {
      status = s;
      continue;
    }
    rest.push(l);
  }
  return {
    key: clean.join('|'),
    name: name.slice(0, 300),
    rating,
    reviews,
    detail: rest.at(-1)?.slice(0, 200),
    status,
  };
}

export interface ScanSummary {
  total: number;
  permanent: ListRow[];
  temporary: ListRow[];
}

export function summarize(rows: Iterable<ListRow>): ScanSummary {
  const all = [...rows];
  return {
    total: all.length,
    permanent: all.filter((r) => r.status === 'permanent'),
    temporary: all.filter((r) => r.status === 'temporary'),
  };
}

/**
 * Is a saved list open in the side panel? Verified URL shapes (2026-12-09):
 *   Starred places:  /maps/@…/data=!4m2!11m1!3e4
 *   Other lists:     /maps/@…/data=!4m6!1m2!10m1!1e1!11m2!2s<listId>!3e1
 */
export function isSavedListUrl(url: string): boolean {
  try {
    return /\/data=[^?#]*!11m\d/.test(decodeURIComponent(new URL(url).pathname));
  } catch {
    return false;
  }
}

/** Google's list view stops at this many rows (seen on a "More than 200 places" Starred list). */
export const GOOGLE_ROW_CAP = 200;
