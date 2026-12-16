/**
 * The Maps Plus control box: one branded control beside Google's zoom / Street View buttons.
 * Collapsed, it is a button the size of the Street View pegman. Expanded, it lists every feature
 * with an on/off switch, a live status line and its actions.
 *
 * It is not itself a feature: the content script mounts it once. It reads the feature list from
 * the registry, so features never import each other (or this file).
 */
import { browser } from 'wxt/browser';
import { FEATURES, isEnabled, type Feature } from '@/features/registry';
import { brandMark } from '@/shared/brand';
import { BASE_CSS, h, removeHost, shadowHost } from '@/shared/dom';
import { logger } from '@/shared/log';
import { findStreetViewPegman, mapControlsRect } from '@/shared/maps-dom';
import { send } from '@/shared/messaging';
import { onDomChange, onUrlChange } from '@/shared/spa-watch';
import { getUiState, setSettings, setUiState, type Settings } from '@/shared/storage';
import { CONTROL_BOX_ID, hideToast } from '@/shared/toast';
import { onUiChange } from '@/shared/ui-events';
import { layoutBox } from './layout';

const log = logger('control-box');

const CSS =
  BASE_CSS +
  `
:host { position: fixed; z-index: 2147482000; }
.box { display: flex; flex-direction: column; align-items: flex-end; gap: 8px; }

/* Collapsed: matches Google's own 8px-radius white controls and their shadow. */
.fab {
  display: grid; place-items: center; padding: 0; border: none; border-radius: 8px;
  background: var(--mp-bg);
  box-shadow: 0 1px 2px rgba(60,64,67,.3), 0 1px 3px 1px rgba(60,64,67,.15);
}
.fab:hover { background: var(--mp-hover); }
.fab svg { width: 70%; height: 70%; display: block; }
.fab[aria-expanded="true"] { box-shadow: 0 0 0 2px var(--mp-accent), 0 1px 3px 1px rgba(60,64,67,.15); }

.panel {
  width: 304px; display: flex; flex-direction: column; overflow: hidden;
  background: var(--mp-bg); border-radius: 16px;
  box-shadow: 0 6px 24px rgba(0,0,0,.22), 0 1px 3px rgba(0,0,0,.12);
  transform-origin: bottom right; animation: pop .14s ease-out;
}
.panel[hidden] { display: none; }
@keyframes pop { from { opacity: 0; transform: scale(.94) translateY(6px); } }
@media (prefers-reduced-motion: reduce) { .panel { animation: none; } }

.head {
  display: flex; align-items: center; gap: 10px; padding: 12px 10px 12px 14px; color: #fff;
  background: linear-gradient(135deg, #13a97c 0%, #0a5f47 100%);
}
.head svg { width: 26px; height: 26px; flex: none; }
.head .title { font-size: 15px; font-weight: 700; letter-spacing: .2px; }
.head .sub { font-size: 11.5px; opacity: .85; }
.head .grow { flex: 1; min-width: 0; }
.head .x {
  width: 28px; height: 28px; border: none; border-radius: 50%; background: transparent; color: #fff;
  font-size: 18px; line-height: 1; display: grid; place-items: center;
}
.head .x:hover { background: rgba(255,255,255,.16); }

.list { overflow-y: auto; padding: 4px 0; }
.feat { padding: 10px 14px; border-top: 1px solid var(--mp-line); }
.feat:first-child { border-top: none; }
.row { display: flex; align-items: center; gap: 10px; }
.name { flex: 1; font-weight: 600; }
.status { color: var(--mp-muted); font-size: 12px; margin-top: 2px; }
.status:empty { display: none; }
.feat.off .name { color: var(--mp-muted); }
.acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.feat.off .acts { display: none; }
.act {
  border: 1px solid var(--mp-line); border-radius: 999px; padding: 5px 12px; background: var(--mp-bg);
  color: var(--mp-accent); font-weight: 600; font-size: 12.5px;
}
.act:hover:not(:disabled) { background: var(--mp-hover); }
.act:disabled { color: var(--mp-muted); cursor: default; }
.act[hidden] { display: none; }
.act.on { background: var(--mp-accent); border-color: var(--mp-accent); color: var(--mp-accent-fg); }

/* On/off switch */
.sw {
  position: relative; width: 36px; height: 20px; flex: none; border: none; border-radius: 999px; padding: 0;
  background: var(--mp-line); transition: background .15s;
}
.sw::after {
  content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
  background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.3); transition: transform .15s;
}
.sw[aria-checked="true"] { background: var(--mp-accent); }
.sw[aria-checked="true"]::after { transform: translateX(16px); }

.foot {
  display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-top: 1px solid var(--mp-line);
  color: var(--mp-muted); font-size: 11.5px;
}
.foot .grow { flex: 1; }
.link { border: none; background: none; padding: 4px 6px; border-radius: 6px; color: var(--mp-accent); font-weight: 600; }
.link:hover { background: var(--mp-hover); }
`;

interface FeatureView {
  f: Feature;
  section: HTMLElement;
  sw: HTMLButtonElement;
  status: HTMLElement;
  buttons: HTMLButtonElement[];
}

let settings: Settings | null = null;
let open = false;
let views: FeatureView[] = [];
let cleanups: Array<() => void> = [];

