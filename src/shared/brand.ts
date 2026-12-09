/**
 * The Maps Plus mark: a map pin with a plus (same drawing as docs/icon.svg). Built with
 * createElementNS so no markup strings are parsed.
 *   'color'   green pin, white plus (on white, e.g. the collapsed control box button)
 *   'inverse' white pin, green plus (on the green header)
 */
const NS = 'http://www.w3.org/2000/svg';
const GREEN = '#0b7a5a';
const PIN =
  'M64 6C35.8 6 14 27.6 14 54.5c0 30.2 34.6 58.4 45.4 66.6a7.6 7.6 0 0 0 9.2 0C79.4 112.9 114 84.7 114 54.5 114 27.6 92.2 6 64 6Z';

export function brandMark(variant: 'color' | 'inverse' = 'color'): SVGSVGElement {
  const [pinFill, plus] = variant === 'color' ? [GREEN, '#fff'] : ['#fff', GREEN];
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 128 128');
  svg.setAttribute('aria-hidden', 'true');
  const pin = document.createElementNS(NS, 'path');
  pin.setAttribute('d', PIN);
  pin.setAttribute('fill', pinFill);
  const cross = document.createElementNS(NS, 'path');
  cross.setAttribute('d', 'M64 34v38M45 53h38');
  cross.setAttribute('stroke', plus);
  cross.setAttribute('stroke-width', '12');
  cross.setAttribute('stroke-linecap', 'round');
  svg.append(pin, cross);
  return svg;
}
