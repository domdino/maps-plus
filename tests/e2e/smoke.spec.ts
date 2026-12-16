/**
 * Smoke test against live Google Maps with the unpacked extension loaded.
 *   npm run e2e   (builds .output-e2e with MP_E2E=1 first)
 * Set PW_CHROMIUM_PATH to use a specific Chromium build. Screenshots go to test-results/ at
 * 1920×1080 @2x (3840×2160), the project's screenshot standard.
 */
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Built with MP_E2E=1 (see wxt.config.ts): same code, scorecard hosts pre-granted.
const EXT = resolve('.output-e2e/chrome-mv3');
let ctx: BrowserContext;

test.beforeAll(async () => {
  ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'maps-plus-')), {
    headless: !process.env.HEADED,
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 2,
    locale: 'en-US',
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--lang=en-US',
      // Software WebGL so Maps can render the vector map headlessly.
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
    ],
  });
});
test.afterAll(async () => ctx?.close());

async function open(url: string): Promise<Page> {
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  if (page.url().includes('consent.google')) {
    await page
      .getByRole('button', { name: /reject all/i })
      .first()
      .click();
    await page.waitForURL(/google\.com\/maps/);
  }
  return page;
}

const box = (page: Page) => page.locator('#maps-plus-control-box');
const fab = (page: Page) => box(page).locator('button.fab');

async function openBox(page: Page): Promise<void> {
  await expect(fab(page)).toBeVisible({ timeout: 30_000 });
  if ((await fab(page).getAttribute('aria-expanded')) !== 'true') await fab(page).click();
  await expect(box(page).locator('.panel')).toBeVisible();
}

/** Text of the Pano Date pill (lives in an open shadow root). */
const pill = (page: Page) => page.locator('#maps-plus-pano-date').locator('button.pill');

// Times Square. The 2024-08 pano became older imagery when Google published 2026-04 there
// (seen 2026-12-09); if this spot is re-imaged again, update NEW_PANO (see tests/live).
const svUrl = (lat: number, lng: number, pano: string) =>
  `https://www.google.com/maps/@${lat},${lng},3a,75y,210h,90t/data=!3m7!1e1!3m5!1s${pano}!2e0!6shttps:%2F%2Fstreetviewpixels-pa.googleapis.com!7i16384!8i8192?hl=en`;
const NEW_PANO = svUrl(40.7580145, -73.9856265, 'cMFPKzl2FzYfDIZFmlyPtQ');
const OLD_PANO = svUrl(40.7580033, -73.9855681, 'ywskIOsAFskiKHt5fwIUWA');

test('pano date: button appears once and resolves a capture time', async () => {
  const page = await open(NEW_PANO);
  await expect(pill(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#maps-plus-pano-date')).toHaveCount(1);
  await expect(page.locator('#maps-plus-lasso-control')).toHaveCount(0); // old button is gone
  await openBox(page);
  const select = box(page).getByRole('button', { name: 'Select an area' });
  await expect(select).toBeDisabled(); // no lasso in Street View
  await fab(page).click();
  await pill(page).click();
  await expect(pill(page)).toHaveAttribute('data-state', 'done', { timeout: 45_000 });
  const title = await pill(page).getAttribute('title');
  expect(title).toContain('2026-04');
  expect(title).toContain('America/New_York');
  await page.screenshot({ path: 'test-results/pano-date.png' });
});

test('pano date: older imagery gets a clear error, not a guessed time', async () => {
  const page = await open(OLD_PANO);
  await expect(pill(page)).toBeVisible({ timeout: 30_000 });
  await pill(page).click();
  await expect(pill(page)).toHaveAttribute('data-state', 'error', { timeout: 45_000 });
  await expect(pill(page)).toContainText('Older imagery');
  expect(await pill(page).getAttribute('title')).toContain('2026-04');
  await page.screenshot({ path: 'test-results/pano-date-older.png' });
});

test('lasso: captured places are selected and listed', async () => {
  const page = await open('https://www.google.com/maps/@48.8583701,2.2944813,16z?hl=en');
  await expect(fab(page)).toBeVisible({ timeout: 30_000 });

  // Simulate the MAIN-world interceptor posting three saved places over the bridge.
  await page.evaluate(() => {
    window.postMessage(
      {
        channel: 'maps-plus:bridge:v1:7c1e2b',
        kind: 'saved-places',
        endpoint: '/maps/preview/entitylist/getlist',
        places: [
          {
            name: 'Eiffel Tower',
            lat: 48.8583701,
            lng: 2.2944813,
            lists: ['Paris'],
            note: '<b>not bold</b>',
          },
          { name: 'Trocadéro', lat: 48.8616, lng: 2.2893, lists: ['Paris'] },
          { name: 'Louvre (outside)', lat: 48.8606, lng: 2.3376, lists: ['Paris'] },
        ],
      },
      location.origin,
    );
  });
  await page.waitForTimeout(800);
  await openBox(page);
  await expect(box(page).locator('[data-feature="saved-lasso"] .status')).toHaveText(
    '3 saved places known',
  );
  await box(page).getByRole('button', { name: 'Select an area' }).click();
  await expect(box(page).locator('.panel')).toBeHidden(); // box gets out of the way
  const overlay = page.locator('#maps-plus-lasso-overlay canvas');
  await expect(overlay).toBeVisible();
  const area = (await overlay.boundingBox())!;
  // Circle from the map centre, 400 px radius at z16 (~630 m): catches the tower and Trocadéro
  // (~520 m / 333 px away) but not the Louvre (~3.1 km).
  // The URL centre is the centre of the full-window map container (verified 2026-11-13).
  const cx = 960;
  const cy = 540;
  expect(cx).toBeGreaterThan(area.x);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 150, cy, { steps: 5 });
  await page.mouse.move(cx + 400, cy, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/lasso.png' });

  const panel = page.locator('#maps-plus-lasso-panel');
  await expect(panel.locator('h2')).toHaveText('2 saved places', { timeout: 10_000 });
  await expect(panel.locator('li .name')).toHaveText(['Eiffel Tower', 'Trocadéro']);
  await expect(panel.locator('.note')).toHaveText('<b>not bold</b>');

  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'CSV' }).click();
  expect((await download).suggestedFilename()).toMatch(/^maps-plus-paris-\d{4}-\d{2}-\d{2}\.csv$/);
});

