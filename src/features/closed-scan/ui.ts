/**
 * Closed Places Finder UI: a pill next to an open saved list, a results panel, and a highlight
 * box drawn in OUR shadow host over Google's row (we never restyle or click Google's DOM).
 * Deleting is left to Google's own "Delete" button on each row.
 */
import { toCsvString } from '@/shared/csv';
import { BASE_CSS, downloadBlob, h, removeHost, shadowHost } from '@/shared/dom';
import {
  findSavedListScroller,
  rowLines,
  savedListRowButtons,
  sidePanelRect,
} from '@/shared/maps-dom';
import { GOOGLE_ROW_CAP, parseRow, summarize, type ListRow } from './rows';
import { scanList, type ScanResult } from './scan';
import { saveClosedScan } from '@/shared/closed-index';
import { notifyUi } from '@/shared/ui-events';

const PILL_ID = 'maps-plus-closed-pill';
const PANEL_ID = 'maps-plus-closed-panel';
const HIGHLIGHT_ID = 'maps-plus-closed-highlight';

const PILL_CSS =
  BASE_CSS +
  `
:host { position: fixed; z-index: 2147482000; }
.bar { display: inline-flex; gap: 6px; align-items: center; padding: 4px; border-radius: 999px;
  background: var(--mp-bg); box-shadow: 0 2px 8px rgba(0,0,0,.3); }
button { border: none; border-radius: 999px; padding: 7px 14px; background: transparent; color: var(--mp-fg); }
button.go { background: var(--mp-accent); color: var(--mp-accent-fg); font-weight: 600; }
button:hover:not(.go) { background: var(--mp-hover); }
.msg { padding: 0 8px; color: var(--mp-muted); font-size: 12px; }
`;

const PANEL_CSS =
  BASE_CSS +
  `
:host { position: fixed; top: 72px; right: 64px; bottom: 24px; width: min(380px, calc(100vw - 80px)); z-index: 2147482500; }
.panel { height: 100%; display: flex; flex-direction: column; background: var(--mp-bg); color: var(--mp-fg);
  border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,.3); overflow: hidden; }
header { padding: 12px 14px 10px; border-bottom: 1px solid var(--mp-line); display: grid; gap: 6px; }
.top { display: flex; align-items: center; gap: 8px; }
h2 { font-size: 15px; margin: 0; flex: 1; }
h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--mp-muted); margin: 14px 14px 4px; }
.sub, .note { color: var(--mp-muted); font-size: 12px; margin: 0; }
.note.warn { color: var(--mp-danger); }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
.chip, .x { font: inherit; color: var(--mp-fg); background: var(--mp-bg); border: 1px solid var(--mp-line); border-radius: 999px; padding: 3px 10px; }
.chip:hover, .x:hover { background: var(--mp-hover); }
.x { border: none; width: 28px; height: 28px; padding: 0; border-radius: 50%; font-size: 16px; line-height: 1; }
.body { overflow: auto; flex: 1; padding-bottom: 12px; }
ul { list-style: none; margin: 0; padding: 0; }
li { display: grid; grid-template-columns: 1fr auto; gap: 8px; align-items: center; padding: 8px 14px; border-bottom: 1px solid var(--mp-line); }
.name { font-weight: 600; overflow-wrap: anywhere; }
.meta { color: var(--mp-muted); font-size: 12px; }
.empty { padding: 12px 14px; color: var(--mp-muted); }
.status { font-size: 12px; color: var(--mp-muted); min-height: 16px; }
`;

let abort: AbortController | null = null;
let scanning = false;
let progressRows = 0;
let highlightTimer: ReturnType<typeof setTimeout> | undefined;
let highlightRaf = 0;

function listName(): string {
  return document.title.replace(/\s+-\s+Google Maps\s*$/, '').trim() || 'Saved list';
}

// ── Pill ───────────────────────────────────────────────────────────────────────────────────

export function syncPill(): void {
  const root = shadowHost(PILL_ID, PILL_CSS);
  const host = root.host as HTMLElement;
  const panel = sidePanelRect();
  host.style.left = `${Math.round(panel ? panel.left + panel.width + 12 : 420)}px`;
  host.style.top = `${Math.round(panel ? Math.max(72, panel.top + 8) : 80)}px`;

  let bar = root.querySelector<HTMLElement>('.bar');
  if (!bar) {
    bar = h('div', { class: 'mp bar' });
    root.append(bar);
  }
  const state = scanning ? 'scanning' : 'idle';
  if (bar.dataset.state === state && state === 'idle') return;
  bar.dataset.state = state;
  if (state === 'idle') {
    const go = h(
      'button',
      {
        class: 'go',
        type: 'button',
        title: 'Scroll through this list and list every closed place',
      },
      'Find closed places',
    );
    go.addEventListener('click', () => void runScan());
    bar.replaceChildren(go);
  } else {
    const cancel = h('button', { type: 'button' }, 'Cancel');
    cancel.addEventListener('click', () => abort?.abort());
    bar.replaceChildren(
      h('span', { class: 'msg', role: 'status' }, `Scanning… ${progressRows} rows`),
      cancel,
    );
  }
}

