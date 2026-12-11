# Build plan: furniture from the customer's CAD layout (item 7, with 8 and 9)

Status: **phase 1 built and merged on 5 Dec 2026**. Phase 3 (furniture from PDFs and pictures, `furniture-from-images.md`) built 8 Dec 2026; it shares the placing step, now `placeShapes` in `src/ingest/place.ts`. The client's layout arrived as DXF on 5 Dec 2026; §2 holds what it shows.

**What is built.** Uploading a DXF opens the plan with rooms, doors, room names and furniture read from the drawing, with no AI call; "Build 3D view" shows the office already furnished. On the client's reference layout: main floor 16 rooms, 23 doors, 121 pieces with all 84 drawn chairs (5 rows drawn tighter than FLEXI's 1200 mm per user are kept at the drawn size, see Q10); mezzanine 6 rooms, 4 doors, 82 pieces (53 of 55 chairs). Code: `src/ingest/cad/`; tests: `tests/cad.test.ts` (synthetic drawings written by `tests/helpers/dxf.ts`, plus real files from `samples/` when present).

**How it differs from the plan below.**
- Rooms and doors are read from the wall lines (`rooms.ts`) rather than by the AI reader, which stays as the fallback. The outside is "what a 1.6 m wide probe can reach from the edge of the drawing", so windows and entrances do not drain the floor. An enclosed space of 2 m² or more is a room. A smaller one (down to 0.6 m²) is a room only when a door opens onto it: that keeps toilet cubicles and small stores, and still leaves out column casings and gaps between lines. What is left inside the building as a solid mass (a crossed-out service shaft, a row of ducts, stairs drawn as a block of lines) becomes a closed room named "Service area" (type utility) when it is 1.5 m² or more and has rooms on about half of its sides or more, so the floor has no holes. A mass that mostly faces the outside, such as a lift core beside the office, is left out.
- There is no review panel yet (§7): pieces are placed straight away and a note above the 2D editor says what was found, how many seats did not fit, and how many pieces are at the drawn size.
- No Web Worker: the client's 5.4 MB file reads in about a second.
- `cad-blocks.ts` (block-name synonyms) was not needed: chairs are recognised by size and by the desks they face.

**Added 5 Dec 2026 (items 8 and 9).** The bill of quantities (§6 step 12, §7): `report.boq` and `report.blocks` from `findFurniture`, shown by `BoqDialog` with a CSV download. On the reference layout: main floor 27 lines (84 chairs of one block, 71 placed) and 16 shapes nothing was placed for; 134 top-level block references of 16 blocks. The chair count (84) is higher than the top-level count of that block (76) because some chairs sit inside group blocks; BCOUNT reports the 76. Binary DXF is read by `pairsOfBinary` in `dxf.ts` (tested against our own writer, not yet against a file saved by a CAD program).

**Still to do.** The review panel with "use instead" swaps (§7); furniture in the 2D editor (shared with items 4 and 14); zigzag-hatched storage with no note; a void or double-height area on a mezzanine reads as a room (delete it in the 2D editor); a bill of quantities per room; door blocks read with their swing side. The `dxf-parser` package is no longer used and was removed.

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

The client sent a real furniture layout, first as DWG and then as DXF (5 Dec 2026). It is **confidential**: it names the end customer, and its cabin labels carry staff names. Never commit it. Keep real drawings in `samples/`, which is git-ignored. Never send its text labels to a server or to the AI reader.

Measured from the DXF. Sizes are converted from the drawing's inches.

**The most important finding: the desks are not blocks.** Only the chairs are. The client's request was "detect the blocks", but in this drawing block detection alone finds chairs, doors, plants and toilets. Every desk, table and storage unit is a plain rectangle on the furniture layer. The import must read both (§6).

