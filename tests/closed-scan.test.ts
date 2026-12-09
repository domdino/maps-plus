import { describe, expect, it } from 'vitest';
import { isSavedListUrl, parseRow, summarize } from '@/features/closed-scan/rows';
import { scanList } from '@/features/closed-scan/scan';
import { toCsvString } from '@/shared/csv';

describe('parseRow (real row shapes, 2026-12-09)', () => {
  it('reads name, rating, reviews and category', () => {
    expect(parseRow(['Baldassarre Automotive', '5.0(51)', 'Auto repair shop'])).toEqual({
      key: 'Baldassarre Automotive|5.0(51)|Auto repair shop',
      name: 'Baldassarre Automotive',
      rating: 5,
      reviews: 51,
      detail: 'Auto repair shop',
      status: null,
    });
  });
  it('detects permanently and temporarily closed', () => {
    expect(parseRow(['BACK DOOR', '4.7(123)', 'Permanently closed'])).toMatchObject({
      status: 'permanent',
      detail: undefined,
    });
    expect(parseRow(['Roberts Pool', '4.5(133)', 'Temporarily closed'])?.status).toBe('temporary');
  });
  it('handles thousands separators, price lines and address-only pins', () => {
    expect(parseRow(['VX Bristol', '4.6(9,526)', 'Permanently closed'])?.reviews).toBe(9526);
    expect(parseRow(['Johnny Doughnuts', '4.6(510)', '$10–20', 'Donuts'])?.detail).toBe('Donuts');
    expect(parseRow(['8224 Elk River Rd', 'Eureka, CA 95503'])).toMatchObject({
      name: '8224 Elk River Rd',
      rating: undefined,
      status: null,
    });
  });
  it('keeps names that merely mention "closed"', () => {
    expect(parseRow(['The Closed Door Bar', '4.2(80)', 'Bar'])?.status).toBeNull();
  });
  it('rejects empty rows', () => {
    expect(parseRow([])).toBeNull();
    expect(parseRow(['  ', ''])).toBeNull();
  });
});

describe('summarize', () => {
  it('splits rows by status', () => {
    const rows = [
      ['A', '4.0(1)', 'Permanently closed'],
      ['B', '4.0(1)', 'Temporarily closed'],
      ['C', '4.0(1)', 'Cafe'],
    ].map((l) => parseRow(l)!);
    const s = summarize(rows);
    expect([s.total, s.permanent.map((r) => r.name), s.temporary.map((r) => r.name)]).toEqual([
      3,
      ['A'],
      ['B'],
    ]);
  });
});

describe('isSavedListUrl', () => {
  it('matches Starred and custom list URLs only', () => {
    expect(
      isSavedListUrl('https://www.google.com/maps/@39.25,-107.85,5z/data=!4m2!11m1!3e4?hl=en'),
    ).toBe(true);
    expect(
      isSavedListUrl(
        'https://www.google.com/maps/@43.5,-83.3,4z/data=!4m6!1m2!10m1!1e1!11m2!2sAbc!3e7',
      ),
    ).toBe(true);
    expect(isSavedListUrl('https://www.google.com/maps/@43.06,-70.77,15z/data=!4m2!10m1!1e1')).toBe(
      false,
    );
    expect(isSavedListUrl('https://www.google.com/maps/@1,2,3z')).toBe(false);
    expect(isSavedListUrl('not a url')).toBe(false);
  });
});

describe('toCsvString', () => {
  it('BOM, CRLF, quoting and formula neutralising', () => {
    expect(toCsvString(['a', 'b'], [['=1+1', 'x, "y"']])).toBe('﻿a,b\r\n\'=1+1,"x, ""y"""\r\n');
  });
});

describe('scanList', () => {
  /** Fake list: `total` rows, 10 visible at a time, loads 50 more each time you near the end. */
  function fakeList(total: number) {
    const rowsAll = Array.from({ length: total }, (_, i) => [
      `Place ${i}`,
      '4.5(10)',
      i % 30 === 0 ? 'Permanently closed' : i % 17 === 0 ? 'Temporarily closed' : 'Cafe',
    ]);
    let loaded = Math.min(50, total);
    let clock = 0;
    const rowH = 40;
    const scroller = {
      _top: 0,
      clientHeight: 400,
      get scrollHeight() {
        return loaded * rowH;
      },
      get scrollTop() {
        return this._top;
      },
      set scrollTop(v: number) {
        this._top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight));
        if (this._top + this.clientHeight >= this.scrollHeight - rowH)
          loaded = Math.min(total, loaded + 50);
      },
    };
    return {
      scroller,
      readRows: () => {
        const first = Math.floor(scroller.scrollTop / rowH);
        return rowsAll.slice(0, loaded).slice(Math.max(0, first - 5), first + 15);
      },
      sleep: async (ms: number) => {
        clock += ms;
      },
      now: () => clock,
    };
  }

  it('reads every row once, to the end', async () => {
    const r = await scanList(fakeList(200));
    expect(r.stoppedBy).toBe('end');
    expect(r.rows).toHaveLength(200);
    const s = summarize(r.rows);
    expect(s.permanent).toHaveLength(7); // 0, 30, …, 180
    expect(s.temporary.length).toBeGreaterThan(0);
  });

  it('reports progress and honours abort', async () => {
    const ac = new AbortController();
    const seen: number[] = [];
    const r = await scanList(fakeList(200), {
      signal: ac.signal,
      onProgress: (n) => {
        seen.push(n);
        if (n >= 30) ac.abort();
      },
    });
    expect(r.stoppedBy).toBe('aborted');
    expect(seen[0]).toBeGreaterThan(0);
    expect(r.rows.length).toBeLessThan(200);
  });

  it('stops at the time cap', async () => {
    const r = await scanList(fakeList(100_000), { maxMs: 6000 });
    expect(r.stoppedBy).toBe('timeout');
  });
});