function setProgress(n: number): void {
  progressRows = n;
  const msg = document.getElementById(PILL_ID)?.shadowRoot?.querySelector('.msg');
  if (msg) msg.textContent = `Scanning… ${n} rows`;
}

export function removePill(): void {
  removeHost(PILL_ID);
}

// ── Scan ───────────────────────────────────────────────────────────────────────────────────

export async function runScan(): Promise<void> {
  if (scanning) return;
  const scroller = findSavedListScroller();
  if (!scroller) {
    openPanel(
      null,
      'Couldn’t find the list. Open a saved list (e.g. Starred places) in the side panel and try again.',
    );
    return;
  }
  scanning = true;
  progressRows = 0;
  abort = new AbortController();
  closePanel();
  syncPill();
  notifyUi();
  let result: ScanResult;
  try {
    result = await scanList(
      {
        scroller,
        readRows: () => savedListRowButtons(scroller).map(rowLines),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        now: () => Date.now(),
      },
      { signal: abort.signal, onProgress: setProgress },
    );
  } finally {
    scanning = false;
    abort = null;
    syncPill();
    notifyUi();
  }
  scroller.scrollTop = 0;
  rememberScan(result);
  openPanel(result);
}

/** Keep the result so the lasso panel can badge closed places later (local storage only). */
function rememberScan(result: ScanResult): void {
  if (!result.rows.length) return;
  const s = summarize(result.rows);
  void saveClosedScan({
    list: listName(),
    at: Date.now(),
    total: s.total,
    complete: result.stoppedBy === 'end',
    closed: [...s.permanent, ...s.temporary].map((r) => ({ name: r.name, status: r.status! })),
  }).catch(() => undefined);
}

export function cancelScan(): void {
  abort?.abort();
}

// ── Results panel ──────────────────────────────────────────────────────────────────────────

export function closePanel(): void {
  removeHost(PANEL_ID);
  clearHighlight();
}

function openPanel(result: ScanResult | null, error?: string): void {
  closePanel();
  const root = shadowHost(PANEL_ID, PANEL_CSS);
  const close = h(
    'button',
    { class: 'x', type: 'button', 'aria-label': 'Close', title: 'Close' },
    '×',
  );
  close.addEventListener('click', closePanel);
  const name = listName();
  const header = h('header', {}, h('div', { class: 'top' }, h('h2', {}, 'Closed places'), close));
  const body = h('div', { class: 'body' });
  root.append(
    h(
      'section',
      { class: 'mp panel', role: 'dialog', 'aria-label': 'Maps Plus: closed places' },
      header,
      body,
    ),
  );

  if (!result) {
    body.append(h('p', { class: 'empty' }, error ?? 'Scan failed.'));
    return;
  }
  const s = summarize(result.rows);
  header.append(
    h(
      'p',
      { class: 'sub' },
      `${name} · ${s.total} places checked · ${s.permanent.length} permanently closed · ${s.temporary.length} temporarily closed`,
    ),
  );
  if (result.stoppedBy !== 'end') {
    const why =
      result.stoppedBy === 'aborted' ? 'You cancelled the scan' : 'The scan hit its time limit';
    header.append(
      h('p', { class: 'note warn' }, `${why}, so this covers only the rows read so far.`),
    );
  }
  if (s.total >= GOOGLE_ROW_CAP) {
    header.append(
      h(
        'p',
        { class: 'note' },
        `Google only shows the first ${GOOGLE_ROW_CAP} places of a list here. Delete some, then scan again to reach the rest.`,
      ),
    );
  }
  header.append(
    h(
      'p',
      { class: 'note' },
      'Click Show to jump to a place in Google’s list. To remove it, hover that row and click the small × at its top-left corner (Google’s own Delete).',
    ),
  );

  const status = h('div', { class: 'status', role: 'status' });
  const csv = h('button', { class: 'chip', type: 'button' }, 'Export CSV');
  csv.addEventListener('click', () => {
    const rows = [...s.permanent, ...s.temporary].map((r) => [
      r.name,
      r.status === 'permanent' ? 'Permanently closed' : 'Temporarily closed',
      r.rating?.toString() ?? '',
      r.reviews?.toString() ?? '',
      r.detail ?? '',
      name,
    ]);
    downloadBlob(
      new Blob([toCsvString(['name', 'status', 'rating', 'reviews', 'detail', 'list'], rows)], {
        type: 'text/csv;charset=utf-8',
      }),
      fileName(name),
    );
    status.textContent = `Exported ${rows.length} places.`;
  });
  const rescan = h('button', { class: 'chip', type: 'button' }, 'Scan again');
  rescan.addEventListener('click', () => void runScan());
  header.append(h('div', { class: 'actions' }, csv, rescan), status);

  body.append(h('h3', {}, `Permanently closed (${s.permanent.length})`));
  body.append(
    s.permanent.length ? list(s.permanent, status) : h('p', { class: 'empty' }, 'None found. 🎉'),
  );

  const tempList = list(s.temporary, status);
  tempList.hidden = true;
  const toggle = h(
    'button',
    { class: 'chip', type: 'button', 'aria-expanded': 'false' },
    `Show temporarily closed (${s.temporary.length})`,
  );
  toggle.addEventListener('click', () => {
    tempList.hidden = !tempList.hidden;
    toggle.setAttribute('aria-expanded', String(!tempList.hidden));
    toggle.textContent = `${tempList.hidden ? 'Show' : 'Hide'} temporarily closed (${s.temporary.length})`;
  });
  if (s.temporary.length) body.append(h('h3', {}, h('span', {}, ''), toggle), tempList);
}

