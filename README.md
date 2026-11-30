# PrintQuote

A 3D print pricing and quoting tool that runs entirely on the client. One codebase ships as:

1. **Web app**: static site, installable PWA, works offline (including STEP import).
2. **Desktop app**: Tauri 2 wrapper for macOS (.dmg) and Windows (.msi and .exe installer), with a native save dialog and an optional PrusaSlicer/OrcaSlicer bridge for exact print times.

No backend. Quotes, profiles and models live in IndexedDB on the device. Google Drive is optional.

Stack: TypeScript, React 19, Vite 8, Tailwind 4, Zustand, three.js via react-three-fiber, Web Workers, Dexie (IndexedDB), jsPDF, Recharts, occt-import-js (OpenCascade WASM), Tauri 2.

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # 35 unit tests (pricing engine, parsers, analysis, estimator)
npm run build        # static site in dist/
npm run preview      # serve dist/ locally (service worker active)
```

Deploy `dist/` to any static host (Netlify, Vercel, Cloudflare Pages, GitHub Pages, S3). The build uses a relative base path, so it also works from a sub-folder. Serve over HTTPS so the service worker and PWA install work.

## Features

**Import**
- Drag and drop anywhere on the workspace, file picker, multi-file batch import (parsed in parallel on a worker pool).
- STL (binary and ASCII, including binary files whose header starts with "solid"), 3MF (components, build transforms, units, multiple model parts), OBJ (polygons, negative indices), STEP/STP (OpenCascade WASM, lazily loaded and tessellated in a worker).
- Google Drive import via the Google Picker (see setup below).
- Installed PWA registers as a handler for .stl/.3mf/.obj/.step files (Chromium file handling API).

**Validation and units**
- Open (non-watertight) edges, non-manifold edges, inconsistent winding, inverted normals (with a one-click fix), zero volume, degenerate triangles, tiny or huge scale.
- 3MF and STEP units are read from the file. STL and OBJ use the default unit from Settings. A part under 3 units in its largest dimension triggers a "this might be inches" suggestion. Every part has a manual mm/cm/inch override.

**Analysis (Web Worker, with progress)**
- Volume, surface area, bounding box, triangle count, center of mass.
- Overhang area and support volume for a configurable overhang angle. Each overhanging face drops a column to the first upward-facing surface below it or to the plate, found with an XY grid acceleration structure.
- Lay flat (largest flat face down) and auto-orient (tries 6 axis orientations plus the 8 largest flat faces and picks the least support, rejecting orientations that do not fit the machine).

**Print estimate** (clearly labeled as an estimate everywhere)
- FDM: walls from side area x perimeters x line width, skins from projected top and bottom area x layers, sparse infill with pattern factors, supports at a density, an acceleration-aware trapezoidal speed model per feature, a hotend volumetric flow cap, travel overhead and layer-change time.
- Resin: layer count x (exposure + lift), with bottom layers, and the build time shared across all parts that fit on the plate.
- SLS: sinter rate per cm³ plus recoat time for the powder stack, parts nested by packing density, and cool-down time counted as machine occupancy.
- Per-machine **time and material calibration factors**.
- Desktop only: per FDM machine, point to a PrusaSlicer or OrcaSlicer CLI to get exact time and grams from the G-code. If it fails, the estimate is used and the error is shown.

**Viewer**
- Orbit, pan, zoom, shaded and wireframe, build plate with grid and machine volume outline (turns red if the part does not fit, with a banner), dimension labels, center of mass marker, overhang highlighting, rotate 90° about X/Y/Z, lay flat, auto-orient, reset, fit view.

**Pricing engine** (`src/lib/pricing/engine.ts`, pure functions, unit tested)
- Material: price per kg, per spool (with net weight) or per liter (via density), with a waste factor.
- Machine: hourly rate from purchase price, lifespan, maintenance and utilization, or a manual rate.
- Electricity: watts x hours x rate per kWh.
- Labor: post-processing per part, setup per plate (amortized across the parts on it), setup per job.
- Failure buffer, consumables per machine hour, resin wash and cure per build, packaging, shipping.
- Markup on cost or target gross margin, minimum order charge, rush multiplier, tax/VAT (optionally on shipping), currency and number format.
- Quantity tiers with automatic discounts.
- Presets for FDM, resin and SLS machines, materials, and Draft/Standard/Fine quality per technology. All editable.

**Quotes**
- Cart-style multi-part quotes with per-line quantity, machine, material, quality, layer height, infill, supports, post-processing minutes, extras and notes.
- Customer details, quote number, status, validity date, notes, terms, rush, shipping override.
- Cost breakdown donut chart per part or whole quote, including margin.
- "What if" panel: sliders for infill and layer height, material and quantity pickers, live deltas, and a unit-price-by-quantity curve. Apply to the part in one click.
- Export PDF (logo, brand color, thumbnails of each model, line items, totals, notes, terms, page numbers), CSV and JSON.
- Autosave. Quote list with search, status filter, open, duplicate, delete.
- Full backup and restore (settings, profiles, quotes, optionally meshes), merge or replace.
- Optional Save to Drive for the quote PDF and a backup.

**UX**
- First-run setup wizard (business, machine, material, rates).
- Light, dark and system themes. Responsive down to phone width. Keyboard focus styles, labeled controls, ARIA on tabs, dialogs, progress and toasts, reduced-motion support.

## Pricing math

For one line with quantity `q` and `b` builds/plates (`b = ceil(q / partsPerPlate)`):

```
material     = grams x (1 + waste%) x pricePerGram
machine      = (printHours + idleHours) x machineRate
               machineRate = (purchase / lifespanYears + maintenancePerYear) / (8760 x utilization%)
