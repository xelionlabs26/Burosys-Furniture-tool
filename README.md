# Burosys Space Planner

A web tool for Burosys customers: upload an office floor plan, see it as a 3D model, furnish it with Burosys pieces, and download an indicative quotation.

1. **Plan** — upload a JPG, PNG, PDF, DXF or DWG. An AI reader proposes rooms, walls, doors and the scale; the customer checks and corrects it in a 2D editor. A CAD drawing that reads cleanly skips that and opens in 3D. A DXF or DWG is read directly instead: its rooms, doors and furniture come straight from the drawing, and the furniture is matched to Burosys products and already placed. They can also trace over the drawing by hand or draw from scratch.
2. **Furnish** — the plan becomes a 3D model with cut-away walls. Pick a piece, click to place it, drag to move, snap to walls and to neighbouring pieces, choose finishes, add chairs to a desk or table in one click.
3. **Quote** — an itemised list with GST, downloaded as a PDF quotation with the layout in 3D and 2D. The customer gives a name, company, city and phone number; these and the design are saved with Burosys, and a QR code on the PDF opens the design again.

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
| `ANTHROPIC_WORKSPACE_ID` (optional) | Only when the API key is organisation-level rather than created inside a workspace; set it to the workspace ID (`wrkspc_…`) | Such a key is rejected with "not scoped to a workspace" |
| `PLAN_MODEL` (optional) | A different Claude model for plan reading | `claude-opus-5-5` |
| `PLAN_EFFORT` (optional) | `low`, `medium` (default) or `high` reading effort | — |
| `ALLOWED_ORIGINS` (optional) | Other sites allowed to send plans to the plan reader, comma-separated, e.g. `https://www.burosys.com` when the planner is embedded there | Only pages of the planner's own address can use them |
| `PLAN_MAX_PER_HOUR` (optional) | The most calls one server instance makes to the plan reader in an hour (120). A picture or PDF plan is two calls: rooms, and furniture | — |
| A **private** Vercel Blob store connected to the project (Vercel adds `BLOB_STORE_ID` or `BLOB_READ_WRITE_TOKEN` itself) | Saving quotations: the design behind each one, and the customer's details (`api/quotes.ts`) | The quotation still downloads, with no QR code, and no lead is recorded |
| `LEADS_KEY` | Reading the list of leads; any text of 12 characters or more, kept secret | The list of leads cannot be read at all |
| `RESEND_API_KEY`, `LEADS_ALERT_TO`, `LEADS_ALERT_FROM` | An email to sales for each new lead (Resend; the sender must be on a domain verified there) | No email; leads are still saved |

## Deploy

The repository is a Vite app plus two Vercel functions in `api/` (the plan reader and saved quotations). Import it in Vercel, add the environment variables, deploy. `vercel.json` sets the function time limits (60 s for plan reading).

**Saved quotations.** In Vercel: Storage → Create → Blob, choose **Private**, and connect it to the project (Production and Preview). Add `LEADS_KEY` under Environment Variables, then redeploy. The sales team downloads every lead as a spreadsheet from `/api/quotes?leads=csv&key=<LEADS_KEY>`: one row per quotation with the customer's details, the total, the items and a link that opens the design. In development (`npm run dev`) the same files are written to the folder `.data/` instead.

Both endpoints have a small per-instance rate limit. Before pointing real traffic at the site, add a proper limit (Vercel Firewall or a shared store) so the plan reader cannot be used to run up API costs.

## Where things live

| Path | What |
| --- | --- |
| `src/catalog/products.ts` | **The catalogue**: names, prices, sizes, finish options. The one file to edit for product changes. |
| `src/catalog/builders.ts` | Code-built stand-in 3D models |
| `src/catalog/finishes.ts` | Laminates, fabrics, floors, paints |
| `src/model/` | Plan data, wall derivation, clean-up of detected plans, placement and collision rules, the planning rules (`rules.ts`: space behind seats, between back-to-back rows, at doors and in walkways), partitions (a wall built in glass or gypsum) and cable points (`points.ts`) |
| `src/three/` | 3D engine: floors and walls, lighting, camera, picking, thumbnails, walkthrough (`walkthrough.ts`), product models (`models.ts`), their lighter copies (`lite.ts`, `simplify.ts`) and drawing all copies of a piece together (`crowd.ts`), the soft-focus and colour-grade pass (`post.ts`) |
| `src/ingest/files.ts` | Image, PDF and DXF readers |
| `src/ingest/cad/` | The CAD reader: DXF parsing (text and binary), DWG through `dwg.ts`, block transforms, the vocabulary that tells what each layer and block is (`classify.ts`), finding the plans in a file, furniture matching and the bill of quantities, rooms and doors from wall lines, room labels `frame.ts` finds the scale and direction, `wallLines.ts` tells walls on unnamed layers from tiles and dimensions, `linework.ts` reads exploded furniture. |
| `src/catalog/styles.ts`, `src/ui/TeamChat.tsx` | Design styles (sets of finishes; called looks in the code), which industry is offered which, and the short chat that asks about the visitor's team while a plan is read. Pictures of the styles: `npm run style-pics` |
| `src/state/furnish.ts` | "Furnish this office for me": every empty room furnished in a design style by our own planning rules, checked by the Layout check |
| `src/model/settle.ts` | Drawn furniture that stands in a wall, outside the rooms or deep in another piece: moved, turned, or handed back to be shown at its drawn size (`openDrawn` in `src/state/drawn.ts`) |
| `src/quote/boq.ts`, `src/ui/BoqDialog.tsx` | The bill of quantities of a CAD layout: table, totals and CSV download |
| `src/state/next.ts` | The one next step offered on the 3D view, and whether a CAD drawing opens straight in 3D |
| `src/ui/` | Start screen, 2D plan editor, 3D studio, quotation dialog |
| `src/quote/` | Quotation maths and PDF; `plan2d.ts` draws the 2D layout, `qr.ts` the QR code, `lead.ts` checks the customer's details, `saved.ts` saves and reopens a design |
| `api/` | Plan reader (Claude, `parse-plan.ts`) and saved quotations (`quotes.ts`: designs and leads in a private Vercel Blob store) |
| `public/brand/` | The Burosys wordmark, taken from burosys.com. Colours are the site's office palette, set at the top of `src/ui/styles.css`. |

