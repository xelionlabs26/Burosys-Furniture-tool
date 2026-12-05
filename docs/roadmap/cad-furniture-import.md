# Build plan: furniture from the customer's CAD layout (item 7, with 8 and 9)

Status: planned. Blocked on one input from the client: the reference layout saved as DXF (open question Q1 in `README.md`). The `BCOUNT` list (Q2) is useful for checking counts but does not block the work.

Burosys's own CAD blocks are **not needed**. Architects draw with their own block libraries, so a layout rarely contains a Burosys block. Matching works on the size and shape of whatever block the architect used, against the sizes already in `products.ts`.

Read first: `CLAUDE.md`, `src/ingest/files.ts` (`fromDxf`, `collect`), `src/ui/Start.tsx` (`handle`), `src/model/planTools.ts` (`detectedToPlan`), `src/catalog/products.ts`, and `clearance-rules.md` (imported layouts are checked, not blocked).

## 1. What the client asked for

> "The only thing left for us is that it should be able to detect the blocks."

Architects send Burosys **CAD furniture layouts** with the furniture already drawn as blocks. When such a file is uploaded, the planner should:
- find every furniture block;
- place the closest Burosys product by size, where the architect put it;
- produce a **bill of quantities**: how many of each item (item 9).

Start with the 2–3 product types that have 3D models today. If it works for 5 it will work for 50. Files come from AutoCAD, BricsCAD and other CAD programs, in different versions (item 8).

## 2. What the reference drawing shows

The client sent a real furniture layout as a DWG (5 Dec 2026). It is **confidential**: it names the end customer. Never commit it. Keep real drawings in `samples/`, which must be in `.gitignore`.

Findings from decoding its sections (5 Dec 2026):

