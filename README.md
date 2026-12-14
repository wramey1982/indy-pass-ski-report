# Indy Pass New England Ski Report

A static page for William "Billy" Ramey and his wife. It compares every Indy Pass alpine ski area in Maine, Vermont, and New Hampshire: snow conditions, drive time from Madbury, and a 7-day forecast. Open `index.html` from any static host. There is no account and no build step.

## Weekly snow update

Edit `data/snow-report.json`, then redeploy this folder. The page reads that file on each visit. Ranks are computed in the browser, so you do not edit them.

Change:

- `reportDate` (`YYYY-MM-DD`) and `asOf` (the "Last updated" line is built from these)
- For each resort: `open`, `liftsOpen`, `liftsTotal`, `trailsOpen`, `trailsTotal`, `percentOpen`, `base`, `baseInches`, `surface`, `recentSnow`, `recentSnowInches`, `note`, `reportUrl`

Use `null` when a closed area, or an open area, did not report a count or a depth. Keep the display strings exact, including inch marks and dashes. `baseInches` is the midpoint of a reported range (so `30–35"` is `32.5`) and is only used for ranking. `recentSnowInches` is the number in the recent-snow phrase.

Leave these alone unless a base actually moves:

- `id`, `name`, `town`, `state`
- `trailMapUrl`
- `lat`, `lon`, `geocodeName`
- `driveMiles`, `driveMinutes`
- `home` (Madbury, NH: 43.1754 N, 70.9273 W)

Open mountains are ranked with the weights in `scoring`: trails open 35%, percent open 15%, base depth 15%, recent snow 10%, shorter drive 25%. Each factor is scaled across the open mountains that week. Closed mountains follow, soonest date in `note` first. Plans with no date sort last.

## Drive times

Distances are free-flow driving routes from Madbury to each base, geocoded with OpenStreetMap Nominatim and routed with the public OSRM server (`router.project-osrm.org`). They replace any older figures measured from Epping. To recompute them after a coordinate change:

```bash
python3 scripts/fetch_drives.py
```

That prints miles and minutes. It does not rewrite the JSON. Copy in the numbers you want to keep.

## Forecast

The browser asks `api.weather.gov` (points, then the forecast and the gridded forecast) for daily high and low, wind, precipitation chance and amount, and visibility. If that fails, it uses Open-Meteo. Results are cached in `localStorage` for about 45 minutes. Refresh weather on the page clears the cache.

## Files

- `index.html` — page
- `styles.css` — layout, including phone cards and the desktop table
- `app.js` — ranking, filters, and live weather
- `data/snow-report.json` — the weekly snow file

## Hosting and weekly deploy

The public site is GitHub Pages for wramey1982/indy-pass-ski-report and is served from the gh-pages branch. Push weekly data changes to both gh-pages (the live site) and main. Always push files as UTF-8 text; re-decoding UTF-8 as Latin-1 garbles characters such as dashes and middle dots.

trailMapUrl holds each resort's official trail map link. Leave it alone during weekly updates. The Trail Map link is hidden when it is null.

Visitors can type a starting address or ZIP in Driving from. The browser geocodes it (Nominatim, with Photon and Open-Meteo as fallbacks) and gets drive times to every resort with one OSRM table request. The default stays the stored Madbury figures, so driveMiles and driveMinutes in the JSON should remain Madbury values.

## Phone features

- **Jump chips and Back to top** sit under the header. The compare filters (state, Open only, My mountains, max drive) stay pinned while the list scrolls.
- **Favorites** are stored on the device in localStorage (`indy-ne-fav-v1`). **Share** uses the phone's share sheet, or copies a `#resort-{id}` link.
- **Freshness badge** in the header is built from `reportDate` plus the time in `asOf` (for example "about 4:50 PM ET"). Keep that time format when you update the report. Green is under 24 hours old, amber under 4 days, red older.
- **Home screen**: `manifest.webmanifest` and `icons/`. Edit `icons/icon.svg` and push it; the workflow `.github/workflows/icons.yml` renders `apple-touch-icon.png`, `icon-192.png` and `icon-512.png` and commits them to the same branch.

## Cross-country / Nordic centers

The `nordic` array in `data/snow-report.json` holds the 16 standalone Indy Pass Nordic partners in Maine, Vermont, and New Hampshire (from the Indy Pass East list, tagged Cross Country). They have their own teal "Nordic" section and are never part of the alpine ranking, best pick, terrain chart, weekend ranking, or compare table. Alpine areas that also groom cross-country trails (Black Mountain of Maine, Jay Peak, Waterville Valley) stay in the alpine list and are named in `nordicMeta.alpineWithNordic`.

Fixed fields, set once: `id` (always `nordic-...`), `name`, `town`, `state`, `kmTotal`, `trailsTotal`, `night`, `lat`, `lon`, `geocodeName`, `siteUrl`, `reportUrl`, `trailMapUrl`, `driveMiles`, `driveMinutes`.

Weekly update, for each Nordic center: `status` ("Open", "Closed", or "No report"), `open` (true, false, or null when there is no report), `openingSoon` (true shows the Opening soon badge), `opening` (short text or null), `kmOpen`, `surface`, `base`, `baseInches`, `recentSnow`, `recentSnowInches`, `snowmaking`, `lastGroomed` (YYYY-MM-DD), `reportDate` (YYYY-MM-DD), `reportSource`, `latest` (one short sentence). Use `null` for anything the center does not report. Also bump `nordicMeta.asOf`.

Drive times for Nordic centers are included in the address box recalculation.

## Changes in this version

- The Notes section at the bottom was removed. The OpenStreetMap credit moved to the footer. The per-resort `note` text is no longer printed. `note` stays in the JSON only to give the Opening soon badge and the planned opening day.
- Nordic bar on phones: the Nordic tag and Show/Hide sit on one row, the title and count each on their own line, and the duplicate heading inside the expanded section is gone.
- Review fixes: the section Refresh button no longer shrinks to an icon box on phones, the 7-day forecast shows exactly 7 tiles (the extra Open-Meteo day and its extra requests were dropped), tonight's tile shows the night summary and wind instead of a generic "Forecast", stale copy about a "best pick" was reworded, and unused weekend/best-mountain code and CSS were removed.
- Expanded cards show a 4-day forecast and a "See 7-day forecast" link to that mountain or center in the full forecast.