## Catalogue

The catalogue is the Burosys test package (sheet "Test Package for Nitish", December 2026): 12 products with their Burosys SKU, size and price, in `src/catalog/products.ts`. Workstation prices in the sheet are per user; the planner sells the whole cluster, so its price is users × the per-user price.

Each product shows its real model from `public/models/<code>.glb` when there is one, and otherwise a code-built stand-in of the right size.

### Real product models

Drop `.glb` files into `public/models/`. Each is picked up automatically when the site is built (the build lists the folder into `models/manifest.json`):

- named after a catalogue sku (`echo.glb`), a model replaces that product's stand-in;
- under any other name, it adds a new product, described by an optional `.json` of the same name (name, category, price, size, finish options).

Models are turned, stood on the floor, centred and scaled to the product's footprint; units are detected. The step-by-step guide for the Burosys team, with every product code and finish code, is [`docs/ADDING-PRODUCTS.md`](docs/ADDING-PRODUCTS.md).

## How an uploaded plan is read

1. The AI reader (`api/parse-plan.ts`) returns rooms as rectangles, doors, windows, open-plan boundaries and any room sizes printed on the drawing.
2. `src/ingest/refine.ts` then corrects that reading against the drawing itself: it finds the thick wall strokes in the image and moves every room edge onto the centre of the nearest wall, and it takes the scale from the printed room sizes when there are any.
3. `regularize` in `src/model/planTools.ts` aligns edges, removes overlaps between rooms, and turns enclosed floor that no room claimed into a corridor (or adds it to a neighbour when it is only a sliver). Rooms read from a CAD file go through `tidyCad` instead, which moves an edge only by the wall it stands at.
4. The customer sees the result over their drawing in the 2D editor and corrects what is left.

At the same time a second call (`task: 'furniture'`) reads the desks, tables, storage and sofas, each as an outline with the number of people along each side. `src/ingest/imageFurniture.ts` turns that into the same shapes the CAD import finds, and `placeShapes` (`src/ingest/place.ts`) picks the closest Burosys products, so a picture plan opens furnished like a DXF. If the furniture call fails or takes over 90 s from the start, the plan opens with its rooms and a note says the furniture could not be read. `node tools/eval-furniture.mjs` measures how well the furniture is read, against the CAD import of the same layout (paid calls with `--go`).

Step 2 is skipped for DXF files, whose line work is thin and whose scale is already exact. `PLAN_EFFORT=high` makes the reader more careful and slower; keep an eye on the 60-second function limit.

## Known limits

- Walls are horizontal or vertical. Angled and curved walls are approximated by rectangles.
- One storey per plan. PDFs use page 1.
- DWG is read in the browser by `@node-projects/acad-ts` (MIT), loaded only when a DWG is opened, and handed to our DXF reader as DXF text (`src/ingest/cad/dwg.ts`). A DWG is recognised by its content, so a wrongly named file still opens. A DWG that cannot be read gets a plain message asking for a DXF or PDF. Text and binary DXF are both read.
- A DXF is read in the browser (`src/ingest/cad/`). Each layer and block is first sorted by its name (wall, door, furniture, decor, fittings, services, notes). Rooms and doors come from its wall lines only, when they close into rooms; otherwise a walls-only picture goes to the AI reader. Its real units set the scale.
- Furniture in a DXF is matched to the catalogue by size and seats. Where the drawing seats people closer than our workstation sizes allow, fewer seats are placed and the difference is reported. Shapes with no close product are shown at the drawn size and priced on request.
- A DXF with furniture also gives a **bill of quantities** ("Bill of quantities from your drawing" in the 2D editor, and at the top of the BOQ tab in 3D): each type drawn, its size, how many, the seats at each, and the Burosys product placed, plus a block count as AutoCAD's BCOUNT gives it. It can be downloaded as CSV. It is a count of the drawing as opened; the quotation counts what is on the plan now.
- A file with several plans: the customer picks one. Furniture is not shown in the 2D editor yet (the drawing underneath shows it).
- A design is kept in the browser (local storage) while the customer works. A copy is saved on the server only when a quotation is downloaded; the link to it is in the QR code on the PDF. Opening the link gives a copy to work on: later changes stay in that browser until the next quotation. There are no accounts yet, and anyone who has a link can open that design (it holds the layout and room names, never the customer's details).
- Finish choices do not change the price.
- The AI plan reader has not been exercised against real plans yet: it needs an API key, and should be tuned on a set of typical Burosys customer drawings before launch. The same goes for the furniture it reads from pictures.
