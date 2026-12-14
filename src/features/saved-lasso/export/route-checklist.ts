/**
 * Day-route checklist exports. Every value is escaped; the HTML file makes no network requests
 * when opened (links only).
 */
import { toCsvString } from '@/shared/csv';
import { escapeHtml, mapsUrl } from './common';
import type { ExportPlace } from './common';
import type { RouteLink, TravelMode } from '../route';

/** A stop in the checklist: a saved place, or the home base. */
export type ChecklistStop =
  { kind: 'place'; place: ExportPlace } | { kind: 'home'; label: string; lat: number; lng: number };

function stopName(s: ChecklistStop): string {
  return s.kind === 'place' ? s.place.name : `Home (${s.label})`;
}

function stopUrl(s: ChecklistStop): string {
  return s.kind === 'place'
    ? mapsUrl(s.place)
    : `https://www.google.com/maps/search/?api=1&query=${s.lat.toFixed(6)}%2C${s.lng.toFixed(6)}`;
}

const MODE_LABEL: Record<TravelMode, string> = {
  driving: 'Driving',
  walking: 'Walking',
  bicycling: 'Cycling',
};

export function toRouteCsv(stops: readonly ChecklistStop[]): string {
  return toCsvString(
    ['stop', 'name', 'address', 'lat', 'lng', 'lists', 'note', 'google_maps_url'],
    stops.map((s, i) => {
      const p = s.kind === 'place' ? s.place : null;
      const lat = p ? p.lat : s.kind === 'home' ? s.lat : 0;
      const lng = p ? p.lng : s.kind === 'home' ? s.lng : 0;
      return [
        String(i + 1),
        stopName(s),
        p?.address ?? '',
        lat.toFixed(7),
        lng.toFixed(7),
        p?.lists.join('; ') ?? '',
        p?.note ?? '',
        stopUrl(s),
      ];
    }),
  );
}

export function toRouteChecklistHtml(
  stops: readonly ChecklistStop[],
  links: readonly RouteLink[],
  mode: TravelMode,
  now = new Date(),
): string {
  const e = escapeHtml;
  const legLinks = links
    .map(
      (l) =>
        `<li><a href="${e(l.url)}">Open stops ${l.from + 1}–${l.to + 1} in Google Maps</a></li>`,
    )
    .join('\n');
  const items = stops
    .map((s, i) => {
      const p = s.kind === 'place' ? s.place : null;
      return `<li>
  <label><input type="checkbox"> <span class="n">${i + 1}</span> <strong>${e(stopName(s))}</strong></label>
  ${p?.category ? `<div class="cat">${e(p.category)}</div>` : ''}
  ${p?.address ? `<div>${e(p.address)}</div>` : ''}
  ${p?.note ? `<div class="note">${e(p.note)}</div>` : ''}
  <div><a href="${e(stopUrl(s))}">Open in Google Maps</a></div>
</li>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Day route · ${stops.length} stops</title>
<style>
body { font: 15px/1.45 system-ui, sans-serif; max-width: 720px; margin: 24px auto; padding: 0 16px; color: #1f1f1f; }
h1 { font-size: 22px; margin: 0 0 4px; }
.sub { color: #5f6368; margin: 0 0 16px; }
ol.stops { list-style: none; padding: 0; }
ol.stops li { border: 1px solid #dadce0; border-radius: 10px; padding: 10px 12px; margin: 0 0 8px; break-inside: avoid; }
.n { display: inline-block; min-width: 22px; height: 22px; border-radius: 11px; background: #0b7a5a; color: #fff; text-align: center; font-size: 13px; line-height: 22px; margin-right: 4px; }
.cat { color: #0b7a5a; font-size: 13px; }
.note { border-left: 3px solid #0b7a5a; padding-left: 6px; font-size: 13px; white-space: pre-wrap; }
a { color: #0b57d0; }
input { transform: scale(1.3); margin-right: 6px; }
</style>
</head>
<body>
<h1>Day route</h1>
<p class="sub">${stops.length} stops · ${MODE_LABEL[mode]} · made ${e(now.toISOString().slice(0, 10))} with Maps Plus</p>
<ul>
${legLinks}
</ul>
<ol class="stops">
${items}
</ol>
</body>
</html>
`;
}