| Finding | Consequence for the design |
|---|---|
| Format `AC1032` (the "2018" DWG format, still AutoCAD 2025's default) | DWG support means AC1032 first |
| Saved by an **IntelliCAD-family program on the ODA toolkit** (Teigha 21.11), not AutoCAD | Expect non-Autodesk files; test with them |
| Uses **dynamic blocks** (visibility, rotation, stretch and linear parameters) | Block names can be anonymous `*U…`; the real name must be recovered (§4) |
| Some block names are copy-paste names like `A$C0D3D25E8`; others are library names in other languages ("Gruppo-109") | **Names alone are unreliable**: match on size and shape too, and let the user teach the mapping |
| Layers: `FURNITURE`, `MEZZANINE`, `DOOR`, `COLUMN`, `STRUCTURAL`, `STAIRCASE`, `FACADE`, `SERVICE`, `SHAFT`, `HATCH`, `A-DIM`, … | Layer names help as filters but are not a standard (not AIA/NCS) |
| Door blocks: "Door 3'", "W-Glass Door with Floor Spring 3'" | Doors and glass doors can be read exactly from blocks (phase 2), with no AI |
| Room labels are MTEXT with name, size and capacity, e.g. "STRETCH WORKSTATION · 27 PEOPLE · 24'-7" x 29'-8" · (464 SQ.FT)"; cabins, reception, washrooms, server and store rooms are labelled the same way | Free checks: **seats placed per room should equal "N PEOPLE"**; label sizes give the scale |
| Dimensions and labels in **feet and inches** | Units are probably inches; `$INSUNITS` may be 0 ("unitless"). Get the scale right (§5) |
| Notes such as "PASSAGE 3'-8" WIDE", "15" OVERHEAD STORAGE", "FULL HEIGHT STORAGE", "42" TV" | Some storage is drawn as lines plus text, not blocks: report it, don't guess |
| The embedded preview image is empty | Nothing to learn from it |

The same layout as **DXF** (Save As → DXF 2013 or newer) is needed to measure block counts, sizes and units exactly.

## 3. The approach

The work happens in the browser. A DXF is already read there, and reading blocks needs no AI: it is exact, takes well under a second, and costs nothing. Phases:

| Phase | What | Needs |
|---|---|---|
| **1** | DXF: read blocks with our own small reader, classify, size-match, review screen, place, BOQ | The client's layout as DXF |
| **2** | DWG in the browser with `@node-projects/acad-ts` (MIT), after a trial on real files; doors from door blocks | Nitish's OK to add the dependency |
| **3** | PDF and images: the AI reader also returns furniture boxes; user confirms. Uses the waiting-time chat (item 11) | Later |

### Why our own DXF reader, and not `dxf-parser`
`dxf-parser` (used today to draw the DXF):
- drops ATTRIB (block attributes such as a product code);
- drops the BLOCK_RECORD table and all xdata handles, so it **cannot recover dynamic-block names**;
- wrongly treats "frozen in new viewports" as frozen.

The `dxf` package reads more but also has no BLOCK_RECORD. The GPL alternatives (`dxf-json`, `@dxfom/dxf`) are not allowed in a closed-source bundle.

A focused reader is 200–300 lines of TypeScript and gives full control. Later it can replace `dxf-parser` for drawing too.

### Why `acad-ts` for DWG, and what else was ruled out
- **`@node-projects/acad-ts` 3.10:**
  - MIT, a TypeScript port of ACadSharp.
  - Reads DWG AC1009–AC1032 and DXF in the browser, about 267 KB gzipped.
  - Resolves dynamic-block names (`BlockRecord.source`).
  - **Young (Apr 2026) and untested by us.** Phase 2 starts with a trial on real files.
- **ODA File Converter:** its licence forbids service-bureau/SaaS use. ODA membership costs $3,000–7,500 a year.
- **LibreDWG:** GPL-3.
  - In the browser (`@mlightcad/libredwg-web`) it counts as distribution, which puts our licence at risk: no.
  - On a server it is allowed, but native binaries on Vercel are awkward. Keep it as a fallback.
- **Autodesk APS Automation (AutoCAD engine):** runs SAVEAS DXF in Autodesk's cloud for a few cents per file. Prices rose in Dec 2025 (new rate not found). Files leave our systems. It is the paid fallback if `acad-ts` fails on some files.
- **CloudConvert:** possible, but the conversion engine and prices are unclear. Aspose.CAD is commercial ($783+).

Until phase 2 ships, a DWG upload keeps today's message, made clearer: "Please save it as DXF (File → Save As → DXF, 2013 or newer) and upload that. AutoCAD, BricsCAD, ZWCAD and other CAD programs all can."

## 4. DXF facts the reader must get right

From the AutoCAD DXF reference and a real AC1032 dynamic-block sample:

- **INSERT** (block reference):
  - `2` name, `10/20` insertion point (OCS), `41/42/43` scales (negative = mirrored), `50` rotation in degrees (OCS), `8` layer, `5` handle, `330` owner, `67=1` paper space;
  - `210/220/230` extrusion, where (0,0,−1) mirrors: world point (−x, y), angle 180° − rot;
  - `66=1` means ATTRIB entities follow until `SEQEND`;
  - **MINSERT** is an INSERT with `70` columns, `71` rows, `44/45` spacing, laid out in the rotated frame.
- **Transform:** `P_world = OCS→WCS( ins + R(rot) · diag(sx, sy) · (q − base) )`. **Mirrored** when `sx · sy · extrusionZ < 0`.
- **BLOCK:** `2` name, `10/20` **base point**, `70` flags (1 anonymous, 4 xref, 32 resolved xref), `1` xref path. Entities until `ENDBLK`. Nested INSERTs recurse; arrays become a `*U` block containing many INSERTs.
- **Dynamic blocks:** an anonymous `*U` BLOCK_RECORD carries xdata `1001 AcDbBlockRepBTag / 1070 1 / 1005 <handle of the original BLOCK_RECORD>`.
  - That original BLOCK_RECORD's name is the **effective name**.
  - It may also carry `AcDbDynamicBlockTrueName`.
  - For size, use the `*U` block's own geometry: it is the stretched, visible shape.
- **ATTRIB:** `2` tag, `1` value, `70` flag 1 = invisible.
- **Layers:** in LAYER table `70`, bit 1 = frozen (bit 2 only means "frozen in new viewports"); negative `62` = off.
  - Entities on layer `0` inside a block take the INSERT's layer.
  - Skip frozen/off layers and paper space.
- **Xrefs:** an attached xref's geometry is **not in the file**. Tell the user to bind xrefs when blocks are missing.
- **Header:** `$INSUNITS` (0 unitless, 1 in, 2 ft, 4 mm, 5 cm, 6 m), `$LUNITS` (4 = architectural), `$MEASUREMENT` (0 imperial, 1 metric), `$ACADVER`, `$DWGCODEPAGE`.
  - R2007+ DXF is UTF-8.
  - R12 has no BLOCK_RECORD and no dynamic-block links. Ask for 2013+ if a file is R12 and results are poor.
- **MTEXT:** strip formatting (`{\fArial|b0|…;`, `\P` paragraph, `\A1;`, `\pxqc;`, `\T1.1;`, braces) before reading room labels.

## 5. Scale and units (do not skip)

Today `fromDxf` guesses units from the drawing width when `$INSUNITS` is missing: > 2000 → mm, > 200 → cm, else m. **An office drawn in inches is about 400–1,200 units wide, so it would be read as centimetres: about 2.5 times too small.** Infer units in this order and record which one was used:

1. `$INSUNITS` when it is 1, 2, 4, 5 or 6.
2. `$LUNITS = 4` (architectural) or `$MEASUREMENT = 0` → inches.
3. **Dimension entities:** the measured text (or override) against the actual distance between their definition points.
4. **Room labels:** a printed size such as `24'-7" x 21'-8"` against the size of the enclosing room.
5. Today's width heuristic, as a last resort, shown to the user as "please check the scale".

Add tests for each.

## 6. Pipeline

New folder `src/ingest/cad/`; everything is pure TypeScript except where noted, and runs in a **Web Worker** for files over 2 MB.

1. **`dxf.ts`: read.**
   - Tokenise the code/value pairs.
   - Read HEADER, then TABLES (LAYER, BLOCK_RECORD with its handle and BTag xdata), BLOCKS (base point, flags, entities), and ENTITIES (INSERT with following ATTRIBs, TEXT, MTEXT, DIMENSION, and the line work `collect` already draws).
   - Output a `CadModel`:
     ```ts
     interface CadModel {
       units: { metresPerUnit: number; from: 'insunits' | 'lunits' | 'dimensions' | 'labels' | 'guess' };
       layers: Map<string, { frozen: boolean; off: boolean }>;
       blocks: Map<string, { name: string; effectiveName: string; base: [number, number]; anonymous: boolean; xref: boolean; entities: CadEntity[]; box?: { x0: number; y0: number; x1: number; y1: number } }>;
       entities: CadEntity[];   // model space only
     }
     ```
2. **`inserts.ts`: resolve block references.**
   - Walk INSERTs recursively (depth ≤ 4, MINSERT expanded) to world transforms.
   - Each reference becomes a `CadRef`: `{ effectiveName, layer, attribs, sizeLocal: [w, h] (block box × |scale|), centre, angle, mirrored, depth, parentRef }`.
   - Block box = the definition's geometry minus its base point, without TEXT/MTEXT/ATTDEF.
3. **`toPlan`: map to plan coordinates.**
   - `fromDxf` already fixes how CAD coordinates map to plan metres (y flips to z; padding; `x0`, `y0`; unit). Return that mapping as a function with the `PlanImage` (new optional field `cad`), so furniture lands exactly where the rooms do:
     ```
     x = pad·mPerPx + (X − x0)·unit
     z = (H − pad)·mPerPx − (Y − y0)·unit
     ```
   - A CAD direction `(cos θ, sin θ)` becomes the plan direction `(cos θ, −sin θ)`.
4. **`classify.ts`: decide what each reference is.** In order; stop at the first that answers:
   1. **Exclude:** doors and windows (name or layer matching `door|dr\b|win|glaz|glass door`; kept for phase 2), sanitary (`wc|basin|urinal|toilet|sink`), plants, people, vehicles, annotation (title block, north arrow, grid bubbles, section marks), anything under 0.25 m or over 8 m, anything outside every room.
   2. **Attribute:** an ATTRIB tagged `SKU|CODE|PART|ITEM|PRODUCT` whose value matches a product's Burosys code (`BS-ECHO`, …). Products get a `code` field instead of carrying it only in `note`.
   3. **Name dictionary:** `src/catalog/cad-blocks.ts` maps normalised effective names (lower case, separators unified, `xref|` prefix removed) to `{ sku, front: 'x+' | 'x-' | 'y+' | 'y-' }`. It starts empty and is **learnt**: what the user chooses on the review screen is saved (localStorage now, server with item 15) and reused.
   4. **Kind by name, layer and size:** chair (about 0.45–0.75 m square or round), single desk (1.0–2.0 × 0.5–0.9 m), workstation cluster, cabin table (L-shapes and desks with side units), meeting table (> 1.6 m with chairs on both long sides), storage (depth 0.35–0.65 m; low/high from name or text), sofa, side table, other.
   5. **Size match within the kind:** the nearest catalogue product by `|w − pw| + |d − pd|`, also trying the 90°-swapped dimensions.
      - **Exact:** both dimensions within 50 mm.
      - **Close:** both within 200 mm.
      - Otherwise **not matched**.
5. **`clusters.ts`: desks into workstations.** The catalogue sells workstations as multi-seat units (`flexi-linear-2`, `flexi-sharing-4`); architects often draw single desks.
   - Group single desks that touch (≤ 50 mm) and share an orientation (±2°) into a grid of rows and columns.
   - Fill each group greedily with the largest fitting module: 2 × 2 back to back → `flexi-sharing-4`; 1 × 2 in a row → `flexi-linear-2`.
   - Leftover single desks become a **planning piece** at their exact size (the generic product, priced on request) and are listed for the user.
6. **`front.ts`: which way each piece faces.** A product's front (+z) is the seat side. For each block definition, decide its front in the block's own frame, then apply each reference's rotation and mirror. Sources, in order:
   1. the dictionary (`front`);
   2. **chairs:** vote across all references of the block for the side where chair blocks sit within 0.9 m of the desk edge. For cabin tables, the side with one chair is the executive side; two or more chairs is the visitor side;
   3. a wall within 0.3 m behind;
   4. a default of local −y, flagged as a guess.
7. **Chairs:** chair blocks become chair items at their CAD position and angle. A chair at a desk becomes the default task chair; in a meeting room, the meeting-table chair; otherwise the closest chair product. Never add extra chairs automatically.
8. **`labels.ts`: room labels.** Clean the MTEXT and read `NAME`, `w x d` sizes (feet-inches or metres) and `N PEOPLE`. Assign each label to the room it sits in.
   - Use the label to name rooms when the AI reader's name is generic.
   - Add each label's seat count to the import report.
9. **`report.ts`: the bill of quantities.** For every CAD effective name: count, size, matched product and confidence. Per product: quantity. Per room: seats placed against "N PEOPLE". **Validate against the client's `BCOUNT` output** (Q2): counts must match.

## 7. Review screen, then placing

After reading a DXF with furniture, the plan opens with a **"Furniture in your drawing"** panel before placing anything:

- A summary line: "Found 64 pieces: 54 matched, 6 close, 4 not matched." Then the seats-per-room check: "Stretch workstation: 27 seats (label says 27) ✓".
- **The bill of quantities as a table,** grouped by product: picture, name, quantity, CAD names it came from, confidence badge. Each group has a "Use instead…" dropdown listing same-kind products and "Planning piece" / "Skip".
- **"Not matched":** each CAD name with size, count and a thumbnail drawn from its line work, plus the same dropdown. The choice is remembered (the learnt dictionary).
- **"Place N pieces":** one undoable edit.
  - Imported pieces go **where the architect drew them**, even where they collide or break clearance rules. Afterwards the Layout check (`clearance-rules.md`) lists the issues.
  - "Show the drawing under the 3D" stays available to compare.
- The BOQ can be downloaded as CSV. Placed pieces flow into the quotation as usual.

**AI wall reading gets cleaner input:** when `fromDxf` draws the image for the AI reader, leave out furniture references (classified as furniture, or on furniture layers), text and hatches. The reader then sees walls and doors, not desks.

## 8. Bugs to fix first in today's DXF drawing (`collect` in `files.ts`)

The research and a read of the code show `collect()`:
- **ignores the block base point**: every block whose base point is not (0, 0) is drawn in the wrong place;
- ignores extrusion (mirrored blocks), MINSERT grids, frozen/off layers and paper-space entities.

Fix these in step 1. They affect plan reading today, before any furniture work.

## 9. Tests

- **Synthetic fixtures** (committed): `tests/helpers/dxf-writer.ts` writes minimal AC1032-style DXF text (HEADER, LAYER, BLOCK_RECORD, BLOCKS, ENTITIES). `tests/cad.test.ts` checks exact results for:
  1. a plain INSERT, then rotated 30°, 90° and 180°;
  2. a non-zero base point (regression for §8);
  3. a mirrored INSERT by negative X scale, and by extrusion (0,0,−1);
  4. a MINSERT of 2 × 3;
  5. nested: a `*U` array block containing 6 desk INSERTs → 6 references;
  6. a dynamic `*U` block with BTag xdata → effective name "WS-1200x600";
  7. ATTRIB `SKU = BS-ECHO` → `echo`;
  8. a reference on a frozen layer, and one in paper space → ignored;
  9. units: `$INSUNITS` 1, 4 and 6; `$INSUNITS` 0 with `$LUNITS` 4 → inches; 0 with a dimension → inferred;
  10. MTEXT label "STRETCH WORKSTATION\P27 PEOPLE\P24'-7" x 29'-8"" → `{ name, seats: 27, size: [7.49, 9.04] }`;
  11. clustering: four 1200 × 600 desks in 2 × 2 back to back → one `flexi-sharing-4` at the right centre and angle; two in a row → `flexi-linear-2`; three → one linear-2 plus one planning piece;
  12. front from chairs: a desk with chairs on its local −y side → item `r` puts the seat side towards the chairs;
  13. door and sanitary blocks → excluded;
  14. `toPlan` round trip: a block at CAD (X, Y) lands on the plan where the rooms read from the same file put that point.
- **Real files** (not committed, in `samples/`): when present, an integration test reads each file and compares against `samples/<name>.expected.json` (counts from BCOUNT, seats per room).
  - Acceptance on the client's layout: 100% of furniture-layer blocks enumerated, matching BCOUNT.
  - Desks and workstations within 30 mm and 1° of the CAD positions.
  - Seats per room equal the labels.
  - No doors or sanitary placed as furniture.
  - Under 2 s for a 10 MB DXF in the worker.

## 10. Step-by-step for Claude Code

Work on a feature branch. After each step: `npm test`, `npx tsc --noEmit`, commit.

1. **Fix `collect()`** (§8): base point, extrusion, MINSERT, frozen/off layers, paper space. Add tests 1–5 and 8 against the current `dxf-parser` output.
2. **Units** (§5), with test 9. Show the source of the scale in the plan note ("Scale from the drawing units" / "from dimensions" / "from room labels").
3. **`src/ingest/cad/dxf.ts`** reader + `dxf-writer.ts` test helper; tests 6 and 7. Keep `dxf-parser` for drawing until the new reader draws identically, then switch and remove it (ask before removing a dependency).
4. **`inserts.ts`** and the `toPlan` mapping exposed from `fromDxf`; test 14.
5. **`classify.ts`, `clusters.ts`, `front.ts`, `labels.ts`, `report.ts`**, with tests 10–13. Add `code` and `kind` to products, and create `src/catalog/cad-blocks.ts`.
6. **Wire it into `Start.tsx`:** after `fromDxf`, run the CAD pipeline (in a worker for files over 2 MB) **in parallel** with the AI wall reading. Pass the furniture-free image to the AI.
7. **Review screen** (§7) as a panel over the plan editor, ahead of entering the studio; the learnt dictionary; CSV export.
8. **Placing:** bypass collisions, then run the layout check. Check in the app with Playwright on the synthetic fixtures **and** on `samples/` when present. Screenshot 2D and 3D and look at them.
9. **Commit, push, update the status** in `CLAUDE.md` and `README.md`. Merge only when Nitish says "merge".
10. **Phase 2 (ask first):** add `@node-projects/acad-ts`, loaded only for `.dwg` files.
    - Trial it on the reference DWG and at least 10 more client files: AutoCAD, BricsCAD, IntelliCAD.
    - Convert its output to the same `CadModel`.
    - If any file fails, report which, and propose the APS Automation fallback with its cost.
    - Then read door blocks into openings (with swing side, which makes the door clearance rule precise).
11. **Phase 3:** furniture from PDFs and images through the AI reader (boxes + kind), size-matched and confirmed on the same review screen, with the waiting-time chat (item 11) during the longer read.

## 11. Open points
- Does Burosys's own team draw layouts with Burosys CAD blocks? Only then are their block names worth adding to `cad-blocks.ts` for an exact match. It is optional.
- Does the client want CAD chairs kept as drawn, or replaced by Burosys chairs at every desk? Plan: keep as drawn, mapped to Burosys chairs.
- Phase 2 costs: `acad-ts` is free; APS Automation costs cents per file plus an Autodesk account; ODA membership ($3,000+/yr) only if both fail.