electricity  = watts / 1000 x printHours x kWhRate
consumables  = printHours x consumablesPerHour
wash/cure    = washCureCost x b / q            (resin only)
labor        = postProcessMinutes / 60 x laborRate
setup        = setupMinutesPerPlate / 60 x laborRate x b / q
failure      = (material + machine + electricity + consumables + wash/cure) x p / (1 - p)
extras       = hardware per part
lineCost     = q x (sum of the above)
listPrice    = lineCost x (1 + markup)   or   lineCost / (1 - margin)
linePrice    = listPrice x (1 - tierDiscount)
```

Quote level: job setup and packaging get the same markup, then rush (`x multiplier`), then the minimum order top-up, then shipping (passed through at cost), then tax on the subtotal (plus shipping if enabled).

The failure buffer is the expected reprint cost: with failure probability `p` you print `1 / (1 - p)` times on average.

## Desktop app (Tauri)

Prerequisites: Rust (stable) and the Tauri 2 system dependencies.
- macOS: Xcode Command Line Tools. For a universal binary: `rustup target add aarch64-apple-darwin x86_64-apple-darwin`.
- Windows: Microsoft C++ Build Tools and WebView2 (preinstalled on Windows 10/11; the installer bootstraps it otherwise).

```bash
npm run desktop:dev          # dev window with hot reload
npm run desktop:build:mac    # universal .dmg   -> src-tauri/target/universal-apple-darwin/release/bundle/dmg/
npm run desktop:build:win    # .msi and NSIS .exe -> src-tauri/target/release/bundle/{msi,nsis}/
npm run icons                # regenerate all icons from public/icon-1024.png
```

Build each installer on its own OS (or use the included GitHub Actions workflow `.github/workflows/desktop-release.yml`, which builds both and attaches them to a draft release when you push a `v*` tag).

**Code signing.** Unsigned builds work but show Gatekeeper and SmartScreen warnings. For macOS, set the `APPLE_*` secrets in the workflow (Developer ID certificate plus notarization). For Windows, add a `certificateThumbprint` under `bundle.windows` in `src-tauri/tauri.conf.json` or sign in CI. See the Tauri distribution docs.

What the desktop shell adds (in `src-tauri/src`):
- `save_file`: native "Save as" dialog for PDF/CSV/JSON/backup. The path comes from the dialog, not from web content.
- `slicer_estimate`: writes the oriented part as STL to a temp folder, runs the slicer CLI with a 10 minute timeout, parses `estimated printing time` and `filament used [g]`/`[mm]` (PrusaSlicer) or `total estimated time`/`total filament weight` (OrcaSlicer) from the G-code, and deletes the temp folder. Only executables whose file name contains "prusa", "orca" or "slicer" are allowed. Rust unit tests cover the G-code parsing (`cargo test --manifest-path src-tauri/Cargo.toml`).

Slicer setup per machine (Settings, Machines, FDM machine):
- PrusaSlicer: executable path (macOS: `/Applications/PrusaSlicer.app/Contents/MacOS/PrusaSlicer`, Windows: `prusa-slicer-console.exe`) and a config `.ini` exported via File, Export, Export Config.
- OrcaSlicer: executable path and `machine.json;process.json;filament.json` exported from Orca.

The slicer result uses the slicer's own settings, so line overrides (infill, layer height) should match the config you point it at. Changing orientation, material, quality or overrides clears the slicer result.

## Google Drive setup

The app works fully without Drive. Drive needs three values at build time in `.env` (copy `.env.example`).

1. Go to https://console.cloud.google.com/ and create a project (or pick one).
2. **APIs and Services, Library**: enable **Google Drive API** and **Google Picker API**.
3. **APIs and Services, OAuth consent screen** (Google Auth Platform): choose External, fill in app name and support email, add the scope `https://www.googleapis.com/auth/drive.file` (and `openid`, `email`). While the app is in Testing, add your Google accounts as test users. `drive.file` is a non-sensitive scope, so publishing does not require Google's restricted-scope review.
4. **Credentials, Create credentials, OAuth client ID**, type **Web application**:
   - Authorized JavaScript origins: `http://localhost:5173`, `http://localhost:4173`, and your production origin, for example `https://quotes.example.com`.
   - Authorized redirect URIs: the same origins plus `/oauth-callback.html`, for example `http://localhost:5173/oauth-callback.html` and `https://quotes.example.com/oauth-callback.html`. If you deploy under a sub-path, include it: `https://example.com/printquote/oauth-callback.html`.
   - Copy the **Client ID** into `VITE_GOOGLE_CLIENT_ID`.