| Finding | Number | Consequence for the design |
|---|---|---|
| Format | DXF 2004 (`AC1018`), Windows-1252 text | Dynamic-block links do not survive this format. Decode by `$DWGCODEPAGE` when the file is older than 2007 |
| Units | `$INSUNITS` 1 (inches), `$LUNITS` 4, `$MEASUREMENT` 0 | Units are stated here. Keep the other fall-backs of §5 for files that do not state them |
| **Two plans in one file** | Main floor and mezzanine, one above the other, each about 28 × 18 m | Find each plan (§6 step 2) and let the user choose. The app holds one plan per design |
| Stray geometry far away | The drawing's extents are 1,680 × 780 m; `$EXTMAX` says 126 million | Today's `fromDxf` fits everything, so the office becomes a speck. Never trust `$EXTMIN/$EXTMAX` |
| Entities | 12,496 in model space: 10,603 lines (9,048 are hatch lines exploded onto a hatch layer), 1,188 polylines, 281 hatches, 206 block references, 158 texts, 29 dimensions | Leave hatch layers out of the wall image and the furniture pass |
| Block definitions | 51: 2 chairs, 5 doors, 1 sofa, 1 plant, 2 sanitary, 1 floor trap, 1 shaft, 4 anonymous groups (`*U`), 29 dimension blocks (`*D`) | Skip `*D` blocks. Expand `*U` groups |
| **Chairs are blocks** | 139 seats: 107 + 8 nested task chairs (0.67 × 0.91 m, drawn with a person), 24 small chairs (0.47 × 0.53 m) | Chairs are the reliable signal for seats and for which side of a desk people sit |
| **Desks, tables and storage are loose shapes** | 401 polylines and 30 lines on the furniture layer; 232 are clean rectangles | Read rectangles on furniture layers and classify them by size, nearby chairs and notes (§6 step 5) |
| Desk rectangles | 610 mm deep runs, 1.14–3.56 m long (2,007 and 2,692 mm are the most common); cabin tables about 2.0 × 0.76 m with a side return; one 12-seat conference table | One rectangle is a whole row of seats, not one desk |
| **Seat spacing** | 0.81–0.91 m per person along a row | Burosys FLEXI is 1200 × 600 mm per user (answered, Q10). Placing it at that size gives fewer seats than drawn |
| Half the chairs are mirrored | 54 of 107 have a negative X scale | Mirroring must be handled; it also flips the turning direction |
| Chairs are tilted for looks | ±2.2° off the desk direction | Snap a chair's angle to its desk when within 5° |
| Block base points | All (0, 0), with the geometry up to 840 m away from it | The insertion point says nothing. Always use the centre of the transformed geometry |
| Block scales | 1.257, 0.632, 0.389 … and 0.03937 for blocks drawn in mm | Never assume scale 1. Size = geometry box × scale |
| Curves in blocks | Chairs use ellipse arcs and splines | Take bounds from the real curve. Control points gave 1.97 m for a 0.47 m chair |
| Small accessories | 68 monitors as 0.46 × 0.03 m rectangles tilted 6°, plus keyboards | Ignore shapes under 0.25 m on their short side when they sit on a desk |
| Furniture notes | "FULL HEIGHT STORAGE", "LOW HT CABINET", "15" OVERHEAD STORAGE", "HANGING STORAGE", "42" TV", "BENCH" on two furniture-text layers | A note names the rectangle it sits on |
| Room labels | 35, as `NAME | 24'-7" x 21'-8" | (486 SQ.FT)`, three with "27 PEOPLE", "27 PEOPLE", "(22 PEOPLE)". Lines break with `\P` or `^J` | Free checks: seats per room against the label; label sizes confirm the scale |
| Passages | Labelled "PASSAGE 3' WIDE" and "3'-8" WIDE" | The architect's walkways are 0.91–1.12 m, in line with `minGap` 0.90 m in `clearance-rules.md` |
| Walls | All at 0° or 90° | Fits the app's rectangle rooms |
| Layers | `WALL`, `I-PRTN-FULL` (full-height partitions), `A-GLAZ` (glass), `A-INT-FURN`, `A-DOOR`, `I-DOOR`, `COLUMN`, `STAIRCASE`, `PLANTERS`, hatch layers | Partition and glass layers can later feed item 5. Names are not a standard, so match loosely (`furn`, `prtn`, `glaz`, `door`) |
| Doors | 30 references of 5 blocks, half mirrored; sizes 0.6–1.25 m | Doors, their width and their swing can be read exactly (phase 2) |
| Not present | No attributes, no MINSERT, no paper-space entities, no frozen layers (one layer is off), no xrefs | Still handle them; other files will have them |

## 3. The approach

The work happens in the browser. A DXF is already read there, and reading blocks needs no AI: it is exact, takes well under a second, and costs nothing. Phases:

| Phase | What | Needs |
|---|---|---|
| **1** | DXF: read blocks **and loose furniture shapes** with our own small reader, find seats from chairs, match, review screen, place, BOQ | Ready to start |
| **2** | DWG in the browser with `@node-projects/acad-ts` (MIT), after a trial on real files; doors from door blocks | Nitish's OK to add the dependency |
| **3** | PDF and images: the AI reader also returns furniture boxes; user confirms. Uses the waiting-time chat (item 11) | Later |

### Why our own DXF reader, and not `dxf-parser`
`dxf-parser` (used before 5 Dec to draw the DXF; now removed):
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
3. **`plans.ts`: find the floor plans.** A drawing can hold several plans and stray geometry (§2).
   - Bin every entity's points into a 2 m grid, ignoring hatch layers. Join neighbouring occupied cells into groups. Drop groups under 5 × 5 m or with fewer than 50 entities.
   - One group: use it. Several: show small previews, largest first, and let the user choose ("This file has 2 plans. Which one?").
   - Everything after this step works on the chosen group's bounds only. `fromDxf` draws only that group.
4. **`toPlan`: map to plan coordinates.**
   - `fromDxf` already fixes how CAD coordinates map to plan metres (y flips to z; padding; `x0`, `y0`; unit). Return that mapping as a function with the `PlanImage` (new optional field `cad`), so furniture lands exactly where the rooms do:
     ```
     x = pad·mPerPx + (X − x0)·unit
     z = (H − pad)·mPerPx − (Y − y0)·unit
     ```
   - A CAD direction `(cos θ, sin θ)` becomes the plan direction `(cos θ, −sin θ)`.