function list(rows: ListRow[], status: HTMLElement): HTMLUListElement {
  return h(
    'ul',
    {},
    ...rows.map((r) => {
      const show = h(
        'button',
        { class: 'chip', type: 'button', title: 'Scroll Google’s list to this place' },
        'Show',
      );
      show.addEventListener('click', () => {
        status.textContent = showRow(r.key)
          ? ''
          : `“${r.name}” isn’t in the list any more (deleted?).`;
      });
      const meta = [
        r.rating !== undefined
          ? `★ ${r.rating}${r.reviews !== undefined ? ` (${r.reviews.toLocaleString()})` : ''}`
          : '',
        r.detail ?? '',
      ]
        .filter(Boolean)
        .join(' · ');
      return h(
        'li',
        {},
        h(
          'div',
          {},
          h('div', { class: 'name' }, r.name),
          meta ? h('div', { class: 'meta' }, meta) : null,
        ),
        show,
      );
    }),
  );
}

function fileName(list: string): string {
  const d = new Date();
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const slug =
    list
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'list';
  return `maps-plus-closed-${slug}-${date}.csv`;
}

// ── Show / highlight ───────────────────────────────────────────────────────────────────────

/** The row's container: the nearest ancestor that also holds Google's "Delete" button. */
function rowContainer(row: HTMLElement): HTMLElement {
  let el: HTMLElement | null = row;
  for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
    if (el.querySelector('button[aria-label="Delete"]')) return el;
  }
  return row;
}

function showRow(key: string): boolean {
  const scroller = findSavedListScroller();
  if (!scroller) return false;
  const row = savedListRowButtons(scroller).find((b) => parseRow(rowLines(b))?.key === key);
  if (!row) return false;
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  highlight(rowContainer(row));
  return true;
}

function highlight(target: HTMLElement): void {
  clearHighlight();
  const root = shadowHost(
    HIGHLIGHT_ID,
    BASE_CSS +
      ':host{position:fixed;inset:0;z-index:2147481500;pointer-events:none}' +
      '.box{position:fixed;border:3px solid var(--mp-accent);border-radius:10px;box-shadow:0 0 0 4px rgba(11,122,90,.25);transition:opacity .4s}',
  );
  const box = h('div', { class: 'mp box' });
  root.append(box);
  const follow = () => {
    const r = target.getBoundingClientRect();
    Object.assign(box.style, {
      left: `${r.left - 4}px`,
      top: `${r.top - 4}px`,
      width: `${r.width + 8}px`,
      height: `${r.height + 8}px`,
    });
    highlightRaf = requestAnimationFrame(follow);
  };
  follow();
  highlightTimer = setTimeout(() => {
    box.style.opacity = '0';
    setTimeout(clearHighlight, 450);
  }, 4000);
}

function clearHighlight(): void {
  clearTimeout(highlightTimer);
  cancelAnimationFrame(highlightRaf);
  removeHost(HIGHLIGHT_ID);
}

export function isScanning(): boolean {
  return scanning;
}
