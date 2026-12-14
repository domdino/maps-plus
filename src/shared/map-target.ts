/**
 * "Where is the user pointing?" for actions that work on one spot (score this address, set home
 * base): the dropped pin or selected place if the URL has one (`!3dLAT!4dLNG`), else the map
 * centre.
 */
import { latLngFromPlaceUrl, parseMapView } from './maps-url';

export interface MapTarget {
  lat: number;
  lng: number;
  /** Place name from the URL, or the coordinates. Untrusted: render with textContent only. */
  title: string;
  /** True for a pin/place, false for the map centre. */
  isPin: boolean;
}

export function mapTarget(href: string): MapTarget | null {
  const pin = /!3d-?\d/.test(href) ? latLngFromPlaceUrl(href) : null;
  if (pin) {
    const name = placeName(href);
    return {
      ...pin,
      title: name.trim().slice(0, 120) || `${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}`,
      isPin: true,
    };
  }
  const v = parseMapView(href);
  return v
    ? { lat: v.lat, lng: v.lng, title: `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)}`, isPin: false }
    : null;
}

function placeName(href: string): string {
  try {
    const m = /\/maps\/place\/([^/@]+)/.exec(new URL(href).pathname);
    return m?.[1] ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
  } catch {
    return '';
  }
}
