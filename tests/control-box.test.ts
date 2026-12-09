import { describe, expect, it } from 'vitest';
import { layoutBox } from '@/control-box/layout';

// Measured live 2026-12-09 at 1920×1080: my-location at (1871,938) 29×29, zoom-in (1871,970),
// zoom-out (1871,998); pegman 30×30 at (1756,1030).
const WIN = { width: 1920, height: 1080 };
const COLUMN = { left: 1871, top: 938, width: 29, height: 89 };
const PEGMAN = { left: 1756, top: 1030, width: 30, height: 30 };

describe('layoutBox', () => {
  it('sits right above Google’s control column, right edges aligned, pegman-sized', () => {
    const l = layoutBox(COLUMN, PEGMAN, WIN);
    expect(l.size).toBe(30);
    expect(l.right).toBe(20); // 1920 - (1871 + 29)
    expect(l.bottom).toBe(1080 - 938 + 8); // 8px gap above "Show Your Location"
    // bottom of the button is 8px above the column top
    expect(WIN.height - l.bottom).toBe(COLUMN.top - 8);
  });

  it('keeps the expanded panel clear of the search bar', () => {
    const l = layoutBox(COLUMN, PEGMAN, WIN);
    const buttonTop = WIN.height - l.bottom - l.size;
    expect(buttonTop - 8 - l.panelMaxHeight).toBeGreaterThanOrEqual(80);
  });

  it('falls back to bottom-right without Google’s controls (e.g. Street View)', () => {
    const l = layoutBox(null, null, WIN);
    expect(l).toMatchObject({ right: 10, bottom: 140, size: 30 });
  });

  it('clamps odd sizes and tiny windows', () => {
    expect(layoutBox(COLUMN, { ...PEGMAN, width: 64 }, WIN).size).toBe(40);
    expect(layoutBox(COLUMN, { ...PEGMAN, width: 12 }, WIN).size).toBe(28);
    expect(layoutBox(null, null, { width: 400, height: 300 }).panelMaxHeight).toBe(160);
  });
});