5. **Credentials, Create credentials, API key**. Restrict it: Application restrictions = Websites (your origins), API restrictions = Google Picker API. Put it in `VITE_GOOGLE_API_KEY`.
6. **Project number** (Dashboard, Project info) into `VITE_GOOGLE_APP_ID`. The Picker needs it so files you pick are granted to the app under `drive.file`.
7. Choose the auth mode:
   - `VITE_GOOGLE_AUTH_MODE=pkce` (default): authorization code flow with PKCE (S256) in a popup. Google's token endpoint still requires the client secret for Web application clients, even with PKCE. Put it in `VITE_GOOGLE_CLIENT_SECRET`. It ends up in the static bundle, so treat it as public, the same way Google treats secrets of installed apps; PKCE, the exact redirect URIs and the narrow scope are what protect the flow. If you would rather not ship it at all, use the next mode.
   - `VITE_GOOGLE_AUTH_MODE=gis`: Google Identity Services token model. No secret, no redirect URI needed (only the JavaScript origins).
8. Rebuild (`npm run build`). A "Google Drive" button appears in the import panel, "Save to Drive" in the quote panel, and a connect/sign-out control under Settings, Integrations.

Token handling: access tokens are kept in `sessionStorage` only (gone when the tab closes), no refresh tokens are requested, and an expired token triggers a quiet re-authorization (falling back to the consent popup). A 401 from Drive clears the token and retries once. Sign out revokes the token at Google.

Drive is hidden in the desktop app because Google does not accept the webview's custom origin as a redirect URI. Desktop users can save into a folder synced by Google Drive for desktop.

## Project layout

```
src/
  types.ts                     domain types (plain data, stored as-is)
  lib/
    pricing/engine.ts          pure pricing engine (+ engine.test.ts)
    pricing/quote.ts           lines + profiles + estimator -> priced quote
    geometry/math.ts           quaternions, transforms, bounds, winding
    geometry/analysis.ts       measurements, validation, supports, orientation (+ tests)
    geometry/estimate.ts       simplified slicing model for FDM, resin, SLS
    geometry/parsers/          STL, OBJ, 3MF, STEP
    export/pdf.ts, data.ts     PDF, CSV, JSON, backup
    drive/google.ts            OAuth PKCE / GIS, Picker, download, upload
    platform/index.ts          web vs desktop (save, slicer)
    db.ts, defaults.ts, thumbnail.ts
  workers/                     geometry worker, protocol, worker pool
  store/app.ts                 Zustand store and actions
  components/                  viewer, quote workspace, history, settings, wizard
src-tauri/                     Tauri 2 shell (Rust), config, icons, capabilities
public/oauth-callback.html     OAuth popup relay (same-origin postMessage)
```

## Decisions and assumptions

The request was cut off mid-sentence ("A first-run setup wizard for machine, material"). I completed it as: wizard covering business, machine, material and rates, plus the usual quality bar (accessibility, tests, docs). Other judgment calls:

- **Currency**: one currency per workspace. All prices you enter are in that currency and nothing is converted. Each quote stores the currency it was priced in.
- **Shipping** is passed through without markup. Job setup and packaging are marked up like parts.
- **Rush** applies before the minimum order charge, so a rush job below the minimum still pays the minimum.
- **Tier discounts** apply per line based on that line's quantity, not the quote total.
- **FDM plates**: time scales per part, but plate setup is charged per plate, and the number of parts per plate comes from the footprint (70% of the bed). Resin and SLS also share the print time across the plate or bed.
- **Supports** are an envelope estimate times a density. Real slicers use tree or organic supports, so tune `supportDensityPct` per preset.
- **Unit detection** suggests inches for tiny parts but never changes units silently.
- **No refresh tokens** for Drive, to avoid storing long-lived credentials in the browser.
- **Auto-orient** decimates meshes over 150k triangles for the search; the final analysis always uses the full mesh.
- **Quote numbers** are reserved when a quote is first saved, so empty drafts do not burn numbers.
- **3MF** color, material and multi-plate metadata are ignored; all build items are merged into one part.
- **STEP** tessellation uses a bounding-box-relative deflection (fine enough for pricing, not for rendering-grade surfaces).

## Limitations

- The estimator is not a slicer. Expect plus or minus 15 to 30% on time before calibration. Calibrate each machine by comparing a few parts against your slicer and setting the time and material factors (real / estimated).
- The overhang model treats every downward face steeper than the angle as needing support, including small bridges, so it errs on the side of more support.
- Self-intersecting or overlapping shells (two boxes touching, for example) still report as watertight; volume is the sum of the shells.
- Browser storage can be evicted under storage pressure in some browsers. The app requests persistent storage (usually granted for installed PWAs) and export backups regularly.

## Third-party licenses

occt-import-js and OpenCascade are LGPL-2.1. They are loaded as a separate, unmodified, dynamically fetched module and WASM file (`assets/occt-import-js-*.wasm`), which satisfies the LGPL relinking requirement. Everything else is MIT, Apache-2.0 or ISC.