test('control box: pegman-sized, above Google’s controls, opens and toggles features', async () => {
  const page = await open('https://www.google.com/maps/@45.4651,-122.6512,15z?hl=en');
  await expect(fab(page)).toBeVisible({ timeout: 30_000 });
  const zoomIn = page.getByRole('button', { name: 'Zoom in' }).first();
  const myLoc = page.getByRole('button', { name: 'Show Your Location' }).first();
  const pegman = page.getByRole('button', { name: 'Browse Street View images' }).first();
  await expect(zoomIn).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500); // let Google's controls settle and the box re-place itself

  const f = (await fab(page).boundingBox())!;
  const z = (await zoomIn.boundingBox())!;
  const m = (await myLoc.boundingBox())!;
  const p = (await pegman.boundingBox())!;
  expect(Math.round(f.width)).toBe(Math.round(p.width)); // same size as the Street View icon
  expect(Math.round(f.height)).toBe(Math.round(p.height));
  expect(Math.abs(f.x + f.width - (z.x + z.width))).toBeLessThanOrEqual(1); // right edges aligned
  expect(m.y - (f.y + f.height)).toBeCloseTo(8, 0); // 8px above "Show Your Location"
  await page.screenshot({ path: 'test-results/control-box-collapsed.png' });

  await openBox(page);
  await expect(box(page).locator('.feat')).toHaveCount(5);
  await expect(box(page).locator('.title')).toHaveText('Maps Plus');
  await page.waitForTimeout(400); // let the open animation finish
  await page.screenshot({ path: 'test-results/control-box-open.png' });

  // Turn the lasso off and on again from the box.
  const sw = box(page).getByRole('switch', { name: /Saved Places Lasso/ });
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(box(page).getByRole('button', { name: 'Select an area' })).toBeHidden();
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(box(page).getByRole('button', { name: 'Select an area' })).toBeVisible();

  // Esc collapses; the state survives a reload.
  await page.keyboard.press('Escape');
  await expect(box(page).locator('.panel')).toBeHidden();
  await openBox(page);
  await page.reload();
  await expect(box(page).locator('.panel')).toBeVisible({ timeout: 30_000 });
});