function build(root: ShadowRoot): void {
  const fab = h('button', {
    class: 'fab',
    type: 'button',
    title: 'Maps Plus',
    'aria-label': 'Maps Plus',
    'aria-expanded': 'false',
    'aria-controls': 'mp-panel',
    onclick: (e: Event) => {
      e.stopPropagation();
      setOpen(!open);
    },
  });
  fab.append(brandMark('color'));

  views = FEATURES.map((f) => {
    const sw = h('button', {
      class: 'sw',
      type: 'button',
      role: 'switch',
      'aria-label': `${f.name} on or off`,
      onclick: () => void toggle(f),
    });
    const status = h('div', { class: 'status' });
    const buttons = (f.actions ?? []).map((a) =>
      h('button', {
        class: 'act',
        type: 'button',
        onclick: () => {
          if (a.unavailable()) return;
          if (!a.keepsOpen) setOpen(false); // get out of the way of whatever the action opens
          try {
            a.run();
          } catch (e) {
            log.warn(`action ${f.id}/${a.id} failed`, e);
          }
        },
      }),
    );
    const section = h(
      'section',
      { class: 'feat', title: f.description, 'data-feature': f.id },
      h('div', { class: 'row' }, h('div', { class: 'name' }, f.name), sw),
      status,
      buttons.length ? h('div', { class: 'acts' }, ...buttons) : null,
    );
    return { f, section, sw, status, buttons };
  });

  const close = h('button', {
    class: 'x',
    type: 'button',
    'aria-label': 'Close Maps Plus',
    title: 'Close',
    onclick: () => setOpen(false),
  });
  close.textContent = '×';
  const head = h(
    'div',
    { class: 'head' },
    brandMark('inverse'),
    h(
      'div',
      { class: 'grow' },
      h('div', { class: 'title' }, 'Maps Plus'),
      h('div', { class: 'sub' }, 'Your extras for Google Maps'),
    ),
    close,
  );
  const foot = h(
    'div',
    { class: 'foot' },
    h('span', { class: 'grow' }, `v${browser.runtime.getManifest().version}`),
    h(
      'button',
      {
        class: 'link',
        type: 'button',
        onclick: () => void send({ type: 'options/open' }).catch((e) => log.warn(e)),
      },
      'All settings',
    ),
  );
  const panel = h(
    'div',
    { class: 'panel', id: 'mp-panel', role: 'dialog', 'aria-label': 'Maps Plus', hidden: true },
    head,
    h('div', { class: 'list' }, ...views.map((v) => v.section)),
    foot,
  );
  root.append(h('div', { class: 'mp box' }, panel, fab));
}

async function toggle(f: Feature): Promise<void> {
  if (!settings) return;
  const on = isEnabled(f, settings);
  // The content script sees the settings change, mounts/unmounts the feature and calls update().
  await setSettings({ features: { ...settings.features, [f.id]: !on } });
}

function setOpen(next: boolean): void {
  open = next;
  void setUiState({ controlBoxOpen: next });
  if (next) hideToast();
  update();
}

/** Refresh position, switches, status lines and action buttons. Cheap and idempotent. */
export function update(): void {
  if (!settings) return;
  const root = shadowHost(CONTROL_BOX_ID, CSS);
  if (!root.querySelector('.box')) build(root);
  const host = root.host as HTMLElement;

  const pegman = findStreetViewPegman()?.getBoundingClientRect() ?? null;
  const lay = layoutBox(mapControlsRect(), pegman, {
    width: window.innerWidth,
    height: window.innerHeight,
  });
  host.style.right = `${lay.right}px`;
  host.style.bottom = `${lay.bottom}px`;
  const fab = root.querySelector<HTMLButtonElement>('.fab')!;
  fab.style.width = fab.style.height = `${lay.size}px`;
  fab.setAttribute('aria-expanded', String(open));
  const panel = root.querySelector<HTMLElement>('.panel')!;
  panel.hidden = !open;
  if (!open) return;
  root.querySelector<HTMLElement>('.list')!.style.maxHeight = `${lay.panelMaxHeight - 110}px`;

  for (const v of views) {
    const on = isEnabled(v.f, settings);
    v.sw.setAttribute('aria-checked', String(on));
    v.section.classList.toggle('off', !on);
    v.status.textContent = on ? (safe(() => v.f.status?.()) ?? '') : 'Off';
    // A disabled button's reason is its tooltip; the status line already explains it in words.
    (v.f.actions ?? []).forEach((a, i) => {
      const btn = v.buttons[i]!;
      const why = on ? safe(() => a.unavailable()) : null;
      const text = safe(() => a.label()) ?? a.id;
      const pressed = text.startsWith('✓ ');
      btn.textContent = pressed ? text.slice(2) : text;
      btn.classList.toggle('on', pressed);
      if (pressed || btn.hasAttribute('aria-pressed'))
        btn.setAttribute('aria-pressed', String(pressed));
      btn.disabled = !!why;
      btn.title = why ?? '';
      btn.hidden = !!safe(() => a.hidden?.());
    });
  }
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    log.debug(e);
    return null;
  }
}

function onKey(e: KeyboardEvent): void {
  if (open && e.key === 'Escape') setOpen(false);
}

export async function mountControlBox(s: Settings): Promise<void> {
  settings = s;
  if (cleanups.length) {
    update();
    return;
  }
  open = (await getUiState()).controlBoxOpen;
  document.addEventListener('keydown', onKey);
  window.addEventListener('resize', update);
  cleanups = [
    () => document.removeEventListener('keydown', onKey),
    () => window.removeEventListener('resize', update),
    onUrlChange(update),
    onDomChange(update),
    onUiChange(update),
  ];
  update();
}

export function unmountControlBox(): void {
  for (const c of cleanups) c();
  cleanups = [];
  views = [];
  settings = null;
  removeHost(CONTROL_BOX_ID);
  hideToast();
}
