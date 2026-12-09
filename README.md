<p align="center"><img src="docs/icon-512.png" width="96" alt=""></p>

# Maps Plus — for Google Maps

An open-source Chrome extension that adds power-user features to Google Maps on the web. Everything lives in one **Maps Plus** button next to Google's zoom controls, where each feature can be switched on or off.

> Maps Plus is an independent project. It is **not made by, affiliated with, or endorsed by Google**. It relies on undocumented parts of Google Maps that can change or break at any time, and your use of Google Maps remains subject to [Google's Terms of Service](https://policies.google.com/terms) and the [Google Maps Terms](https://maps.google.com/help/terms_maps/).

**Found a bug or have an idea? [Open an issue](https://github.com/domdino/maps-plus/issues).**

## Features

### The Maps Plus box

<p align="center"><img src="docs/screenshots/control-box.png" width="340" alt="The Maps Plus box open above Google's zoom buttons, listing Pano Date Resolver, Saved Places Lasso and Closed Places Finder with on/off switches"></p>

A single Maps Plus button sits just above Google's location and zoom buttons, the same size as the Street View pegman. Click it to open the box:

- Every feature has an **on/off switch**, a one-line status, and its buttons (**Select an area**, **Resolve capture date**, **Find closed places**…). Buttons that can't run right now are greyed out, with the reason on hover.
- Click the button again, the ×, or press **Esc** to fold it back up. It remembers whether you left it open.
- **All settings** opens the options page (API key, export defaults, clearing data).

### Pano Date Resolver

Street View only tells you the month a photo was taken. Maps Plus adds a **Resolve date** button next to the "Image capture" label (also in the Maps Plus box) that finds the capture time to within about 2 seconds.

- Shows the time in your time zone. The tooltip shows UTC, the ±2 s accuracy, and the local time where the photo was taken (looked up offline; no time-zone API is called).
- Click the result to copy it.
- Takes about 22 quick requests, rate-limited and cached.
- Works best on the most recent imagery at a location. User-uploaded photospheres aren't supported.

Technique by **emily ([itisem](https://github.com/itisem))**: see [pano-date.emily.bz](https://pano-date.emily.bz) and [itisem/pano-date-resolver](https://github.com/itisem/pano-date-resolver). That repository has no license, so Maps Plus reimplements the idea from scratch rather than copying its code. All credit for the idea is theirs.

### Saved Places Lasso

Click **Select an area** in the Maps Plus box, then **drag a circle**, or hold **Shift** and draw a **freehand lasso**, around an area. A panel then lists every one of your saved places inside it (Want to go, Favourites, your own lists; Starred via Takeout import for now) with name, address, category, list, your note, and a photo where one is available.

- Sort by distance, name, or list. Filter by list. Remove rows you don't want.
- Export to **CSV** (opens cleanly in Excel and Numbers), **GeoJSON**, **KML** (Google Earth and My Maps), or a self-contained, print-ready **HTML report** with photos embedded. Use your browser's Print → Save as PDF to get a PDF.
- Esc cancels a selection. It needs a flat, untilted map. 3D, Globe, and Street View are refused rather than guessed at.

**Where the saved places come from:** Maps Plus reads the lists Google Maps has already loaded in your tab. Open **Saved** in the Maps sidebar and click into each list you want to use. Maps Plus picks those places up and remembers them locally. You can also import **Google Takeout** files (`Saved Places.json` and the per-list CSVs). Maps Plus never asks for your password and never makes signed-in requests.

**Photos and categories:** without any setup you get what Maps already loaded. For official photos, categories, and addresses, paste your own [Google Places API (New)](https://developers.google.com/maps/documentation/places/web-service/overview) key in the options page. That's the officially supported, ToS-friendly route. The key stays in your browser.

### Neighborhood Scorecard (optional, off by default)

For scouting a neighborhood or a house. Turn it on in the Maps Plus box. It's the one feature that uses data from outside Google, so Chrome asks your permission first.

- **On the map** (street-level zoom): a **walkability heatmap** (red = car-dependent, green = walkable) plus markers for **local coffee** (chains, drive-thrus and strip-mall spots left out), **breweries** (chain brewpubs left out), **schools** (with GreatSchools, Niche and state report-card links), **playgrounds**, and **Trader Joe's**. Switch each layer on or off in the box.
- **Score this address:** drop a pin on a house (or use the map centre) and get a card with:
  - the **walk score** at that spot
  - **busy-road warnings**: freeways, highways, major roads and rail lines nearby, with distances
  - **assigned schools** (elementary, middle, high) from county records: Multnomah County, OR and Clark County, WA so far. Multnomah's data dates from 2021 and is labelled that way, with a link to check PPS's School Finder.
  - the closest schools, local coffee, brewery, playground and Trader Joe's, with rough walk and drive times
- Data: places, walkability and roads come from © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors through the public Overpass servers. School areas come from county GIS. The walk score models the published Walk Score method but isn't the official one, and drive times are straight-line guesses.
- These are free, volunteer-run servers, and they're sometimes overloaded. When that happens the box says so; try again a few minutes later.

Grew out of Dom's PNW Scout extension.

### Closed Places Finder

Open any saved list, Starred included, and click **Find closed places** next to it (or in the Maps Plus box). Maps Plus scrolls through the list and shows every place Google now marks **Permanently closed** (and, behind a toggle, **Temporarily closed**).

- **Show** jumps Google's list to that place and highlights it. Hover the row and click Google's own **×** at its top-left to remove it. Maps Plus never deletes anything for you.
- Export the closed places to **CSV**.
- Google's list panel only shows the first 200 places of a list. For bigger lists, delete the closed ones, then scan again to reach more.
- No API key and no extra requests: it only reads what Google Maps shows you.

## Install

Until it's on the Chrome Web Store, build it yourself:

```bash
git clone https://github.com/domdino/maps-plus.git
cd maps-plus
npm install
npm run build
```

Then go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `.output/chrome-mv3`.

## Privacy

Maps Plus **does not collect or transmit any user data**. There are no analytics, no telemetry, and no servers of ours. Settings and the saved places it learns about stay in `chrome.storage.local` in your browser. It only contacts Google, and only when you click something. The one exception is the optional **Neighborhood Scorecard**, which is off by default: once you turn it on and allow it, it also asks OpenStreetMap's Overpass servers and two county GIS servers about the map area or address you're looking at. No account or cookies are sent. Full details are in [PRIVACY.md](PRIVACY.md).

### Permissions

| Permission                                                                                                        | Why                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `storage`                                                                                                         | Your settings, the saved places Maps Plus has picked up, and a 30-day lookup cache                             |
| `https://maps.googleapis.com/*`                                                                                   | The Street View metadata service used by **Resolve date**                                                      |
| `https://places.googleapis.com/*`                                                                                 | Only used if you paste your own Places API key                                                                 |
| `https://*.googleusercontent.com/*`                                                                               | Downloading place photos into an **HTML report** when you export one                                           |
| **Optional:** `https://overpass-api.de/*`, `https://overpass.private.coffee/*`, `https://overpass.kumi.systems/*` | Neighborhood Scorecard only, after you allow it: OpenStreetMap places, walkability and busy roads              |
| **Optional:** `https://www.portlandmaps.com/*`, `https://gis.clark.wa.gov/*`                                      | Neighborhood Scorecard only, after you allow it: assigned schools in Multnomah County, OR and Clark County, WA |
| Content scripts on `https://www.google.com/maps*`                                                                 | Adding the buttons and panels, and reading saved-list data Maps has already loaded in that tab                 |

No `tabs`, `cookies`, `webRequest`, `scripting`, `downloads`, or `<all_urls>`. Exports are saved with a normal download link.

## Status and known limits

- **Neighborhood Scorecard:** unit-tested against real county responses (2026-12-09). The full run on live Maps was blocked that day because all three public Overpass servers were down; see the Testing checklist.
- ⚠️ **Pano Date Resolver is broken as of 2026-12-09.** Google's image search now seems to ignore the date filter it relies on, so results land on the edge of the search window (e.g. 23:59:59 UTC) instead of the real capture time. A fix is being looked at; until then, don't trust its times.
- **Verified on live Maps (2026-11-13, en-US):** the date resolver end to end (a Times Square pano resolved to 2024-08-22 15:26:13 UTC in 22 requests); the lasso projection at zoom 16 (selection rings land on the right landmarks); control placement; exports.
- **Verified (2026-12-09, signed-in session):** the saved-list response layout (`/maps/preview/entitylist/getlist`) for Favorites, Want to go and custom lists. Large lists arrive in one response.
- **Verified (2026-12-09, signed-in Starred list):** the Closed Places Finder found 6 permanently and 10 temporarily closed places among 200 rows in about 35 s. It was checked by injecting the built feature into the page; a run with the packaged extension loaded is still to do.
- **Not supported yet:** the legacy **Starred places** list loads through a different internal call, so the lasso doesn't pick it up from the page. Import Takeout's `Saved Places.json` for starred places. (The Closed Places Finder does work on Starred.)
- Closed-status matching is English-only for now.
- **Not yet checked:** the full capture flow with the extension loaded in a signed-in Chrome, and zoomed-out Globe view (the lasso assumes a flat map, so zoom in before selecting).
- The "Image capture" label is matched by its English text. In other languages the button floats in the bottom-left corner instead.
- Google's keyless Street View thumbnail endpoints now require a signed-in session, so without an API key, places with no photo show a placeholder.

## Development

```bash
npm install
npm run dev          # Chrome with the extension loaded and hot reload
npm run build        # production build -> .output/chrome-mv3
npm run zip          # packaged zip for the Chrome Web Store
npm run test         # unit tests (Vitest)
npm run lint
npm run typecheck
```

These test against live Google services, so they're opt-in and never run in CI:

```bash
LIVE=1 npx vitest run tests/live   # the date resolver against the real RPC (~22 requests)
npm run e2e                        # builds a test variant (.output-e2e) and runs Playwright on live Maps
```

Architecture and contributor rules are in [CLAUDE.md](CLAUDE.md). In short, each feature is an independent module in `src/features/`. Every Google Maps DOM selector lives in `src/shared/maps-dom.ts`. Only the background worker makes network requests, through one rate limiter.

## License

[MIT](LICENSE). The date-resolving technique is credited to emily / itisem (see above).
