import { defineConfig } from 'wxt';

// The Neighborhood Scorecard's hosts are optional permissions. Playwright can't click Chrome's
// permission prompt, so e2e builds (MP_E2E=1, output in .output-e2e) grant them up front.
const NEIGHBORHOOD_HOSTS = [
  'https://overpass-api.de/*',
  'https://overpass.private.coffee/*',
  'https://overpass.kumi.systems/*',
  'https://www.portlandmaps.com/*',
  'https://gis.clark.wa.gov/*',
];
const E2E = process.env.MP_E2E === '1';

// See https://wxt.dev/api/config.html
export default defineConfig({
  srcDir: 'src',
  outDir: E2E ? '.output-e2e' : '.output',
  manifest: {
    name: 'Maps Plus — for Google Maps',
    short_name: 'Maps Plus',
    description:
      // Chrome's limit is 132 characters.
      'Extras for Google Maps: lasso saved places, plan day routes, find closed spots, date Street View photos. Not affiliated with Google.',
    // Every permission is explained in README.md#permissions.
    permissions: ['storage'],
    host_permissions: [
      // SingleImageSearch RPC used by the Pano Date Resolver.
      'https://maps.googleapis.com/*',
      // Optional: Google Places API (New), only used when the user pastes their own key.
      'https://places.googleapis.com/*',
      // Place photos, downloaded only when the user exports an HTML report with images.
      'https://*.googleusercontent.com/*',
      ...(E2E ? NEIGHBORHOOD_HOSTS : []),
    ],
    // Neighborhood Scorecard only (off by default). Chrome asks for these when the user turns it
    // on; keep in sync with NEIGHBORHOOD_ORIGINS in src/features/neighborhood/access.ts.
    optional_host_permissions: E2E ? [] : NEIGHBORHOOD_HOSTS,
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
  },
});
