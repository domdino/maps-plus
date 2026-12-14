/**
 * Results of past Closed Places Finder scans, kept so other features (the lasso panel) can flag
 * closed places without scanning again. Stored only in chrome.storage.local, keyed by list name.
 *
 * Matching is deliberately strict: same normalised name AND the place is in the scanned list. A
 * row in Google's list has no ID we can read, so name + list is the best key without a request.
 */
import { browser } from 'wxt/browser';

export type ClosedKind = 'permanent' | 'temporary';

export interface ClosedEntry {
  name: string;
  status: ClosedKind;
}

export interface ListScan {
  list: string;
  at: number;
  /** Rows checked. */
  total: number;
  /** False when the scan stopped early (cancelled, time limit), so absence proves nothing. */
  complete: boolean;
  closed: ClosedEntry[];
}

export type ClosedScans = Record<string, ListScan>;

export interface ClosedMatch {
  status: ClosedKind;
  list: string;
  at: number;
}

const KEY = 'closedScans';
const MAX_LISTS = 50;
const MAX_ENTRIES = 500;

/** Case-, accent-, punctuation- and whitespace-insensitive name key. */
export function normName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function sanitizeScan(raw: unknown): ListScan | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.list !== 'string' || !r.list) return null;
  const closed = Array.isArray(r.closed)
    ? r.closed
        .map((e): ClosedEntry | null => {
          const x = e as Record<string, unknown> | null;
          if (!x || typeof x.name !== 'string' || !x.name) return null;
          if (x.status !== 'permanent' && x.status !== 'temporary') return null;
          return { name: x.name.slice(0, 500), status: x.status };
        })
        .filter((e): e is ClosedEntry => !!e)
        .slice(0, MAX_ENTRIES)
    : [];
  return {
    list: r.list.slice(0, 200),
    at: typeof r.at === 'number' ? r.at : 0,
    total: typeof r.total === 'number' ? r.total : 0,
    complete: r.complete === true,
    closed,
  };
}

export function sanitizeScans(raw: unknown): ClosedScans {
  const out: ClosedScans = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const v of Object.values(raw as Record<string, unknown>)) {
    const s = sanitizeScan(v);
    if (s) out[s.list] = s;
  }
  return out;
}

export async function getClosedScans(): Promise<ClosedScans> {
  const got = await browser.storage.local.get(KEY);
  return sanitizeScans(got[KEY]);
}

/** Remember a scan's result, replacing any earlier scan of the same list. */
export async function saveClosedScan(scan: ListScan): Promise<void> {
  const clean = sanitizeScan(scan);
  if (!clean) return;
  const all = await getClosedScans();
  all[clean.list] = clean;
  const keep = Object.values(all)
    .sort((a, b) => b.at - a.at)
    .slice(0, MAX_LISTS);
  await browser.storage.local.set({ [KEY]: Object.fromEntries(keep.map((s) => [s.list, s])) });
}

export async function clearClosedScans(): Promise<void> {
  await browser.storage.local.remove(KEY);
}

/** Build a matcher: is this saved place one a scan of one of its lists found closed? */
export function closedMatcher(
  scans: ClosedScans,
): (p: { name: string; lists: readonly string[] }) => ClosedMatch | null {
  const byList = new Map<string, { scan: ListScan; names: Map<string, ClosedKind> }>();
  for (const s of Object.values(scans)) {
    byList.set(normName(s.list), {
      scan: s,
      names: new Map(s.closed.map((e) => [normName(e.name), e.status])),
    });
  }
  return (p) => {
    const key = normName(p.name);
    if (!key) return null;
    for (const l of p.lists) {
      const hit = byList.get(normName(l));
      const status = hit?.names.get(key);
      if (hit && status) return { status, list: hit.scan.list, at: hit.scan.at };
    }
    return null;
  };
}
