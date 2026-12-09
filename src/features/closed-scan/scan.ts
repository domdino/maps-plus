/**
 * Scrolls an open saved list from top to bottom, reading every row's visible text.
 * Read-only: it only scrolls Google's own list (which makes Maps load more rows itself).
 *
 * Verified 2026-12-09 on a signed-in Starred list: 200 rows in ~34 s with these settings.
 * DOM access is injected so the loop is unit-testable.
 */
import { parseRow, type ListRow } from './rows';

export interface ScanHost {
  /** The list's scrolling element. */
  scroller: { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number };
  /** Text lines of every row currently in the DOM. */
  readRows(): string[][];
  sleep(ms: number): Promise<void>;
  now(): number;
}

export interface ScanOptions {
  stepDelayMs?: number;
  maxSteps?: number;
  maxMs?: number;
  /** Consecutive end-of-list checks with no growth before we call it done. */
  settleChecks?: number;
  signal?: AbortSignal;
  onProgress?: (rowsSoFar: number) => void;
}

export interface ScanResult {
  rows: ListRow[];
  /** Why the scan stopped. */
  stoppedBy: 'end' | 'max-steps' | 'timeout' | 'aborted';
}

export async function scanList(host: ScanHost, opts: ScanOptions = {}): Promise<ScanResult> {
  const stepDelay = opts.stepDelayMs ?? 600;
  const maxSteps = opts.maxSteps ?? 400;
  const maxMs = opts.maxMs ?? 120_000;
  const settle = opts.settleChecks ?? 4;
  const seen = new Map<string, ListRow>();
  const collect = () => {
    for (const lines of host.readRows()) {
      const r = parseRow(lines);
      if (r && !seen.has(r.key)) seen.set(r.key, r);
    }
    opts.onProgress?.(seen.size);
  };

  const s = host.scroller;
  const start = host.now();
  s.scrollTop = 0;
  let stable = 0;
  let lastHeight = -1;
  let steps = 0;
  let stoppedBy: ScanResult['stoppedBy'] = 'end';

  while (stable < settle) {
    if (opts.signal?.aborted) {
      stoppedBy = 'aborted';
      break;
    }
    if (steps >= maxSteps) {
      stoppedBy = 'max-steps';
      break;
    }
    if (host.now() - start >= maxMs) {
      stoppedBy = 'timeout';
      break;
    }
    collect();
    s.scrollTop += Math.max(50, s.clientHeight * 0.9);
    await host.sleep(stepDelay);
    steps++;
    const atEnd = s.scrollTop + s.clientHeight >= s.scrollHeight - 4;
    stable = atEnd && s.scrollHeight === lastHeight ? stable + 1 : 0;
    lastHeight = s.scrollHeight;
  }
  collect();
  return { rows: [...seen.values()], stoppedBy };
}
