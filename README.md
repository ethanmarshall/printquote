# PrintQuote

A 3D print pricing and quoting tool that runs entirely on the client. One codebase ships as:

1. **Web app**: static site, installable PWA, works offline (including STEP import).
2. **Desktop app**: Tauri 2 wrapper for macOS (.dmg) and Windows (.msi and .exe installer), with a native save dialog and a bridge to PrusaSlicer, OrcaSlicer or Bambu Studio on that computer.

It is also served by [EncloSURE](https://github.com/ethanmarshall/encloSURE) at `/quote/`, where every FDM part is sliced on the server with PrusaSlicer (see "Real slicer numbers"). Built with `VITE_HOME_URL` (and `VITE_HOME_LABEL`), the header gets a link back to the site that hosts it. The hosting site can also hand parts over: it puts `{ files: [{ name, data: ArrayBuffer }], at }` in this browser's IndexedDB (database `printquote-handoff`, store `files`) under a one-time id and opens `#handoff=<id>`; PrintQuote imports them into the current quote and deletes the entry (`src/lib/handoff.ts`; entries older than 10 minutes are ignored).

No backend. Quotes, profiles and models live in IndexedDB on the device. Google Drive is optional.

Stack: TypeScript, React 19, Vite 8, Tailwind 4, Zustand, three.js via react-three-fiber, Web Workers, Dexie (IndexedDB), jsPDF, Recharts, occt-import-js (OpenCascade WASM), Tauri 2.

---

## Quick start

Requires Node.js 20.19 or newer (22 LTS recommended).

```bash
npm install
npm run dev          # http://localhost:5173
```

Then drop any file from `samples/` onto the page.

## Scripts

| Script                            | What it does                                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| `npm run dev`                     | Vite dev server with hot reload                                                                  |
| `npm run build`                   | Type-check, then build the static site into `dist/` (with service worker)                        |
| `npm run preview`                 | Serve `dist/` locally to test the production build and PWA                                       |
| `npm test`                        | Vitest unit tests (pricing engine, parsers, mesh analysis, estimator, sample files)              |
| `npm run test:watch`              | Vitest in watch mode                                                                             |
| `npm run typecheck`               | `tsc --noEmit` in strict mode                                                                    |
| `npm run lint` / `lint:fix`       | ESLint (typescript-eslint strict + stylistic, React hooks, React refresh), zero warnings allowed |
| `npm run format` / `format:check` | Prettier                                                                                         |
| `npm run check`                   | Typecheck, lint, format check and tests, as CI runs them                                         |
| `npm run samples`                 | Regenerate the STL files in `samples/` from `src/test/shapes.ts`                                 |
| `npm run icons`                   | Regenerate desktop icons from `public/icon-1024.png`                                             |
| `npm run desktop:dev`             | Run the Tauri desktop app against the dev server                                                 |
| `npm run desktop:build:mac`       | Universal macOS `.dmg`                                                                           |
| `npm run desktop:build:win`       | Windows `.msi` and NSIS `.exe` installer                                                         |

## Sample files

`samples/` holds known shapes used by the tests and handy for trying the app:

| File                                   | Shape                                                                                  | Expected                                                      |
| -------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `cube-20mm.stl`, `cube-20mm-ascii.stl` | 20 mm cube, binary and ASCII                                                           | 8.000 cm³, 24 cm²                                             |
| `sphere-r15mm.stl`                     | r = 15 mm UV sphere (64 x 32)                                                          | within 1% of 14.137 cm³                                       |
| `cylinder-r10-h30mm.stl`               | r = 10, h = 30 mm, 128-sided prism                                                     | 9.421 cm³ (pi r² h = 9.425)                                   |
| `tee-overhang.stl`                     | T with two 15 x 20 mm overhangs at 40 mm; binary file whose header starts with "solid" | 24.000 cm³, about 24 cm³ of support envelope                  |
| `block-2x1x0.5in.stl`                  | 2 x 1 x 0.5 block written in inches                                                    | triggers the inches suggestion; 16.387 cm³ once set to inches |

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
- Overhang area and support volume for a configurable overhang angle (see the estimation model below).
- Lay flat (largest flat face down) and auto-orient (tries 6 axis orientations plus the 8 largest flat faces and picks the least support, rejecting orientations that do not fit the machine).

**Print estimate** (labeled as an estimate everywhere; see "Estimation model and its limits")

- FDM, resin and SLS models with per-machine time and material calibration factors.
- Real slicer numbers for every FDM part, automatically: from a slicing server (web, for example EncloSURE) or from PrusaSlicer, OrcaSlicer or Bambu Studio on this computer (desktop). The estimate shows first and is replaced when the slicer answers; if slicing fails the estimate stays.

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
- The default printer is the **Bambu Lab H3C** (330 x 320 x 325 mm, 240 W average while printing PLA, $2,499 with AMS 3H, 40 mm³/s max flow). Print acceleration is set to 12,000 mm/s² rather than the advertised 25,000 maximum, since the estimator applies it to every move. Tool changes and prime towers for multi-material prints are not modeled; add them through the material waste factor or the machine's time calibration. Existing installs get the H3C added and set as default once on upgrade; delete it in Settings if you don't want it and it stays gone.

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

## Estimation model and its limits

Everything here lives in `src/lib/geometry/analysis.ts` and `src/lib/geometry/estimate.ts`. It is a model of a slicer, not a slicer: it reasons about volumes and areas instead of generating toolpaths, so it is fast (milliseconds once the mesh is analyzed) and runs in the browser, and the What if panel can re-price live.

**Mesh measurements.** Volume and center of mass come from signed tetrahedra against the origin, so they are exact for closed meshes. Faces are classified by normal: `|nz| > 0.5` counts as top or bottom skin (projected area), the rest as wall area. Faces within 0.2 mm of the plate are bed contact.

**Supports.** A face needs support when its normal points down more steeply than the overhang angle (`nz < -sin(angle)`, angle measured from vertical). Each such face is sampled on a sub-triangle grid of about 1 mm (at most 24 x 24 samples). From every sample a ray goes straight down to the first upward-facing surface below (or the plate), found through an XY grid of buckets; the column between them is the support envelope. Samples resting on geometry (within 0.2 mm) do not count, so coincident internal faces are ignored. The envelope is multiplied by the preset's support density.

**FDM.**

- Walls = wall area x perimeters x line width. Skins = projected top area x top layers x layer height, plus the same for the bottom. If the shell exceeds the part volume (thin parts) it is scaled down so the part is printed solid.
- Infill = (volume - shell) x infill % x pattern material factor (lightning uses about 35%).
- Supports = envelope x support density.
- Time per feature = volume / (line width x layer height x effective speed). Effective speed is the configured speed times the quality speed factor, capped by the hotend's volumetric flow limit, then reduced by a trapezoidal acceleration profile over a typical move length (from mesh edge length for walls, from part size for infill). Infill pattern time factors cover direction changes (gyroid 1.25, honeycomb 1.4).
- Plus travel overhead (% of extrusion time) and a fixed layer-change time per layer.
- Parts per plate come from the footprint plus 5 mm spacing over 70% of the bed; they share plate setup, not print time.

**Resin.** Time = bottom layers x (bottom exposure + lift) + other layers x (exposure + lift), shared by all parts that fit on the plate (footprint plus 4 mm spacing over 80% of the plate). Material = (part + support envelope x density) x resin density.

**SLS.** Time per part = volume / sinter rate + (recoat time for the powder stack) / parts per build, where capacity comes from bounding box volume and packing density. Cool-down is counted as machine time (not electricity). Material = part volume x density, with powder refresh in the material's waste factor.

**Calibration.** Each machine has a time factor and a material factor that multiply the estimate. Print a few typical parts, compare against your slicer or the real print, and set factor = real / estimated. The desktop slicer bridge bypasses the model entirely for FDM.

**Known limits.**

- Before calibration, expect FDM times within roughly 15 to 30% of a slicer's for typical parts. Very small parts (dominated by layer changes and cooling minimums), very tall thin parts, and parts with lots of small features are the least accurate.
- Minimum layer time, cooling slowdowns, seams, ironing, brims, rafts, purge towers and multi-material changes are not modeled (put them into waste %, travel overhead or calibration).
- Supports are an envelope, not tree or organic supports, and every steep face is treated as needing support (bridges included). Tune support density per preset.
- Resin hollowing and drain holes are not modeled (parts are solid). Resin plate packing and SLS nesting use bounding boxes.
- Overlapping or touching shells are not merged: their volumes add up, so boolean-union your model if shells intersect.
- Non-watertight meshes still get numbers, but volume (and everything built on it) can be wrong; the app flags this.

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

## Deploying the web build

`npm run build` produces a fully static `dist/`. Upload it to any static host:

- **Netlify / Cloudflare Pages / Vercel**: build command `npm run build`, output directory `dist`. Set the `VITE_GOOGLE_*` variables in the host's environment settings if you use Drive (they are read at build time).
- **GitHub Pages**: build in a workflow and publish `dist/` (for example with `actions/upload-pages-artifact` and `actions/deploy-pages`). The relative base path means a project page such as `https://user.github.io/printquote/` works without changes.
- **S3 / any web server**: copy `dist/` as-is.

Requirements:

- Serve over **HTTPS** (service worker, PWA install, Drive OAuth and `crypto.subtle` all need a secure context; `localhost` is exempt).
- Serve `.wasm` as `application/wasm` (all the hosts above do by default).
- Do not cache `index.html` and `sw.js` for long; every other file in `assets/` is content-hashed and can be cached forever.
- Add your deployed origin to the Google OAuth client if you use Drive (see below).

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
- `slicer_estimate`: writes the oriented part as STL to a temp folder, runs the slicer command line with a 10 minute timeout, reads time and filament from the G-code (or from the G-code inside the sliced 3MF that Bambu Studio and OrcaSlicer write), and deletes the temp folder. Only programs whose file name contains "prusa", "orca", "bambu" or "slicer" run, and the extra options the app passes are checked against a strict pattern. Rust tests cover G-code parsing, 3MF reading, a stand-in slicer program end to end, and (opt-in) a real PrusaSlicer: `PQ_PRUSASLICER=/usr/bin/prusa-slicer cargo test --manifest-path src-tauri/Cargo.toml -- --include-ignored`.

## Real slicer numbers

Every FDM part can be sliced by a real slicer automatically. PrintQuote shows its estimate at once, slices in the background (one part at a time), and swaps in the slicer's print time and filament when it answers. Grams are recomputed from the filament length with the line's material density, so changing material does not need a re-slice. Changing orientation, units, machine, quality, layer height, infill or supports re-slices the part; reopening a quote does not, because each result is stored with the inputs it came from. If slicing fails, the part keeps the estimate and the Part panel shows why, with a Re-slice button.

Two places can do the slicing; per machine you can turn automatic slicing off (Settings, Machines, Slicer).

**Slicing server (web).** Settings, Integrations, Slicing server: an endpoint that takes a binary STL and answers with time and filament. [EncloSURE](https://github.com/ethanmarshall/encloSURE) provides one at `/api/slice` (PrusaSlicer, headless, with speed profiles for printers such as the Bambu Lab H3C) and serves PrintQuote at `/quote/`, so it works from any browser with nothing installed. Each machine can pick the server's printer profile (the H3C template uses `bambu-h3c`); otherwise the server uses PrusaSlicer's default speeds with the machine's bed size. The request is `POST {endpoint}?printer=&bed=WxD&height=&material=&layer=&infill=&supports=0|1&perimeters=` with the STL as the body; `GET {endpoint}/info` lists the printers and materials. Parts are sliced in a temporary folder and not kept. A server on another origin needs CORS; EncloSURE serves both from one origin, so it does not.

**Slicer on this computer (desktop app).** Settings, Machines, Slicer: choose PrusaSlicer, OrcaSlicer or Bambu Studio and its program. The line's layer height, infill and supports are passed as command-line overrides (`--layer-height=…` style for PrusaSlicer, `--layer_height …` style for OrcaSlicer and Bambu Studio). If the slicer rejects them, PrintQuote slices again with the profile's own settings and marks the result "profile settings".

- PrusaSlicer: program (macOS `/Applications/PrusaSlicer.app/Contents/MacOS/PrusaSlicer`, Windows `prusa-slicer-console.exe`) and optionally a config `.ini` from File, Export, Export Config. Tested here against PrusaSlicer's command line.
- Bambu Studio and OrcaSlicer: program, and the printer, process and filament presets as `machine.json;process.json;filament.json`. These must be complete presets: the ones shipped inside the apps "inherit" from others and the command line will not resolve that. EncloSURE's print folder script (`slice_with_bambu_studio.py`) shows one way to flatten them. These two were tested with a stand-in program only (no real Bambu Studio or OrcaSlicer ran in the build environment), so check the first slice against the app.

How close is the estimate? On a Bambu Lab H3C profile, PrusaSlicer's numbers (via EncloSURE) against PrintQuote's estimate for the sample parts: tee 44 min vs 23 min, 20 mm cube 11 min vs 6 min, sphere 19 min vs 12 min. Small parts spend much of their time on minimum layer times and slowdowns the estimate does not model, so with no slicer available, raise the machine's time factor (about 1.7 for parts like these).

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
printquote/
├── .github/
│   └── workflows/
│       ├── ci.yml
│       └── desktop-release.yml
├── public/
│   ├── favicon.svg
│   ├── icon-1024.png
│   ├── icon-192.png
│   ├── icon-512.png
│   └── oauth-callback.html
├── samples/
│   ├── block-2x1x0.5in.stl
│   ├── cube-20mm-ascii.stl
│   ├── cube-20mm.stl
│   ├── cylinder-r10-h30mm.stl
│   ├── sphere-r15mm.stl
│   └── tee-overhang.stl
├── scripts/
│   └── generate-samples.ts
├── src/
│   ├── components/
│   │   ├── common/
│   │   │   ├── cx.ts
│   │   │   ├── Icon.tsx
│   │   │   ├── Toasts.tsx
│   │   │   └── ui.tsx
│   │   ├── history/
│   │   │   └── QuoteHistory.tsx
│   │   ├── quote/
│   │   │   ├── CostBreakdown.tsx
│   │   │   ├── ImportPanel.tsx
│   │   │   ├── LineEditor.tsx
│   │   │   ├── PartsList.tsx
│   │   │   ├── QuotePanel.tsx
│   │   │   ├── WhatIf.tsx
│   │   │   └── Workspace.tsx
│   │   ├── settings/
│   │   │   ├── forms.tsx
│   │   │   ├── ProfileEditors.tsx
│   │   │   └── SettingsView.tsx
│   │   ├── viewer/
│   │   │   └── Viewer.tsx
│   │   └── wizard/
│   │       └── SetupWizard.tsx
│   ├── hooks/
│   │   ├── useQuote.ts
│   │   └── useQuoteExports.ts
│   ├── lib/
│   │   ├── drive/
│   │   │   └── google.ts
│   │   ├── export/
│   │   │   ├── data.ts
│   │   │   └── pdf.ts
│   │   ├── geometry/
│   │   │   ├── parsers/
│   │   │   │   ├── index.ts
│   │   │   │   ├── obj.ts
│   │   │   │   ├── occt.d.ts
│   │   │   │   ├── step.ts
│   │   │   │   ├── stl.ts
│   │   │   │   ├── threemf.ts
│   │   │   │   └── types.ts
│   │   │   ├── analysis.ts
│   │   │   ├── estimate.ts
│   │   │   ├── geometry.test.ts
│   │   │   ├── math.ts
│   │   │   └── shapes.test.ts
│   │   ├── platform/
│   │   │   └── index.ts
│   │   ├── pricing/
│   │   │   ├── engine.test.ts
│   │   │   ├── engine.ts
│   │   │   └── quote.ts
│   │   ├── currencies.ts
│   │   ├── db.ts
│   │   ├── defaults.ts
│   │   ├── files.ts
│   │   ├── images.ts
│   │   └── thumbnail.ts
│   ├── store/
│   │   └── app.ts
│   ├── test/
│   │   ├── fixtures.ts
│   │   └── shapes.ts
│   ├── workers/
│   │   ├── client.ts
│   │   ├── geometry.worker.ts
│   │   └── protocol.ts
│   ├── App.tsx
│   ├── index.css
│   ├── main.tsx
│   └── types.ts
├── src-tauri/
│   ├── capabilities/
│   │   └── default.json
│   ├── src/
│   │   ├── lib.rs
│   │   ├── main.rs
│   │   └── slicer.rs
│   ├── build.rs
│   ├── Cargo.lock
│   ├── Cargo.toml
│   ├── icons/                  (generated by `npm run icons`)
│   └── tauri.conf.json
├── .editorconfig
├── .env.example
├── .gitignore
├── .prettierignore
├── .prettierrc.json
├── eslint.config.js
├── index.html
├── package-lock.json
├── package.json
├── README.md
├── tsconfig.json
└── vite.config.ts
```

Where things are:

- `src/lib/pricing/engine.ts`: pure pricing functions. `src/lib/pricing/quote.ts` joins lines, profiles and the estimator.
- `src/lib/geometry/`: parsers, analysis, orientation and the estimator. Pure TypeScript, run inside `src/workers/geometry.worker.ts` through a small worker pool (`src/workers/client.ts`).
- `src/store/app.ts`: Zustand store with all actions (import, analyze, orient, autosave, profiles).
- `src/components/`: React UI. `quote/` is the main workspace, `settings/` the profile editors, `viewer/` the react-three-fiber scene.
- `src/test/`: fixtures and the procedural shapes shared by the tests and `scripts/generate-samples.ts`.
- `src-tauri/`: the desktop shell (Rust): native save dialog, slicer bridge, config and capabilities.

## Engineering

- TypeScript `strict` with `noUnusedLocals`, `noUnusedParameters` and `noFallthroughCasesInSwitch`.
- ESLint flat config (`eslint.config.js`): typescript-eslint strict and stylistic, React hooks (including the React Compiler rules), React refresh, Prettier-compatible. `npm run lint` fails on any warning.
- Prettier (`.prettierrc.json`), EditorConfig.
- 49 Vitest tests: pricing math (rates, tiers, markup vs margin, failure buffer, rush, minimum, tax, shipping), parsers (binary/ASCII STL, OBJ, 3MF with components and units), analysis against a cube, UV sphere, cylinder and T shape with analytic volumes, areas, centers of mass and support envelopes, validation (open, non-manifold, inverted, zero volume, scale), orientation, the estimator's behavior,, the committed sample files, and IndexedDB seeding and cleanup (via fake-indexeddb). Rust tests cover G-code parsing.
- CI (`.github/workflows/ci.yml`) runs typecheck, tests and build, plus the Rust tests.

## Decisions and assumptions

Judgment calls where the brief left room:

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

- See "Estimation model and its limits" for the estimator.
- Browser storage can be evicted under storage pressure in some browsers. The app requests persistent storage (usually granted for installed PWAs) and export backups regularly.

## Third-party licenses

occt-import-js and OpenCascade are LGPL-2.1. They are loaded as a separate, unmodified, dynamically fetched module and WASM file (`assets/occt-import-js-*.wasm`), which satisfies the LGPL relinking requirement. Everything else is MIT, Apache-2.0 or ISC.
