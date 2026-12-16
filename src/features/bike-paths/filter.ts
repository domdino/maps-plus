/**
 * An SVG filter that restyles Google's bicycling layer by colour. Google paints the whole map
 * into a canvas, so there are no line elements to style; but on the road map each kind of bike
 * line has its own colour (measured 2026-12-16, sRGB):
 *
 *   trails                      0,75,0    close up; a faint grey-green hairline (~135,147,135) zoomed out
 *   lanes, bike-friendly roads  0,135,0   at every zoom
 *   park labels                 18,135,95 (must not match)
 *
 * On satellite, trails and bike-friendly roads are the same 0,238,0, so this can't work there.
 */
export interface BikeStyle {
  boldTrails: boolean;
  fadeLanes: boolean;
}

export const TRAIL_COLOR = '#00c853';
/** Orange at 50% over white. */
const FADED_LANE = [1, 0.75, 0.5] as const;

/** Alpha = r*R + g*G + b*B + c, clamped to 0..1 by the browser. Channels are 0..1. */
export interface Mask {
  r: number;
  g: number;
  b: number;
  c: number;
}

export type Rgb = readonly [number, number, number];

const scale = (k: number, m: Mask): Mask => ({ r: k * m.r, g: k * m.g, b: k * m.b, c: k * m.c });

/**
 * Lanes and bike-friendly roads: strong green with little blue (not trails or park labels), and
 * much greener than red (not the yellow star on a starred place).
 */
export const LANE_MASKS: readonly Mask[] = [
  scale(40, { r: 0, g: 1, b: -0.58, c: -0.49 }),
  scale(20, { r: -1, g: 1, b: 0, c: -0.2 }),
];

/**
 * Trails need all of these: greener than red, greener than blue, dark for how green they are
 * (the soft edge of a lane is paler), and red close to blue: pin shadows over parks are bluer,
 * and brown text is much redder. Trails lean up to 15 levels red on some wide-colour monitors.
 */
export const TRAIL_MASKS: readonly Mask[] = [
  scale(80, { r: -1, g: 1, b: 0, c: -0.03 }),
  scale(80, { r: 0, g: 1, b: -1, c: -0.03 }),
  // g + 1.7 * (g - r) is at most 205 for trails and at least 239 for lanes and their edges.
  scale(20, { r: 1.7, g: -2.7, b: 0, c: 220 / 255 }),
  scale(60, { r: 1, g: 0, b: -1, c: 8.5 / 255 }),
  scale(42, { r: -1, g: 0, b: 1, c: 22 / 255 }),
];

/** The mask's value for a 0..255 colour; mirrors what feColorMatrix does. */
export function maskAlpha(m: Mask, [r, g, b]: Rgb): number {
  return Math.min(1, Math.max(0, (m.r * r + m.g * g + m.b * b) / 255 + m.c));
}

/**
 * Chrome runs CSS filters in the monitor's colour space, not sRGB. On a wide-colour (P3) screen
 * lane green arrives as 58,133,36 and the masks above miss it, so there we convert back to sRGB
 * first. Rows of the linear-light Display P3 → sRGB matrix:
 */
export const P3_TO_SRGB = [
  [1.2249, -0.2247, 0],
  [-0.042, 1.0419, 0],
  [-0.0197, -0.0786, 1.0979],
] as const;

/** What the filter's first step does to a 0..255 colour on a wide-colour screen. */
export function p3ToSrgb(color: Rgb): Rgb {
  const light = color.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = P3_TO_SRGB.map((row) => {
    const c = row.reduce<number>((sum, k, i) => sum + k * light[i]!, 0);
    const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    return 255 * Math.min(1, Math.max(0, v));
  });
  return [r!, g!, b!];
}

const SVG = 'http://www.w3.org/2000/svg';

function svg(tag: string, attrs: Record<string, string>, ...children: Element[]): Element {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...children);
  return el;
}

/** The map's pixels with their colours in sRGB, whatever the screen. */
const PIXELS = 'pixels';

function toSrgb(wideColor: boolean): Element {
  const identity = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  return svg('feColorMatrix', {
    in: 'SourceGraphic',
    type: 'matrix',
    values: `${(wideColor ? P3_TO_SRGB : identity).map((row) => `${row.join(' ')} 0 0`).join(' ')} 0 0 0 1 0`,
    'color-interpolation-filters': wideColor ? 'linearRGB' : 'sRGB',
    result: PIXELS,
  });
}

function matrix(values: string, result: string): Element {
  return svg('feColorMatrix', { in: PIXELS, type: 'matrix', values, result });
}

function maskMatrix(m: Mask, result: string): Element {
  return matrix(`0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${m.r} ${m.g} ${m.b} 0 ${m.c}`, result);
}

function inside(a: string, b: string, result: string): Element {
  return svg('feComposite', { in: a, in2: b, operator: 'in', result });
}

function grow(source: string, radius: number, result: string): Element {
  return svg('feMorphology', { in: source, operator: 'dilate', radius: String(radius), result });
}

/** Maps lane green to `v` and white to white, so the soft edges of the line stay soft. */
function fadeRow(v: number): string {
  const a = v / 0.533;
  const rest = (1 - a) / 2;
  return `${rest} ${a} ${rest} 0 0`;
}

export function buildFilter(id: string, style: BikeStyle, wideColor: boolean): Element {
  const steps: Element[] = [toSrgb(wideColor)];
  const layers = ['SourceGraphic'];
  if (style.fadeLanes) {
    steps.push(
      ...LANE_MASKS.map((m, i) => maskMatrix(m, `lane-${i}`)),
      inside('lane-0', 'lane-1', 'lane-core'),
      grow('lane-core', 0.5, 'lane-area'),
      matrix(`${FADED_LANE.map(fadeRow).join(' ')} 0 0 0 0 1`, 'lane-color'),
      inside('lane-color', 'lane-area', 'lanes'),
    );
    layers.push('lanes');
  }
  if (style.boldTrails) {
    TRAIL_MASKS.forEach((m, i) => steps.push(maskMatrix(m, `trail-${i}`)));
    steps.push(
      ...TRAIL_MASKS.slice(1).map((_, i) =>
        inside(i ? `trail-and-${i}` : 'trail-0', `trail-${i + 1}`, `trail-and-${i + 1}`),
      ),
      grow(`trail-and-${TRAIL_MASKS.length - 1}`, 1, 'trail-area'),
      svg('feFlood', { 'flood-color': TRAIL_COLOR, result: 'trail-color' }),
      inside('trail-color', 'trail-area', 'trails'),
    );
    layers.push('trails');
  }
  steps.push(svg('feMerge', {}, ...layers.map((l) => svg('feMergeNode', { in: l }))));
  const filter = svg(
    'filter',
    {
      id,
      x: '0',
      y: '0',
      width: '100%',
      height: '100%',
      'color-interpolation-filters': 'sRGB',
    },
    ...steps,
  );
  return svg(
    'svg',
    { width: '0', height: '0', style: 'position:absolute', 'aria-hidden': 'true' },
    filter,
  );
}