5. **`classify.ts`: decide what each block reference is.** In order; stop at the first that answers:
   1. **Exclude:** doors and windows (name or layer matching `door|dr\b|win|glaz|glass door`; kept for phase 2), sanitary (`wc|basin|urinal|toilet|sink`), plants, people, vehicles, annotation (title block, north arrow, grid bubbles, section marks), anything under 0.25 m or over 8 m, anything outside every room.
   2. **Attribute:** an ATTRIB tagged `SKU|CODE|PART|ITEM|PRODUCT` whose value matches a product's Burosys code (`BS-ECHO`, …). Products get a `code` field instead of carrying it only in `note`.
   3. **Name dictionary:** `src/catalog/cad-blocks.ts` maps normalised effective names (lower case, separators unified, `xref|` prefix removed) to `{ sku, front: 'x+' | 'x-' | 'y+' | 'y-' }`. It starts empty and is **learnt**: what the user chooses on the review screen is saved (localStorage now, server with item 15) and reused.
   4. **Kind by name, layer and size:** chair (about 0.45–0.75 m square or round), single desk (1.0–2.0 × 0.5–0.9 m), workstation cluster, cabin table (L-shapes and desks with side units), meeting table (> 1.6 m with chairs on both long sides), storage (depth 0.35–0.65 m; low/high from name or text), sofa, side table, other.
   5. **Size match within the kind:** the nearest catalogue product by `|w − pw| + |d − pd|`, also trying the 90°-swapped dimensions.
      - **Exact:** both dimensions within 50 mm.
      - **Close:** both within 200 mm.
      - Otherwise **not matched**.
6. **`shapes.ts`: loose furniture shapes.** In real drawings desks, tables and storage are often plain rectangles (§2).
   - Take closed polylines, and loops of lines, on furniture layers: the layer name contains `furn`, `fur-` or `furniture`, or the layer holds the chair blocks.
   - Keep rectangles: four corners, right angles within 1°. Reduce L-shapes to their rectangles. Use the short side as depth.
   - Drop accessories: a short side under 0.25 m when the shape lies on a bigger one (monitors, keyboards). Drop duplicates.
   - Merge rectangles that share a full edge and a direction into one piece, for example two 610 mm runs back to back.
   - Name each by its note: a furniture-text label inside or within 0.3 m ("FULL HEIGHT STORAGE", "LOW HT CABINET", "BENCH", "TV").
7. **`seats.ts`: chairs decide what a shape is.** Assign each chair to the nearest rectangle edge within 0.9 m that it faces (±45°).
   - **Chairs along one long side:** a linear workstation run with N seats. On both long sides: a sharing run with 2 × N seats.
   - **One chair on one side, one to three facing it:** a cabin table. The single chair is the seat side.
   - **Chairs all round, or on both long sides of a table over 0.9 m deep:** a meeting table for N.
   - **No chairs, depth 0.35–0.65 m, against a wall or named by a note:** storage, low or full height from the note.
   - **No chairs and no note:** "other"; listed on the review screen.
   - A chair with no shape (lounge, waiting, training rows) stays a chair on its own.
