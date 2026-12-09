/** Distances for people: feet/miles in the US, metres/kilometres elsewhere. */
const IMPERIAL = /^en-(US|LR|MM)$/i.test(globalThis.navigator?.language ?? 'en-US');

export function fmtDistance(meters: number, imperial = IMPERIAL): string {
  if (!Number.isFinite(meters)) return '—';
  if (imperial) {
    if (meters < 160) return `${Math.max(10, Math.round((meters * 3.28084) / 10) * 10)} ft`;
    const mi = meters / 1609.344;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  }
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  const km = meters / 1000;
  return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
}
