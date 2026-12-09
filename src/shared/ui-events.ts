/**
 * Features call notifyUi() after their state changes (selection started, scan finished…) so the
 * control box can refresh its buttons right away instead of waiting for the next DOM mutation.
 */
const EVENT = 'maps-plus:ui-change';

export function notifyUi(): void {
  window.dispatchEvent(new Event(EVENT));
}

export function onUiChange(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  return () => window.removeEventListener(EVENT, cb);
}