test('bike paths: bold trails and faded lanes on the bicycling layer only', async () => {
  const page = await open('https://www.google.com/maps/@45.4651,-122.6512,15z/data=!5m1!1e3?hl=en');
  await openBox(page);
  const filtered = () =>
    page.evaluate(
      () =>
        [...document.querySelectorAll('canvas')].filter((c) => c.style.filter.includes('bike'))
          .length,
    );
  const sw = box(page).getByRole('switch', { name: /Bike Paths/ });
  await expect(sw).toHaveAttribute('aria-checked', 'false'); // off by default
  expect(await filtered()).toBe(0);
  await page.waitForTimeout(4000); // let the map finish drawing
  await page.screenshot({ path: 'test-results/bike-off.png' });
  await sw.click();
  await expect.poll(filtered).toBeGreaterThan(0);
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/bike-on.png' });

  // Each half switches on its own; with both off the map is untouched.
  await box(page).getByRole('button', { name: 'Minimize sharrows' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/bike-trails-only.png' });
  await box(page).getByRole('button', { name: 'Bold trails' }).click();
  await expect.poll(filtered).toBe(0);
  await box(page).getByRole('button', { name: 'Bold trails' }).click();
  await box(page).getByRole('button', { name: 'Minimize sharrows' }).click();
  await expect.poll(filtered).toBeGreaterThan(0);

  // Survives a reload, then goes away with the switch.
  await page.reload();
  await expect(box(page).locator('.panel')).toBeVisible({ timeout: 30_000 });
  await expect.poll(filtered, { timeout: 15_000 }).toBeGreaterThan(0);
  await sw.click();
  await expect.poll(filtered).toBe(0);
  await expect(page.locator('#maps-plus-bike-paths')).toHaveCount(0);
  await sw.click();

  // Left alone on satellite and without the layer.
  await page.goto(
    'https://www.google.com/maps/@45.4651,-122.6512,3000m/data=!3m1!1e3!5m1!1e3?hl=en',
  );
  await expect(box(page).locator('[data-feature="bike-paths"] .status')).toContainText(
    'satellite',
    { timeout: 30_000 },
  );
  expect(await filtered()).toBe(0);
});

test('neighborhood scorecard: layers over Sellwood, then a scorecard for an address', async () => {
  const page = await open('https://www.google.com/maps/@45.4651,-122.6512,15z?hl=en');
  await openBox(page);
  const sw = box(page).getByRole('switch', { name: /Neighborhood Scorecard/ });
  await expect(sw).toHaveAttribute('aria-checked', 'false'); // off by default
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await expect(box(page).getByRole('button', { name: 'Score the map centre' })).toBeVisible({
    timeout: 15_000,
  });

  // Layers: wait for OpenStreetMap data, then for markers and the heatmap.
  const layers = page.locator('#maps-plus-nbhd-layers');
  // The free servers have outages (all three on 2026-12-09 and 2026-12-13): say so and skip.
  const overloaded = box(page).getByText(/servers are overloaded/);
  await expect(layers.locator('button.m').first().or(overloaded).first()).toBeVisible({
    timeout: 100_000,
  });
  test.skip(await overloaded.isVisible(), 'OpenStreetMap servers are down');
  await expect(layers.locator('canvas')).toHaveCount(1, { timeout: 60_000 });
  await expect(box(page).locator('[data-feature="neighborhood"] .status')).toContainText(
    'Walk score',
    {
      timeout: 60_000,
    },
  );
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/neighborhood-layers.png' });

  // Address card for a public place with a pin.
  await page.goto(
    'https://www.google.com/maps/search/Sellwood+Community+Center,+1436+SE+Spokane+St,+Portland,+OR?hl=en',
  );
  await page.waitForURL(/!3d45\.4/, { timeout: 30_000 });
  await openBox(page);
  await box(page).getByRole('button', { name: 'Score this address' }).click();
  const card = page.locator('#maps-plus-nbhd-card');
  await expect(card.locator('.num')).toBeVisible({ timeout: 90_000 });
  await expect(card).toContainText('Assigned schools');
  await expect(card).toContainText('Elementary');
  await expect(card).toContainText('Busy roads');
  await expect(card).toContainText("Trader Joe's");
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/neighborhood-card.png' });
});

test('control box: sits above the Street View compass, not on it', async () => {
  const page = await open(NEW_PANO);
  await expect(fab(page)).toBeVisible({ timeout: 30_000 });
  // Headless loads sometimes get "No Street View imagery available here." from Google (seen
  // 2026-12-09, about 1 in 3 runs): then there's no compass to check against.
  const compass = page.locator('[jsaction*="compass.main"]').first();
  const noImagery = page.getByText('No Street View imagery available here.').first();
  await expect(compass.or(noImagery).first()).toBeVisible({ timeout: 30_000 });
  test.skip(await noImagery.isVisible(), 'Google returned no Street View imagery this run');
  await page.waitForTimeout(1000); // the box re-places itself on the next layout pass
  const c = (await compass.boundingBox())!;
  const f = (await fab(page).boundingBox())!;
  expect(f.y + f.height).toBeLessThanOrEqual(c.y - 4);
  await page.screenshot({ path: 'test-results/control-box-street-view.png' });
});

test('day plan: home distance, closed badges, and a day route from a selection', async () => {
  const page = await open('https://www.google.com/maps/@48.8583701,2.2944813,16z?hl=en');
  await expect(fab(page)).toBeVisible({ timeout: 30_000 });

  // A saved Closed Places Finder scan of the "Paris" list that found Trocadéro closed.
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  type Local = {
    chrome: {
      storage: { local: { set(x: object): Promise<void>; remove(k: string[]): Promise<void> } };
    };
  };
  await sw.evaluate(() =>
    (globalThis as unknown as Local).chrome.storage.local.set({
      closedScans: {
        Paris: {
          list: 'Paris',
          at: Date.now() - 3 * 86_400_000,
          total: 5,
          complete: true,
          closed: [{ name: 'Trocadéro', status: 'permanent' }],
        },
      },
    }),
  );

  await page.evaluate(() => {
    const p = (name: string, lat: number, lng: number) => ({ name, lat, lng, lists: ['Paris'] });
    window.postMessage(
      {
        channel: 'maps-plus:bridge:v1:7c1e2b',
        kind: 'saved-places',
        endpoint: '/maps/preview/entitylist/getlist',
        places: [
          p('Eiffel Tower', 48.8583701, 2.2944813),
          p('Trocadéro', 48.8616, 2.2893),
          p('Pont d’Iéna', 48.86, 2.2925),
          p('Champ de Mars', 48.8556, 2.2986),
          p('Louvre (outside)', 48.8606, 2.3376),
        ],
      },
      location.origin,
    );
  });
  await page.waitForTimeout(800);

  // Home base = the map centre (the Eiffel Tower).
  await openBox(page);
  await box(page).getByRole('button', { name: 'Set home to the map centre' }).click();
  await openBox(page);
  await expect(box(page).locator('[data-feature="saved-lasso"] .status')).toContainText('Home:');
  await expect(box(page).getByRole('button', { name: 'Clear home' })).toBeVisible();

  await box(page).getByRole('button', { name: 'Select an area' }).click();
  await expect(page.locator('#maps-plus-lasso-overlay canvas')).toBeVisible();
  await page.mouse.move(960, 540);
  await page.mouse.down();
  await page.mouse.move(1110, 540, { steps: 5 });
  await page.mouse.move(1360, 540, { steps: 5 });
  await page.mouse.up();

  const panel = page.locator('#maps-plus-lasso-panel');
  await expect(panel.locator('h2')).toHaveText('4 saved places', { timeout: 10_000 });
  await expect(panel.locator('li .home').first()).toContainText('from home');
  await expect(panel.locator('li.closed .badge.permanent')).toHaveText('Permanently closed');
  await expect(panel.locator('li.closed .name')).toHaveText('Trocadéro');

  // Sort by distance from home: the Eiffel Tower is home, so it comes first.
  await panel.getByRole('combobox', { name: 'Sort by' }).selectOption('home');
  await expect(panel.locator('li .name').first()).toHaveText('Eiffel Tower');

  await panel.getByText(/Hide closed/).click();
  await expect(panel.locator('h2')).toHaveText('3 saved places');

  await panel.getByRole('button', { name: 'Day route…' }).click();
  const link = panel.locator('.route a').first();
  await expect(link).toHaveText('Open route in Google Maps (5 stops)'); // home + 3 + home
  const before = new URL((await link.getAttribute('href'))!);
  expect(before.origin + before.pathname).toBe('https://www.google.com/maps/dir/');
  expect(before.searchParams.get('api')).toBe('1');
  expect(before.searchParams.get('waypoints')!.split('|')).toHaveLength(3);

  // Reorder with the keyboard-friendly arrows: the first stop moves down one place.
  const first = await panel.locator('li .name').first().textContent();
  await panel.getByRole('button', { name: `Move ${first} down` }).click();
  await expect(panel.locator('li .name').nth(1)).toHaveText(first!);
  await expect(link).not.toHaveAttribute('href', before.toString());
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/day-plan.png' });

  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Checklist (HTML)' }).click();
  expect((await download).suggestedFilename()).toMatch(
    /^maps-plus-route-paris-\d{4}-\d{2}-\d{2}\.html$/,
  );

  await page.keyboard.press('Escape');
  await sw.evaluate(() =>
    (globalThis as unknown as Local).chrome.storage.local.remove(['closedScans', 'homeBase']),
  );
});
