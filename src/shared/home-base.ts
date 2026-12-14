/**
 * The user's home base: one point they pick, used to show "x mi from home" and to start and end
 * day routes. Stored only in chrome.storage.local.
 */
import { browser } from 'wxt/browser';

export interface HomeBase {
  lat: number;
  lng: number;
  /** Place name or coordinates. Untrusted: render with textContent only. */
  label: string;
  setAt: number;
}

const KEY = 'homeBase';

export function sanitizeHomeBase(raw: unknown): HomeBase | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = r.lat;
  const lng = r.lng;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return null;
  const label =
    typeof r.label === 'string' && r.label.trim()
      ? r.label.trim().slice(0, 120)
      : `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const setAt = typeof r.setAt === 'number' && Number.isFinite(r.setAt) ? r.setAt : 0;
  return { lat, lng, label, setAt };
}

export async function getHomeBase(): Promise<HomeBase | null> {
  const got = await browser.storage.local.get(KEY);
  return sanitizeHomeBase(got[KEY]);
}

export async function setHomeBase(h: Omit<HomeBase, 'setAt'>): Promise<HomeBase> {
  const next = sanitizeHomeBase({ ...h, setAt: Date.now() });
  if (!next) throw new Error('Invalid home base');
  await browser.storage.local.set({ [KEY]: next });
  return next;
}

export async function clearHomeBase(): Promise<void> {
  await browser.storage.local.remove(KEY);
}

export function onHomeBaseChanged(cb: (h: HomeBase | null) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && KEY in changes) cb(sanitizeHomeBase(changes[KEY]?.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}
