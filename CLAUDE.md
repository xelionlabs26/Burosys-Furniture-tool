# Burosys Space Planner — project memory

Read this first in every session. It records how the app works, the rules we follow, and what is being built next. Keep it current: when a roadmap item changes status or a decision is made, update the table below and the plan file in `docs/roadmap/`.

## What this is

A web app for **Burosys**, an Indian office-furniture maker. A customer uploads an office floor plan (image, PDF, DXF or DWG), sees it in 3D, furnishes it with Burosys products, changes finishes, and downloads an indicative quotation (PDF, INR, GST 18%).

- Live: https://burosys-furniture-tool.vercel.app (Vercel deploys `main` automatically).
- Built by Xelion Labs for Burosys. The client reviews demos; feedback is turned into the roadmap below.
- Stack: React 19 + TypeScript + Vite, three.js for 3D, zustand store, jsPDF for the quotation, two Vercel functions: `api/parse-plan.ts` reads plans with Claude, `api/quotes.ts` saves quotations (designs and leads) in a private Vercel Blob store.
- `README.md` has the full map of folders and the plan-reading pipeline. `docs/ADDING-PRODUCTS.md` is the guide the Burosys team uses to add 3D models.

## Commands

```bash
npm run dev               # http://localhost:5173, also serves /api
npm test                  # node:test unit tests in tests/
npm run build             # tsc --noEmit + vite build (prints model warnings)
npm run compress-models   # pack new/changed GLBs in public/models (meshoptimizer)
npm run thumbs            # catalogue pictures for every model (needs Playwright + Chromium)
npm run style-pics        # the picture of each look, public/styles/<id>.webp (same needs)
```

## Ways of working

- Work on a feature branch. **Merge to `main` only when Nitish says "merge"**: `main` is the live site the client looks at.
- Every change: `npm test` and `npm run build` pass, and the change is checked in the running app (Playwright against `npm run dev`; in dev the page exposes `window.__planner = { engine, store }` for scripted checks, and `window.burosysThumbs()`).
- Ask before adding a new npm dependency. Prefer what is already in `node_modules` (meshoptimizer, three addons, pdfjs-dist, jspdf).
- User-facing text: plain English, short sentences, no jargon. Show clearances in metres and feet, e.g. "1.07 m (3′6″)".
- Do not put client people's names, phone numbers or emails in the repository.
- Real customer drawings are confidential. Keep them in `samples/` (git-ignored) and never commit them; tests that use them skip when the folder is empty.

## Core conventions (get these right)