8. **`match.ts`: shapes to products.** The catalogue sells workstations as modules (`flexi-linear-2`: two seats, 2.4 m; `flexi-sharing-4`).
   - Fill each run with modules **by length**, at the products' real sizes, centred on the run, seat side towards the chairs.
   - Compare the seats placed with the chairs drawn. Where they differ, say so: "This row is drawn for 3 people at 0.9 m each. FLEXI at 1.2 m per person fits 2." Offer "Keep the 3 seats as a planning piece" (exact size, price on request).
   - Cabin and meeting tables: the nearest product by size (step 5's size rule), keeping the seat side.
   - Storage: the nearest storage product by width and height class; long runs are filled with units.
9. **`front.ts`: which way a furniture *block* faces.** Shapes get their seat side from step 7. For furniture drawn as a block, decide its front in the block's own frame, then apply each reference's rotation and mirror. A product's front (+z) is the seat side. Sources, in order:
   1. the dictionary (`front`);
   2. **chairs:** vote across all references of the block for the side where chair blocks sit within 0.9 m of the desk edge. For cabin tables, the side with one chair is the executive side; two or more chairs is the visitor side;
   3. a wall within 0.3 m behind;
   4. a default of local −y, flagged as a guess.
10. **Chairs:** chair blocks become chair items at their CAD position. A chair's angle snaps to its desk's direction when within 5° (architects tilt chairs for looks). A chair at a desk becomes the default task chair; at a meeting table, the meeting chair; otherwise the closest chair product by size. Never add extra chairs automatically. When a run was filled with fewer seats than drawn, place only the chairs that have a seat.
11. **`labels.ts`: room labels.** Clean the MTEXT (`\P` and `^J` are line breaks) and read `NAME`, `w x d` sizes (feet-inches or metres) and `N PEOPLE`. Assign each label to the room it sits in.
   - Use the label to name rooms when the AI reader's name is generic.
   - Add each label's seat count to the import report.
12. **`report.ts`: the bill of quantities.** For every CAD block name and every shape group (by kind and size): count, size, matched product and confidence. Per product: quantity. Per room: seats placed against "N PEOPLE". **Validate against the client's `BCOUNT` output** (Q2): counts must match.

## 7. Review screen, then placing

> **Superseded (8 Dec 2026).** The import now places furniture straight away (§12 and `CLAUDE.md`). The review panel is planned again in §13, on top of what is built. The text below is kept for the record.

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

And `fromDxf` itself, shown by the client's drawing (§2):
- **fits the whole drawing into the image.** Stray geometry far away, or a second plan, shrinks the office to a speck. Use the plan found in §6 step 3.
- draws furniture, hatch lines and text into the image the AI reads for walls. Leave them out (§7).
- takes ellipse and spline bounds from control points.

Fix these in steps 1–2. They affect plan reading today, before any furniture work.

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
  11. matching runs:
      - a 2.4 × 0.6 m rectangle with 2 chairs on one long side → one `flexi-linear-2`, seat side towards the chairs;
      - two such rectangles back to back with 4 chairs → one `flexi-sharing-4`;
      - a 2.7 × 0.61 m run with 3 chairs → one `flexi-linear-2`, centred, and a "drawn for 3, fits 2" note;
  12. front from chairs: a desk with chairs on its local −y side → item `r` puts the seat side towards the chairs;
  13. door and sanitary blocks → excluded;
  14. `toPlan` round trip: a block at CAD (X, Y) lands on the plan where the rooms read from the same file put that point;
  15. two plans 30 m apart plus one stray line 2 km away → two plans found, the stray line ignored, bounds exact;
  16. a block with base (0, 0) whose geometry sits 800 m from the base, inserted at scale 0.03937 and mirrored → its centre and size are right;
  17. a chair block built from ellipse arcs → size from the curve, not the control points;
  18. loose shapes: a rectangle on a furniture layer is kept; a 0.46 × 0.03 m rectangle on top of it is dropped; a rectangle on a wall layer is not furniture;
  19. seats: a desk with one chair on one side and two facing it → cabin table, seat side at the single chair; a rectangle with chairs all round → meeting table; a 0.45 m deep rectangle with the note "FULL HEIGHT STORAGE" → storage;
  20. a chair tilted 2.2° from its desk → placed square to the desk; one tilted 20° keeps its angle;
  21. a label with `^J` line breaks and "(22 PEOPLE)" → seats 22; a pre-2007 file with Windows-1252 text decodes correctly.
- **Real files** (not committed, in `samples/`): when present, an integration test reads each file and compares against `samples/<name>.expected.json` (counts from BCOUNT, seats per room).
  - Acceptance on the client's layout:
    - both plans found (main floor and mezzanine);
    - 139 chairs counted: 115 task chairs and 24 small chairs;
    - every desk rectangle on the furniture layer classified or listed as "other";
    - furniture within 30 mm and 1° of the drawing;
    - the seats per room in the report equal the chairs drawn, shown next to the labels' "27", "27" and "22 PEOPLE".
  - No doors or sanitary placed as furniture.
  - Under 2 s for a 10 MB DXF in the worker.

## 10. Step-by-step for Claude Code

Work on a feature branch. After each step: `npm test`, `npx tsc --noEmit`, commit.

1. **Fix `collect()`** (§8): base point, extrusion, MINSERT, frozen/off layers, paper space, curve bounds. Add tests 1–5, 8, 16 and 17 against the current `dxf-parser` output.
2. **Find the plan** (`plans.ts`, test 15) and make `fromDxf` draw only the chosen plan, without hatch layers. Then **units** (§5), with test 9. Show the source of the scale in the plan note ("Scale from the drawing units" / "from dimensions" / "from room labels").
3. **`src/ingest/cad/dxf.ts`** reader + `dxf-writer.ts` test helper; tests 6 and 7. Keep `dxf-parser` for drawing until the new reader draws identically, then switch and remove it (ask before removing a dependency).
4. **`inserts.ts`** and the `toPlan` mapping exposed from `fromDxf`; test 14.
5. **`classify.ts`, `shapes.ts`, `seats.ts`, `match.ts`, `front.ts`, `labels.ts`, `report.ts`**, with tests 10–13 and 18–21. Add `code` and `kind` to products, and create `src/catalog/cad-blocks.ts`.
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
- **Seat width (Q10 in `README.md`), answered.** FLEXI is 1200 × 600 mm per user, as in the "Test Package" sheet. The drawing seats people 0.81–0.91 m apart. Where FLEXI at its real size seats the whole row it is placed; where it would seat fewer people than drawn, the desk is kept at its drawn size as a planning piece (priced on request) with every drawn seat (Nitish, 7 Dec). `report.tight` counts those rows.
- **Furniture into walls, fixed 7 Dec.** A drawing traces rooms to the walls' inner faces, but the 3D wall stands on the room's edge line with its own thickness, so pieces drawn tight to a wall reached 2–20 cm into it. `clearOfWalls` (`src/model/planTools.ts`, run in `Start.tsx` after `keepInRooms`) moves each such piece straight out to the wall's face, by at most 0.4 m and only to a spot clear of every wall; the chairs at a desk move with it. A piece drawn across a wall stays as drawn (one storage unit on the reference layout).
- One plan per design: for a file with two plans the user picks one. Importing both floors as two designs can come with saved projects (item 15).
- Does Burosys's own team draw layouts with Burosys CAD blocks? Only then are their block names worth adding to `cad-blocks.ts` for an exact match. It is optional.
- Does the client want CAD chairs kept as drawn, or replaced by Burosys chairs at every desk? Plan: keep as drawn, mapped to Burosys chairs.
- Phase 2 costs: `acad-ts` is free; APS Automation costs cents per file plus an Autodesk account; ODA membership ($3,000+/yr) only if both fail.

## 12. DWG (phase 2): what was built and the trial

Built 5 Dec 2026, after Nitish approved the dependency (`@node-projects/acad-ts`, pinned to 3.10.0).

**How it works.** `src/ingest/cad/dwg.ts` (`dwgToDxf`): `DwgReader` reads the file, `DxfWriter` writes it out as DXF text in memory, and our own `parseDxf` takes it from there. There is no second mapping of entities to maintain: block base points, mirrored blocks, MINSERT grids, layer states, units and text all arrive through the reader we already test. `files.ts` (`fromCad`) decides by the file's first bytes (`dwgVersion`), so a DWG named `.dxf` opens and a non-DWG named `.dwg` is refused. The library is its own chunk (about 1 MB, 208 KB gzipped), fetched only when a DWG is opened.

**Trial.**

| Files | Result |
|---|---|
| **The client's own DWG** of the reference layout (2018 format, as their CAD program saved it) | Reads as exactly the same drawing as their DXF: 12,172 objects of the same types, 51 blocks, the same rooms, doors, 111 and 82 pieces, bill of quantities and labels on both plans. Opens in the app in under 2 s. This is a test when the file is in `samples/` |
| 11 real AutoCAD files from Autodesk's public samples (2007 and 2010 formats; plans, blocks and tables, civil, mechanical, 3D scenes) | All read. Counts match the library's own count for every object type we read. Two 3D-only scenes have no 2D line work and get the "no line work" message. The sample house plan opens to scale with 8 rooms and 10 doors |
| Three of those, rewritten by the library in R14, 2000, 2004, 2007, 2010, 2013 and 2018 formats | All 21 read back with the same object and block counts |
| The client's layout, rewritten by the library in the same seven formats | Six read back as the same drawing (2004 and 2018 are a test). The 2000 format failed to read back ("Item already has an owner") |

**Two faults found in the library, and what we do about them.**
- **A slow object type.** The client's DWG took 13 s to read. Almost all of it went on two DIMASSOC objects (the link between a dimension and the lines it measures), which version 3.10 misreads and then loops over. `skipDimensionLinks` in `dwg.ts` makes the reader treat them as objects of unknown type; the file then reads in 1 s with the same result. It reaches into two internal methods of the library, so the version is pinned, and the real-DWG test fails if a file takes more than 6 s.
- **"Layer off" lost by its DXF reader.** We do not use that reader. Its DWG reader keeps layer states correctly.

**What this does not prove.**
- Real DWGs written by a CAD program in the trial: the client's one (2018 format) and Autodesk's (2007, 2010). The 2000, 2004 and 2013 formats were only tried on files the library wrote itself. **Ask the client for a few more real DWG files**, saved from different programs and versions, and put them in `samples/`: the test "real DWG files" runs on every DWG there.
- The 2000-format failure is on a file the library wrote, so the fault may be in its writer and not its reader; three other drawings read back fine in that format. A real 2000-format DWG would settle it.
- Not tried: BricsCAD, ZWCAD and IntelliCAD files, password-protected DWGs, drawings whose walls are in an xref, and files over about 6 MB (reading happens on the page's main thread, so a very large DWG will freeze the spinner for a few seconds; a Web Worker fixes that if it comes up).

**If a DWG fails:** the user sees "We could not read this DWG file…" and is asked for a DXF or PDF. The paid fallback (Autodesk APS) from §3 is not needed unless real client files fail.

## 13. Review panel (built 8 Dec 2026): build plan

Written 8 Dec 2026. The import already places furniture when a CAD file opens. What is missing is a place where the customer sees what we did with each drawn piece and can change it. This matters more since 7 Dec: a row drawn tighter than FLEXI's 1200 mm a person keeps every seat on a desk at the drawn size, priced on request. On the reference layout that is 5 rows. The customer may prefer FLEXI with fewer seats, or the other way round.

### 13.1 What the customer sees

A panel called **"Furniture from your drawing"**. It opens from:
- a "Review furniture" button in the 2D editor's note after a CAD file opens (beside "Bill of quantities");
- the same link in the 3D studio, under "Bill of quantities from your drawing".

It shows:
1. **A summary line.** "84 seats drawn, 84 placed. 5 rows are shown at the drawn size."
2. **"Rows tighter than our workstations"** (first, open). One line per drawn row: its size, the seats drawn, and two choices:
   - **As drawn:** "3 seats on a 2700 × 610 mm desk. Price on request."
   - **FLEXI:** "1 × FLEXI 2-user workstation, 2 seats. INR 42,400." Under it, in plain words: "1 person fewer than your drawing."
   The current choice is ticked. A row with several drawn copies (the BoQ's `qty`) has "Apply to all 2".
3. **"Sizes we don't make"** (open). Planning pieces that are not tight rows: tables, storage and desks at a size the catalogue has nothing close to. Choices: **As drawn** (price on request), **the nearest product of the same kind** (name, size, price, and how much it differs, e.g. "200 mm shorter"), **Remove**.
4. **"Matched"** (closed). Everything else, grouped by product, with a quantity. Each group has "Use instead…" with products of the same kind. This step can come last; it is the least asked for.
5. Two buttons at the top: **"Use FLEXI wherever it fits"** and **"Keep everything as drawn"**.

Each line has a **Show** link. In 2D it outlines the pieces of that line in the editor; in 3D it selects them and frames the camera on them, as the Layout check does.

Every change is one undoable edit. A changed row goes back to **where it was drawn**, even if the customer had moved it; the panel says so in small print. The seat count and the total price update straight away.

### 13.2 Data

The link from a placed piece back to its drawn piece does not exist today. Add it.

- `Item.src?: string`: the drawn piece an item was placed for, for example `"d17"`. Chairs placed for a desk carry the desk's `src`. Pieces the customer adds by hand have none.
- In `findFurniture` (`src/ingest/cad/furniture.ts`), number every drawn shape (`d0`, `d1`, …) and put the number on each `Placed` (`src`). `readPlanContents` and `itemsOf` in `Start.tsx` copy it to the item.
- `BoqLine.ids?: string[]`, one per drawn piece, in the same order as `at`.
- **The other choice for each drawn piece.** While placing, `one(s)` decides between FLEXI and as drawn. Make it work out both whenever the shape is a run or a sharing desk: run the FLEXI branch and the as-drawn branch, each into its own list, and keep the one the rules pick today. Store the other as `report.alts[src] = { flexi?: Seed[]; drawn?: Seed[] }`, where `Seed = { sku, x, z, r }` in plan metres. For "sizes we don't make", store the nearest catalogue product of the kind the same way (`near`).
- Keep them with the design: `DrawingBoq.alts?: Record<string, { flexi?: Seed[]; drawn?: Seed[]; near?: Seed[] }>`, and `DrawingBoq.chosen?: Record<string, 'flexi' | 'drawn' | 'near' | 'removed'>` for what the customer picked.
- `cleanDesign` (`src/state/clean.ts`) checks them like everything from outside: known ids only, `Object.hasOwn`, finite numbers, a sku that is in the catalogue or that `cadProduct` reads, at most 40 seeds per drawn piece. `api/quotes.ts` saves the design without `boq`, so the alternatives stay in the browser only. That is fine: the saved design has the pieces that were chosen.

### 13.3 The swap

A store action `useDrawn(src, choice)` (`src/state/store.ts`):
1. Take the seeds for that choice. For the choice the import made, rebuild the seeds from the BoQ (keep them in `alts` too, so both ways are always there).
2. Remove the design's items with `src === src`.
3. Add the seeds as items with that `src`, through the same `fitted()` as `Start.tsx` (`keepInRooms`, then `clearOfWalls`) against the current plan. Give each new piece its finishes with `finishAt`, so a chosen look is kept.
4. Record the choice in `boq.chosen`. All of this in one `edit`, so one undo takes it back.

`BoqDialog` keeps showing the drawing as opened (kind, size, quantity, seats never change). Its "placed" column reads the current items by `src` when they have one, so it never contradicts the panel. Older designs without `src` show `line.placed` as today.

### 13.4 Step-by-step for Claude Code

Work on the feature branch. After each step: `npm test`, `npm run build`, commit.

1. **`src` on placed pieces.** Number the shapes in `findFurniture`, carry `src` through `Placed`, `readPlanContents`, `itemsOf`, `Item` and `cleanDesign`. Add `BoqLine.ids`. Test: in the synthetic office of `tests/cad.test.ts`, a row and its two chairs share one `src`; a loose chair has its own.
2. **Both choices for runs and sharing desks.** Split the FLEXI branch and the as-drawn branch of `one(s)` into two small functions that return seeds without touching `placed`, so both can run. Fill `report.alts`. Tests: a tight row has `alts.flexi` (FLEXI and 2 chairs) and places the drawn desk with 3 chairs; a row FLEXI fits has `alts.drawn`. On the reference layout (skipped without `samples/`): 5 tight rows, each with a FLEXI choice; placing is unchanged (84 chairs).
3. **Nearest product for planning pieces.** For each planning piece, the catalogue product of the same kind closest by `|w − pw| + |d − pd|` (tables, desks, storage). Test with the round table already in the tests.
4. **Store action** `useDrawn`, with undo. Tests in a new `tests/review.test.ts`: swap to FLEXI and back gives the same items as the import (ids aside); undo restores; a moved piece goes back to the drawn spot; a design saved and reloaded through `cleanDesign` keeps `alts` and `chosen`.
5. **The panel** `src/ui/FurnitureReview.tsx`, opened from `PlanEditor.tsx` and `Studio.tsx`. Pure helpers that build its lines go in `src/quote/review.ts` (labels, prices, "1 person fewer") so they are tested without React. Prices come from `products.ts`; planning pieces say "Price on request".
6. **Show.** In 2D, outline the line's pieces. In 3D, select them and frame the camera (reuse what the Layout check's click does).
7. **Check in the app** with Playwright against `npm run dev`. Open `samples/reference-layout.dxf`, open the panel, switch the 7-seat row to FLEXI, see seats go from 84 to 81 and the total change, undo, switch all with "Use FLEXI wherever it fits". Do it at 1280×860 and at phone size (390×844, touch): on a phone the panel is a full-height sheet. Look at the screenshots; do not send ones that show room names from the drawing.
8. **Docs.** Update `CLAUDE.md` (the CAD bullets and the roadmap table) and this section. Merge only when Nitish says "merge".

### 13.6 As built (8 Dec 2026)

Built as planned, with these differences:
- **One line per type of drawn piece** (per BoQ line), not per copy. A choice applies to every copy of that type ("a choice applies to all of them"), in one undo step; a line whose copies differ shows no tick. Per-copy choices can come later if customers ask.
- **Both ways are stored** in `alts`, the one placed included, so nothing has to be rebuilt from the BoQ. `report.chosen` is what the import placed.
- **Sections**: "Rows tighter than our workstations" (FLEXI seats fewer than drawn), "Sizes we don't make" (with Remove), and "Rows that fit our workstations" (closed; FLEXI seats everyone, and the drawn size is offered). The "Matched … Use instead" section for other products is not built (13.1 item 4).
- **Nearest product**: closest of the kind by |w − pw| + |d − pd| (cabin desks, meeting tables, round tables, storage). Storage takes as many units as fit along the drawn length. The drawn chairs stay where they are. There is no round table in the catalogue yet, so round tables have no nearest product.
- **Store action names**: `furnishDrawn` and `furnishAllDrawn` (a name starting with `use` reads as a React hook).
- **"Keep everything as drawn"** puts every piece that has a drawn size at it, rows that fit FLEXI included.
- **Bill of quantities**: `boqNow` recounts each line's placed products from the items' `src`; kind, size, quantity and seats stay as drawn.
- **Checked** on the reference layout at 1280 × 860 and on a phone: 84 seats drawn and placed, 5 tight rows; FLEXI on the 7-seat row gives 81 and a higher total, undo returns to 84; FLEXI wherever it fits gives 71; Show outlines the pieces in 2D and selects and frames them in 3D.

### 13.5 Later, not in this step
- A learnt dictionary of block names ("this block is always an LHS 1200"), from what customers choose (§6 step 5.3). Only worth it once several customers use the same blocks.
- The same panel for furniture read from PDFs and pictures ([`furniture-from-images.md`](furniture-from-images.md)), where checking matters even more.

## 14. Complex drawings (built 10 Dec 2026)

The client sent four larger drawings (a full office floor, a 19-sheet set, a small office with no outer walls, and a second full floor) and marked where the app went wrong: furniture outlines and temporary lines read as walls, toilets and the pantry not recognised, rugs and plants counted as furniture. The four files are in `samples/` (git-ignored) as `base-a.dwg` to `base-d.dwg`; the tests that use them skip when they are absent.

**The cause.** The reader took any line that was not clearly furniture as a possible wall. On a simple drawing that works. On a full set of working drawings most lines are something else: floor patterns, ceiling grids, electrical layouts, furniture, notes.

**The fix: sort first, then read.**

1. **Vocabulary** (`src/ingest/cad/classify.ts`). Every layer name and block name gets one class: wall, door, furniture, seat, decor, fixture, equipment, services, finish, note, unknown. One ordered list of words (`VOCAB`), with near-miss matching for misspellings. A new drawing's words are added there and nowhere else.
2. **Only walls make rooms.** Lines of the wall class are walls. Lines on a layer that says nothing count only when they are drawn like a wall and join one. Everything else is ignored by the room reader.
3. **Doorways with no door.** A narrow gap in a wall with open space on both sides is closed as an open side, so two rooms stay two rooms.
4. **Rooms told from what is in them.** WC, urinal and basin blocks make a toilet; sink, fridge and microwave make a pantry; a small closed box with no door is a service area; one or two cabin tables make a cabin; a single table with its chairs makes a meeting or conference room.
5. **No outer walls.** A drawing that shows only the inside partitions gets a boundary drawn round its contents, and the note tells the customer to check it.
6. **Decor.** Plants, rugs, carpets, artwork and curtains are counted and left out. A plain outline with a chair standing on it is a rug.
7. **Furniture.** A block that holds a desk and its chair is opened up; L-shaped desks are read as a main desk and a return; desks end to end become one row; chairs turned inside their block face the right way.
8. **Pictures and PDFs.** The reader's instructions now leave out rugs, floor patterns, artwork and appliances, and a piece that wholly holds another piece is dropped as a rug.

**Result on the four drawings** (10 Dec, all opened in the running app):

| Drawing | Before | Now |
|---|---|---|
| A, full floor | 153 of the drawn chairs placed; toilets and pantry unnamed; furniture lines cut the open office up | 54 rooms, 56 doors; 14 toilets, 2 pantries, 3 conference and 2 meeting rooms; all 272 chairs placed; 40 FLEXI workstations; 81 plants left out |
| B, 19 sheets | cabins joined to the open office | 29 rooms; 6 cabins, a conference room, a pantry, a reception; 25 plants left out |
| C, no outer walls | no rooms at all (went to the paid reader) | 12 rooms inside a drawn boundary; 3 cabins, a conference room, a toilet; 1 rug and 2 plants left out |
| D, second full floor | not read before | 63 rooms, 81 doors; 314 chairs; 30 plants left out |

**Known weak points.**
- Drawing B's plan area takes in a legend table and sample chairs drawn below the building. They are not placed, but they are still in the bill of quantities.
- B's pantry counter is on a wall layer, so it is drawn as a short wall.
- The note's chair count is the count drawn, before pieces outside every room are dropped.
- A desk block drawn as loose lines with no chair in it stays one table the size of the whole block.
- The counts above are ours. The client's own BCOUNT for these four drawings would tell us how close they are.

## 15. The building in the drawing: glass, columns, stairs, and pieces nobody sits at (built 10 Dec 2026)

An audit of drawing D (the client's ground floor) in the running app found six things wrong. All six are fixed in the reader; nothing here is special to that drawing.

1. **A room with furniture in it is not a toilet.** A room is called a toilet from its fittings only when it holds fewer than three pieces of furniture. (The two rooms in the audit turned out to be locker rooms: see 6.)
2. **Glass** (`src/ingest/cad/glass.ts`, `readGlass` in `index.ts`). Rooms come from the wall lines, which says where a wall is but not what it is made of. The lines on glazing, window and glass-partition layers (`isGlass` in `classify.ts`) are read as glass lines and each is given to the wall nearest it (within 0.45 m). Glass on an outer wall becomes windows, at most 2.4 m each, leaving doors alone. An inner wall that is 60% glass or more (its doorways not counted) becomes a glass partition. An outer wall is one with no room within 0.9 m beyond it: `WallSeg.ext` alone will not do, because two rooms either side of a thick wall do not share an edge. Glass partitions read this way are quoted by the running metre like any other.
3. **Columns** (`readColumns` in `index.ts`; `Plan.columns`, `columnsOf` in `walls.ts`). Shapes on a column layer or in a column block, up to 1.6 m across, are the building's columns. They are drawn as pillars in 3D in the wall paint, as squares in the 2D editor and the PDF layout, and furniture cannot be placed, dragged or turned into one (`inColumn`, `blockedBy`). They are saved with the design. They cannot be selected or moved, and a piece the drawing shows touching a column stays as drawn. Since 11 Dec the planning guidance, the cable runs and the walkthrough know about them (see below).
4. **Stairs and shafts** (`readRooms`). An empty room with a flight of treads in it (8 or more equal steps, 0.2 to 0.4 m apart) is "Stairs". A small empty room with a cross drawn corner to corner is a "Shaft". An empty room under 1.5 m² with no door is a "Service area". All three are service rooms, so nothing is furnished or cabled there. The large crossed box in drawing D's reception is a double-height space above a ground floor, with no walls round it: its floor stays.
5. **More rooms told from their furniture** (`typeByFurniture` in `labels.ts`): four or more small tables and no desks, in 30 m² or more, is a "Café"; two or more long rows seated tightly (900 mm a person or less) is a "Training room"; an empty room at least 6 m long and three times as long as wide is a "Corridor"; a room with nothing but storage is a "Store room"; a room with one single-person desk is a "Cabin".
6. **Pieces nobody sits at** (`furniture.ts` step 6b, `placeShapes`). Before, a shape with no chair and no note was left out. Now:
   - a chair-sized block drawn as a box with a cross through it is a locker or tall unit, never a chair. **It is left blank** (Nitish, 10 Dec): nothing is placed or quoted, the bill of quantities lists it as "Locker or tall unit, not placed", and its room is a "Store room";
   - long and shallow (up to 0.5 m deep), against a wall or 1.5 m long or more: storage, our nearest unit as many times as fit, else at its drawn size; a wall unit in a cabin or a meeting room is storage too (a credenza);
   - deeper (up to 0.95 m), against a wall or in a line with others like it: a counter (`cad-counter-…`, 0.9 m high, priced on request);
   - standing by itself: a table drawn without chairs, at its drawn size (the Corse centre table when it is close in size and beside a sofa or armchair);
   - a block whose name says people sit on it (sofa, seater, lounge) and that is too large for a chair: the ZARA armchair, its back to the nearest wall.
   - Small loose squares (under 0.6 m) are still left out: they could be a stool, a pedestal or a bin. Agreed with Nitish (10 Dec), as are the floor under the double-height space and making up no reception desk when none is drawn.

**Result on drawing D** (opened in the running app, 10 Dec):

| | Before | Now |
|---|---|---|
| Windows | 0 | 59 |
| Glass partitions | 0 | 14 walls, 48 m |
| Columns | 0 | 73 pillars |
| Stairs, shafts | empty "rooms" | 2 stairs, 2 shafts |
| Rooms named from furniture | 0 | a café, a training room, 2 store rooms, a corridor, 5 more cabins |
| Chairs | 314, of which 51 were lockers | 263 |
| Drawn pieces left out | 47 | 6 (small squares) |
| Storage, counters, tables, armchairs placed | 0 | 15 storage, 29 counters, 5 tables, 3 armchairs |
| Lockers | 51, placed as chairs | 51, listed in the bill of quantities and left blank |

The other drawings gained from the same rules: A has 57 windows, 23 glass partitions and 36 columns; B has 13 windows and 11 glass partitions; the reference layout has 8 columns and 5 counters.

**Columns in the guidance, the cables and the walkthrough (11 Dec 2026).**
- *Layout check* (`rules.ts`). A column in the 1.07 m behind a seat is reported like a wall there: "Leave 1.07 m (3′6″) behind a seat. This one is 0.60 m (2′) from the column." The group is now called "Seat too close to a wall or column". A piece that stands 0.4 to 0.9 m from a **free-standing** column is a narrow walkway ("Check: the walkway past the column is …"). A column within 0.4 m of a wall counts as part of the wall and is not reported, because the rules do not measure walkways along walls; without this, the client's largest drawing gave 22 such notes, with it 1. Chairs are never reported. As with every rule, this warns and never blocks.
- *Cable runs* (`cables.ts`). A leg that would pass through a column takes the other corner of its route when that is clear; otherwise it is led round the column on a small grid of lines (each end's own lines, and a line 0.2 m off each face of the columns nearby), shortest way first, a turn costing a little and a leg outside every room costing a lot, so a column on an outer wall is passed on the room's side. Routes that meet no column are exactly as before. On the client's largest drawing 2 links went through a pillar, on drawing A 4; now none.
- *Walkthrough* (`walkthrough.ts`). The stopping spot in a room keeps 0.4 m off every column when the room has such a spot, and a stretch of the walk that would pass through or brush a column gets a point beside it, so the path bends round. On the largest drawing the walk used to cut through columns (13 of about 5,200 points sampled along it) and stop beside one in 4 rooms; now it cuts through none, and stops beside one only in a 1.2 m service nook that is mostly column.
- Not done: a floor box whose spot falls inside a column (possible only when a desk was drawn over one) stays where it is, and the walk still goes through furniture, as it always has.

**Known weak points.**
- A counter drawn from wall to wall in an alcove reaches a few centimetres into the 3D walls: it is built in, so it is left as drawn.
- A desk drawn with no chair at it now comes in as a table or a counter at its drawn size. That is better than leaving it out, but it is not a workstation.
- A glass partition drawn as two lines in a wall thicker than 0.18 m can make both room edges glass.
- Glass is found by layer and block name only. A window drawn on a plain wall layer stays a wall.
