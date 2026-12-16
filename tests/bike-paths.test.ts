import { describe, expect, it } from 'vitest';
import { LANE_MASK, TRAIL_MASKS, maskAlpha } from '@/features/bike-paths/filter';

type Rgb = [number, number, number];
const isLane = (c: Rgb) => maskAlpha(LANE_MASK, c) > 0.5;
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
