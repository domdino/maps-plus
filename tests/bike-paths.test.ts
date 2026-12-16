import { describe, expect, it } from 'vitest';
import {
  LANE_MASKS,
  TRAIL_MASKS,
  maskAlpha,
  p3ToSrgb,
  type Rgb,
} from '@/features/bike-paths/filter';

const isLane = (c: Rgb) => LANE_MASKS.every((m) => maskAlpha(m, c) > 0.5);
const isTrail = (c: Rgb) => TRAIL_MASKS.every((m) => maskAlpha(m, c) > 0.7);

// Colours read from live Maps, 2026-12-16.
const trails: Rgb[] = [
  [0, 75, 0],
  [0, 76, 0],
  [135, 147, 135],
  [131, 147, 132],
  [129, 146, 131],
];
const lanes: Rgb[] = [
  [0, 135, 0],
  [0, 136, 0],
];
const laneEdges: Rgb[] = [
  [46, 140, 46],
  [143, 179, 143],
  [130, 172, 130],
  [71, 146, 71],
  [174, 198, 174],
];
const others: Record<string, Rgb> = {
  'map background': [246, 246, 246],
  'neutral grey line': [140, 140, 140],
  park: [169, 233, 193],
  water: [144, 218, 238],
  'park label': [18, 135, 95],
  'park pin': [22, 166, 114],
  'pin shadow on a park': [135, 166, 147],
  'darker pin shadow': [122, 150, 133],
  freeway: [139, 165, 193],
  'street label': [70, 85, 105],
  black: [0, 0, 0],
  white: [255, 255, 255],
  'saved place label': [24, 128, 56],
  'star pin': [251, 188, 4],
  'restaurant pin': [255, 129, 38],
};

describe('bike path colour masks', () => {
  it('finds trails, close up and as the zoomed-out hairline', () => {
    for (const c of trails) expect(isTrail(c), c.join()).toBe(true);
    for (const c of trails) expect(isLane(c), c.join()).toBe(false);
  });
  it('finds lanes, and never takes a lane or its soft edge for a trail', () => {
    for (const c of lanes) expect(isLane(c), c.join()).toBe(true);
    for (const c of [...lanes, ...laneEdges]) expect(isTrail(c), c.join()).toBe(false);
  });
  it('leaves the rest of the map alone', () => {
    for (const [name, c] of Object.entries(others)) {
      expect(isTrail(c), name).toBe(false);
      expect(isLane(c), name).toBe(false);
    }
  });
});

// The same colours as they reach the filter on wide-colour screens: exact Display P3, and a
// desktop monitor whose profile is only close to P3.
describe('bike path colour masks on wide-colour screens', () => {
  const screens: Record<string, { trails: Rgb[]; lanes: Rgb[]; others: Rgb[] }> = {
    'Display P3': {
      trails: [
        [29, 74, 16],
        [137, 147, 136],
        [132, 145, 132],
      ],
      lanes: [[58, 133, 36]],
      // lane edges, saved place label, park label, pin shadow
      others: [
        [150, 178, 146],
        [74, 138, 59],
        [60, 126, 64],
        [62, 133, 98],
        [128, 149, 134],
      ],
    },
    'near-P3 monitor': {
      trails: [
        [34, 73, 12],
        [138, 146, 136],
        [133, 145, 132],
      ],
      lanes: [[66, 132, 30]],
      others: [
        [152, 177, 145],
        [80, 137, 56],
        [68, 125, 62],
        [71, 132, 97],
        [129, 149, 134],
      ],
    },
  };
  for (const [name, s] of Object.entries(screens)) {
    it(name, () => {
      for (const c of s.trails) expect(isTrail(p3ToSrgb(c)), c.join()).toBe(true);
      for (const c of [...s.lanes, ...s.others]) expect(isTrail(p3ToSrgb(c)), c.join()).toBe(false);
      for (const c of s.lanes) expect(isLane(p3ToSrgb(c)), c.join()).toBe(true);
      for (const c of [...s.trails, ...s.others]) expect(isLane(p3ToSrgb(c)), c.join()).toBe(false);
    });
  }
  it('misses lanes without the conversion, which is why it exists', () => {
    expect(isLane([58, 133, 36])).toBe(false);
  });
});