- **Units are metres** everywhere in the model. Plan axes: **x left→right, z top→bottom** of the drawing; y is up in 3D.
- `Room.rects` are axis-aligned rectangles `[x0, z0, x1, z1]`; a room is their union. Walls are derived (`src/model/walls.ts` `deriveWalls`), never stored. `Opening` = `{ kind, hz, c, u, w }`: `hz` true means the wall runs along x at z = c; `u` is the centre along the wall. Doors have **no swing direction** stored.
- `Item` = `{ id, sku, x, z, r, fin }`; `r` is radians about the vertical axis.
- **A product's front is +z** in its own frame. Chairs face +z. `Product.slots` are `[x, z, rot]` chair places in the desk's frame; a slot at `+d/2 + gap` with rot π is a person sitting on the desk's +z side. The side a person sits on is the **seat side**.
- Footprint flags: `wall` backs onto walls (snaps), `tuck` is a chair (may slide under a `surface`), `surface` is a desk/table, `flat` blocks nothing (rugs).
- Collision and snapping: `src/model/placement.ts` (`blockedBy`, `snapTarget`, `resolveMove`, `freeSpotNear`), oriented-rectangle SAT tests (`src/model/obb.ts`).
- **Planning rules** (clearances): all values in `RULES` in `src/model/rules.ts`. `blockedBy` returns `'rule'` when `World.rules` is on; `openChecks` feeds the Layout check. Seat sides come from a product's `slots` (or `seatSides` when the person sits inside the outline, as on `loop-cabin`), so new products need no code. Rules never move or remove pieces by themselves; Alt overrides one move; the store's `rules` switch turns them off. The UI calls them "planning guidance", never compliance.
- **The catalogue is one file**: `src/catalog/products.ts` (sizes, prices, slots, finish roles). Finish roles must match material names in the GLB.
- 3D models: `public/models/<sku>.glb` (+ optional `<sku>.json` sidecar, e.g. `rotate_deg`). They are compressed, and loaded **only when a piece is picked, hovered, placed or quoted** (`src/three/models.ts`: `ensureModel`, `buildItem`). The catalogue uses ready-made pictures from `public/models/thumbs`, named `<sku>.<hash>.webp`. A model should stay under 1.5 MB after compression; the build warns otherwise.
- Plan reading (image, PDF): file → `src/ingest/files.ts` → `api/parse-plan.ts` (Claude) → `refine.ts` → `detectedToPlan` + `regularize` (`src/model/planTools.ts`) → 2D editor (`src/ui/PlanEditor.tsx`; it shows furniture read-only and has a Measure tool) → 3D studio (`src/ui/Studio.tsx`, `src/three/engine.ts`).
- **CAD reading (DXF, DWG) is all in the browser, no AI**: `src/ingest/cad/` — `dxf.ts` (our own reader), `geom.ts` (block transforms, `flatten`), `plans.ts` (several plans in one file; the user picks one), `furniture.ts` (chairs and loose rectangles → catalogue products), `rooms.ts` (rooms and doors from the wall lines), `labels.ts` (room names). `Start.tsx` uses the CAD rooms when they pass a sanity check and falls back to the AI reader otherwise. The furniture is put into `design.items` before the 2D editor opens, so the first 3D view is furnished.
- CAD rooms (`rooms.ts`): an enclosed space of 2 m² or more is a room; a smaller one (from 0.6 m²) only when a door opens onto it (toilet cubicles). A solid mass inside the office (shaft, ducts, stairs) becomes a closed room named "Service area" so the floor has no holes; one that mostly faces the outside is left out.
- CAD matching is by size and seats against whatever is in the catalogue, so **new products are picked up with no code change**. A shape nothing is close to becomes a hidden "planning piece" at the drawn size (`cad-desk-…`, `cad-table-…`, `cad-round-…`, `cad-store-…`; see `cadProduct` in `products.ts`), priced on request.
- **Bill of quantities**: `findFurniture` also returns `report.boq` (one `BoqLine` per type drawn: kind, drawn size in mm, block name, quantity, seats, products placed) and `report.blocks` (`blockCounts`: top-level block references on the plan, as BCOUNT counts them). `Start.tsx` keeps both in `Design.boq`; `src/quote/boq.ts` has the labels, totals and CSV; `src/ui/BoqDialog.tsx` shows it. It describes the drawing as opened and never changes afterwards.
- DXF comes as text or binary (`parseDxf` takes a string or the file's bytes). **DWG** is told by its first bytes (`dwgVersion`), read by `@node-projects/acad-ts` and handed on as DXF text (`src/ingest/cad/dwg.ts`, `dwgToDxf`), so the same reader does the rest. The library (about 1 MB, 208 KB gzipped) loads only when a DWG is opened. Do not use that library's own DXF reader: it drops "layer off". The version is pinned (3.10.0) because `skipDimensionLinks` reaches into two of its internal methods to avoid a 13 s read; the real-DWG test in `tests/cad.test.ts` guards that. The library finds its classes by class name, so the production build must keep names (`keepNames` in `vite.config.ts`); without it every DWG fails on the live site while dev and the unit tests still pass. After touching the build settings or the library, open a DWG in `npm run preview`.
- Drawing labels (room names can be people's names) never go to the AI reader: it gets a walls-only picture. They leave the browser in one case only: a design saved with a quotation keeps its room names (see Saved quotations).
- **Partitions**: a wall can be built as a glass or gypsum partition. Walls have no identity, so `Plan.partitions` pins each one to its wall by a point on it (`{ hz, c, u, kind, film }`); `deriveWalls` sets `WallSeg.kind`/`film`, `withWallKind` changes it, the shell draws it (`src/three/shell.ts`: `glassRun`, `gypsumRun`, the film is a texture with bands at fixed heights). A partition keeps the wall's thickness for collisions and rules. The selected wall stands at full height in the cut-away view.
- **Cable points**: `Design.points` (`{ id, x, z, wall?, r? }`), placed with `pointSpot` in `src/model/points.ts` (floor on the 5 cm grid, or the face of a wall within 0.3 m; never on glass or across a door), drawn by `src/three/points.ts` as fixed-size red pins that show through furniture. They block nothing and are not in the quotation table.
- **Phones and tablets**: `src/device.ts` has `TOUCH` (the wording says "tap" or "click") and `NARROW`, the media query of the phone layout: the panel sits under the 3D view and a selected piece's card is a sheet over the panel, on phones and upright tablets. The same query text is in `styles.css`, and `tests/device.test.ts` checks they match. A tap on the 3D view never turns into a click, because the piece's card can open under the finger. Check layout changes at 390×844, 768×1024 and 1024×768 with touch.
- Designs live in the browser (localStorage) while the customer works. No accounts yet.
- **A design from outside is never trusted**: the autosave and a saved quotation's link both go through `cleanDesign` (`src/state/clean.ts`). It repairs what an older planner left out (floors, openings, height, finishes) and drops what it cannot use (rooms with no rectangles, retired pieces, names such as "constructor" that every JavaScript object has). Look up our own tables with `Object.hasOwn`, never `in` or a bare index, when the key came from outside. `api/quotes.ts` refuses those names too. If anything still breaks, the error screen in `App.tsx` (`Guard`) offers "Try again" and "Start again" instead of a white page.
- **Looks and the team chat** (items 11 and 12). `src/catalog/styles.ts` is the one file for looks (`STYLES`: floors by room type, wall paint, tops, frames, fabrics), industries (`INDUSTRIES`: label, warm reply, the looks offered, `avoid` for finishes that industry never gets) and `MOTIVES`. `applyStyle` puts a whole design in a look; `finishAt` gives a new piece the look's finishes; a look with several seat fabrics gives each room its own. A piece only takes a finish its product comes in, so models without named materials (FLEXI, storage) keep their colours. `Design.profile` = `{ industry, motive, website, style, skipped }`; it is also kept under its own localStorage key so it outlives "start over", and undo never takes an answer back. The chat (`src/ui/TeamChat.tsx`) is scripted, with no AI: it shows on the start screen once reading takes over 3 s (`Start.tsx`; a visitor in mid-chat gets "Your plan is ready" and opens it when they like), and in the studio from the "Tell us about your team" card; the Finishes tab has the looks as one-click cards. **Never ask about budget.** The website goes to the lead only, never into the saved design. Pictures of the looks are made by `npm run style-pics`; run it again when a look changes.
- **Saved quotations** (`api/quotes.ts`, one self-contained file: it imports nothing of ours). Downloading a quotation needs name, company, city and phone (`src/quote/lead.ts`; the server checks again). It then POSTs the design (without `boq`) and the lead: `designs/<id>.json` holds the design and nothing personal, `leads/<day>-<number>-<x>.json` holds the customer's details. Storage is a **private** Vercel Blob store (`BLOB_STORE_ID` or `BLOB_READ_WRITE_TOKEN`, set by Vercel); with `npm run dev` it is the git-ignored folder `.data/`. The PDF gets a QR code for `/?d=<id>`; `SavedLink` in `App.tsx` opens it and asks before replacing a design already in the browser. If the save fails the PDF is still made, without the code. Leads are read as CSV at `/api/quotes?leads=csv&key=…` and only with env `LEADS_KEY` (12+ characters). Never log or commit lead data.
- **Quotation PDF** (`src/quote/pdf.ts`): 3D picture and 2D layout side by side, item table, totals, notes, then the layout plan on its own last page. The 2D layout is a list of plain shapes in metres from `planDrawing` (`src/quote/plan2d.ts`), painted with `paintPlan`; it is not the 2D editor's canvas. The PDF's built-in font has no ₹, ′ or ″: write INR, ft and in.

## Roadmap (from the client review of 4 Dec 2026)

Full list, decisions and open questions: [`docs/roadmap/README.md`](docs/roadmap/README.md). Build plans are written so a Claude Code session can follow them step by step.

| # | Item | Plan | Status |
|---|---|---|---|
| 7 | Read furniture blocks from the customer's CAD layout and place the closest Burosys products | [cad-furniture-import.md](docs/roadmap/cad-furniture-import.md) | **Phase 1 built and live**: a DXF opens with rooms, doors and furniture already placed. Left to do: review panel |
| 1–4 | Space-planning rules: seat-to-wall, back-to-back, door clearance, aisles | [clearance-rules.md](docs/roadmap/clearance-rules.md) | **Built** (see §12 of the plan): rules in 3D, Layout check, 2D furniture and Measure tool. Left to do: route check for main aisles, zones in 2D |
| 5 | Turn a wall into a glass or gypsum partition | [README, item 5](docs/roadmap/README.md) | **Built**: click a wall in 3D, choose Wall, Glass or Gypsum in the Finishes tab. Glass follows the client's reference picture (black frame, frosted band). Quoted by the running metre, on request |
| 14 | 2D layout and QR code in the quotation PDF | [README, item 14](docs/roadmap/README.md) | **Built**: 2D layout beside the 3D picture and on its own page; a QR code reopens the design. Needs the Blob store set up in Vercel |
| 6 | Cable junction points (red dots), later wire animation | [README, item 6](docs/roadmap/README.md) | **Built**: the Cable point tool drops red points on the floor or on a wall. Left to do: the wire animation |
| 11 | Friendly chat while the plan is read; style suggestions by industry | [later-features.md](docs/roadmap/later-features.md#item-11-waiting-time-chat-and-styles-with-item-12-colours-by-industry) | **Phase 1 built**: scripted chat (industry, reason for the move, website), six looks with pictures, the range while waiting. Left to do: AI replies and website reading (phase 2). No past-project pictures: the chat asks questions only (6 Dec) |
| 12 | Colour suggestions by industry | [later-features.md](docs/roadmap/later-features.md#item-11-waiting-time-chat-and-styles-with-item-12-colours-by-industry) | **Built** with 11: each industry is offered the looks that suit it; legal and finance never get the bright fabrics. The six looks stand as built; no client sign-off needed (6 Dec) |
| 13 | Price tiers A–D and "elevate" swaps | [later-features.md](docs/roadmap/later-features.md#item-13-price-tiers-and-elevate-the-experience) | Later |
| 15 | Saved layouts and quotation versions in a customer profile | [later-features.md](docs/roadmap/later-features.md#item-15-saved-layouts-and-quotation-versions-in-a-customer-profile) | Later. Login is built by Burosys's team inside their main website (6 Dec), not by us |
| 9 | Bill of quantities from the drawing | in the CAD plan | **Built**: table of what is drawn, what was placed, a BCOUNT-style block count, CSV download. The client checks it against their own BCOUNT once they have the demo link |
| 8 | Any CAD format (DWG) | in the CAD plan | **Built**: DWG (R14 to 2018 formats) and DXF (text and binary) open the same way. The client's own DWG reads as the same drawing as their DXF; also trialled on 11 real AutoCAD files. See §12 of the plan for what is untested |
| 16, 17 | Voice control, VR | — | Out of scope for now (6 Dec) |

From the earlier review: lead capture on the quotation is **built** (name, company, city and phone are required; leads download as CSV; left to do: an alert to sales for each new lead). Still open: protecting the plan reader from abuse, analytics.
