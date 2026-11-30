# Burosys Space Planner

A web tool for Burosys customers: upload an office floor plan, see it as a 3D model, furnish it with Burosys pieces, and download an indicative quotation.

1. **Plan** — upload a JPG, PNG, PDF or DXF. An AI reader proposes rooms, walls, doors and the scale; the customer checks and corrects it in a 2D editor. They can also trace over the drawing by hand or draw from scratch.
2. **Furnish** — the plan becomes a 3D model with cut-away walls. Pick a piece, click to place it, drag to move, snap to walls and to neighbouring pieces, choose finishes, add chairs to a desk or table in one click.
3. **Quote** — an itemised list with GST, a PDF download, and an email to the sales team with the PDF and the layout attached.

The design reference was [Roomtone](https://madebysourasith-sudo.github.io/roomtone/); see [`docs/roomtone-reverse-engineering.md`](docs/roomtone-reverse-engineering.md) for what was learned from it. No Roomtone code is used.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173 — also serves the /api functions
npm test           # unit tests for the plan model, placement and scaling
npm run build      # type-check and production build
```

Node 22 or newer.

## Configuration

Copy `.env.example` to `.env.local` for local work; on Vercel set the same names under Project → Settings → Environment Variables.

| Variable | Needed for | Without it |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | AI plan reading (`api/parse-plan.ts`) | Uploads open as a tracing background and the customer draws the rooms |
| `RESEND_API_KEY`, `SALES_EMAIL`, `LEAD_FROM_EMAIL` | Emailing each quotation request to sales (`api/lead.ts`) | The PDF still downloads; the customer is asked to email it themselves |
| `ANTHROPIC_WORKSPACE_ID` (optional) | Only when the API key is organisation-level rather than created inside a workspace; set it to the workspace ID (`wrkspc_…`) | Such a key is rejected with "not scoped to a workspace" |
| `PLAN_MODEL` (optional) | A different Claude model for plan reading | `claude-opus-5-5` |
| `PLAN_EFFORT` (optional) | `low`, `medium` (default) or `high` reading effort | — |

`LEAD_FROM_EMAIL` must be on a domain verified in Resend. `SALES_EMAIL` may be a comma-separated list.

## Deploy

The repository is a Vite app plus two Vercel functions in `api/`. Import it in Vercel, add the environment variables, deploy. `vercel.json` sets the function time limits (60 s for plan reading).

Both endpoints have a small per-instance rate limit. Before pointing real traffic at the site, add a proper limit (Vercel Firewall or a shared store) so the plan reader cannot be used to run up API costs.

## Where things live

| Path | What |
| --- | --- |
| `src/catalog/products.ts` | **The catalogue**: names, prices, sizes, finish options. The one file to edit for product changes. |
| `src/catalog/builders.ts` | Code-built stand-in 3D models |
| `src/catalog/finishes.ts` | Laminates, fabrics, floors, paints |
| `src/model/` | Plan data, wall derivation, clean-up of detected plans, placement and collision rules |
| `src/three/` | 3D engine: floors and walls, lighting, camera, picking, thumbnails |
| `src/ingest/files.ts` | Image, PDF and DXF readers |
| `src/ui/` | Start screen, 2D plan editor, 3D studio, quotation dialog |
| `src/quote/` | Quotation maths and PDF |
| `api/` | Plan reader (Claude) and lead email (Resend) |

## Catalogue: what is real and what is a placeholder

- **Names and prices** of the 35 priced pieces were read from burosys.com/quick-office on 30 Nov 2026 ("indicative, before taxes and delivery"). Pieces the site lists as "On request", and generic planning pieces that are not on the site (bench workstations, desks, storage, reception counter, phone booth), show **On request** and are left out of the totals.
- **Sizes** are typical values. The site publishes no dimensions. Replace `w`, `d`, `h` in `products.ts` with the real ones; footprints, collisions and seat positions follow.
- **3D models** are representative stand-ins built from boxes and cylinders, not the actual product shapes.

### Swapping in real models

1. Export the product as `.glb`, in metres, standing on the floor, front facing +Z.
2. Save it as `public/models/<sku>.glb` (the `sku` from `products.ts`).
3. Add the sku to `public/models/manifest.json`: `{ "models": ["austin-hb"] }`.

The model replaces the stand-in automatically and is scaled to the catalogue footprint. To let the finish picker recolour a part, name that part's material after the finish role (`top`, `seat`, `back`, `frame`, …).

## How an uploaded plan is read

1. The AI reader (`api/parse-plan.ts`) returns rooms as rectangles, doors, windows, open-plan boundaries and any room sizes printed on the drawing.
2. `src/ingest/refine.ts` then corrects that reading against the drawing itself: it finds the thick wall strokes in the image and moves every room edge onto the centre of the nearest wall, and it takes the scale from the printed room sizes when there are any.
3. `regularize` in `src/model/planTools.ts` aligns edges, removes overlaps between rooms, and turns enclosed floor that no room claimed into a corridor (or adds it to a neighbour when it is only a sliver).
4. The customer sees the result over their drawing in the 2D editor and corrects what is left.

Step 2 is skipped for DXF files, whose line work is thin and whose scale is already exact. `PLAN_EFFORT=high` makes the reader more careful and slower; keep an eye on the 60-second function limit.

## Known limits

- Walls are horizontal or vertical. Angled and curved walls are approximated by rectangles.
- One storey per plan. PDFs use page 1.
- DWG is not read; customers are told to save as DXF or PDF.
- A DXF is drawn to an image for the AI reader; its real units set the scale. Wall geometry is not taken from CAD layers directly.
- Designs are saved in the browser only (local storage). There are no accounts or shareable links.
- Finish choices do not change the price.
- The AI plan reader has not been exercised against real plans yet: it needs an API key, and should be tuned on a set of typical Burosys customer drawings before launch.
