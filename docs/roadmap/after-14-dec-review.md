# Plan after the client call of 14 December 2026

The client sent a 16-page list of ideas (written by ChatGPT, which could not open the app: about half of it is already built) and went through it on a call on 14 Dec. They are away until January and review by WhatsApp. This is the agreed order of work (Nitish, 21 Dec). Their own summary of where we are: "let's get the basics, then add a layer", and "the final UI on mobile, iPad and web is the last stage".

## Order

| # | Step | Waiting on | Status |
|---|---|---|---|
| 0 | Send the client the catalogue sheet template; ask for the drawing that read badly | Nitish | Template made 21 Dec |
| 1 | Fix what they saw go wrong on the call | Their drawing, for the reading faults | Started 21 Dec (§1). Reading of any CAD drawing audited and fixed 23 Dec, then the client's plans checked by eye; the reading faults left in them fixed 23 Dec, a few still open (§1a) |
| 2 | Stress test on five sizes of office, then fix what it finds | Nitish's OK for paid reads; real-device tests | Made-up offices done 21 Dec, 4 fixes (§2). Both findings built: mixed rows 22 Dec, lighter 3D models 23 Dec (live). Real drawings and pictures next |
| 3 | Catalogue import from the sheet | The filled sheet | Not started |
| 4 | Change all pieces of one kind at once | — | Built 21 Dec (§4) |
| 5 | Fewer steps on screen | — | Approved, built and live 23 Dec (§5) |
| 6 | "Furnish this office for me" in a design style | — | Built 21 Dec (§6) |
| 7 | Tiers and "upgrade the whole office" (roadmap item 13) | The client's tier tags | Not started |
| 8 | One-day tests: an AI brief, VR on a headset | The client's decisions | Not started |
| 9 | Final visual UI for phone, tablet and web | Everything above | Last |

Steps 1, 2, 4, 5 and 6 do not need the client.

## 1. What they saw go wrong

What was said on the call, and what we found:

- **"Lots of lines on top", "it is duplicate", "gone off-centre".** In the 2D screen the customer's drawing showed at 55% under the furniture we placed, so every piece showed twice, and a product of another size than the one drawn looked off-centre. **Fixed 21 Dec:** the drawing is faint (20%) once the rooms are read, and strong only while rooms are traced by hand.
- **A product placed at another size than the drawn one is real, not a display fault.** The catalogue has one workstation size, 1200 mm a person. A row drawn at 1350 or 1500 mm a person gets 1200 mm modules centred on it, so desks and chairs do not line up with the drawing. The cure is step 3: with each size in the catalogue, the matching (by size and seats, `placeShapes`) picks the right one with no code change.
- **"This is a non-sharing but it put a sharing table."** Not reproduced: it needs their drawing. To check when it comes: two single rows drawn back to back are read as one shared desk (`both && s.d >= 1.0` in `place.ts`); a chair of the next row counted at the wrong desk.
- **Ceiling at 4.5 m, "not captured properly".** Not reproduced: on the demo office and at 4.5 m the pieces, walls and counts are the same as at 2.9 m. Check again on their drawing.
- **Phone: the tabs looked like a menu and its sub-menu.** In the View tab the Walls buttons (Cut-away, All up, All down) sat as a second row of buttons above the tab bar. **Fixed 21 Dec:** on a phone the walls are only in More, where they already were.
- **"What should we do to a drawing before uploading it?"** Written 21 Dec: [`docs/PREPARING-DRAWINGS.md`](../PREPARING-DRAWINGS.md).

- **Furniture through the walls and past the outer wall** (Nitish's screenshot of a client drawing, 22 Dec). Two causes, both fixed 22 Dec:
  1. The drawing did not say its units, so we did not trust its walls and took the rooms from the AI reader's picture, while the furniture came from the CAD file at exact positions. The two did not line up. Now a guessed unit is trusted when the drawing's chairs and doors come out at real sizes (`scaleSure`), and this drawing opens with its own 38 rooms.
  2. Furniture was placed where it was drawn and never checked. Our product can be larger than the drawn piece (a 1500 × 700 mm cabin desk became the 1800 × 1820 mm LOOP cabin table), and a drawing can hold furniture beside the plan. Now every piece is checked as the plan opens (`openDrawn`, `settle`): moved to the nearest clear spot in its room, turned if need be, shown at its drawn size when our product cannot fit, left out when it is drawn outside every room.

  Measured on the six client drawings we hold (1,283 pieces): pieces in a wall or outside the rooms went from 42, plus every piece of the sixth drawing, to 0. Our products more than 10 cm deep in another piece went from 28 to 0. Cost: 11 pieces are now shown at the drawn size instead of as our product, and 8 pieces drawn outside the rooms are left out.
- **Workstations read as tables with no chairs** (same drawing, fixed 22 Dec). Its 105 workstation blocks each hold a desk and a chair, but the chair is drawn as dozens of short straight lines, and the reader knew a chair inside a block only by its curves. So each block was one "table" of 1200 × 990 mm with nobody at it, priced on request. Now such line work is a chair (`opened` in `furniture.ts`): the drawing opens with 172 chairs and 176 seats (it was 67 and 71), its desks in rows as drawn. The other five client drawings read exactly as before.
- **Rows with an odd person a side** (same drawing; Nitish's decision, built 22 Dec). After the chairs were read, 69 of the 105 workstation seats were still at the drawn size, priced on request: rows of five a side (6 m) and three a side (3.6 m), which FLEXI, two people a side, cannot make with every seat. Now such a row is mixed: FLEXI from one end for the pairs, and one end piece at the drawn size for the people left over, every seat kept. On this drawing 84 of the 105 seats are on FLEXI and the indicative total is ₹41,57,000 (it was ₹35,00,200 with the chairs read, ₹16,21,300 before). The review panel offers the whole row at the drawn size instead. A row drawn tighter than 1.2 m a person is unchanged: drawn size, every seat.
- **Open on that drawing:** six single desks of 1500 × 750 mm (nothing in the catalogue is close), and the 8 end pieces, are priced on request. Room names: the open office and reception have no wall between them and are one room.

When their drawing arrives: keep it in `samples/`, reproduce each fault, and give each fix a test on a made-up drawing that has the same fault.

### 1a. Any new CAD drawing: audit of 22–23 Dec

Nitish asked whether the reading holds for **any** new drawing. It did not, so 416 made-up drawings were made (the same few offices drawn in many ways: other layer names, exploded, wrong or no units, turned, doors drawn differently, tiles, dimensions and services over the plan) and read beside the client's drawings (15 plans). Made-up drawings have a known answer, so every one is scored.

| Made-up drawings | Rooms right, before | Now | Drawings fully right, before | Now |
|---|---|---|---|---|
| Walls on odd layers, thick lines, fills (56) | 358 of 536 | 536 | 25 | 56 |
| Doors, doorways, fronts (129) | 639 of 791 | 782 | 73 | 121 |
| Clutter over the plan (68) | 407 of 496 | 496 | 43 | 68 |

Chairs placed in those three and the furniture drawings: 10,950 of 12,045 before, all 12,045 now. The right scale: 57 of the 74 drawings that test it before, all 74 now. Another 31 test turned and odd-shaped buildings: all 31 now read from the CAD lines (29 before).

**The client's plans:** no piece stands in a wall in any of them. One plan went from 38 rooms and 787 m² to 52 rooms and 864 m²; others lost false slivers. Doors that were missed are now found (17 to 28 or more on five plans).

**Still open** (8 of the 416 made-up drawings, five kinds): a rounded wall corner; a lobby that is only the end of a corridor; an aluminium front on an unnamed layer; an open reception with no wall; doorways with no door between three spaces. Each has one or two rooms with the wrong edge; no furniture is lost.

**The limit of this audit:** apart from the client's six files, the drawings are made up. A real drawing from another office can still hold something none of them has. Folding partitions were not tested, and an xref that was not bound is simply not in the file.

**Looked at by eye, 23 Dec.** Nitish sent four of the client's drawings again (11 plans, all held already). The scores said they read well; each plan put beside its reading showed faults the scores cannot see. A score counts chairs, rooms and overlaps: it does not know that a desk is the wrong kind or a cabin has no wall. Fixed, each with a made-up case in `tests/cad-any.test.ts`:

1. Four desks in a cross came out as loose desks and boards; they are one workstation for four now.
2. Two cabins whose desk and chair are drawn on layer `0` were empty.
3. A table whose outline is drawn on past its own start was lost.
4. The two end cabins of a row were open floor: their corner is closed by a pillar whose casing is on a layer called "cladding".
5. A double door was closed one leaf at a time, sometimes against a wall beside it, and counted as two. In the made-up drawings the door counts are now exact; no doorway was lost in the client's.
6. The entrance of a drawing with no outer walls was missed, and the room behind it called a cabin; it is the reception.
7. Large lounge chairs were placed as office chairs, and a console was left out.

**Reading faults fixed 23 Dec** (the client's 15 plans read again, each put beside its reading and looked at; 249 tests):

1. *Counters and desks pushed into each other.* The cause was in how room edges were tidied: an edge was pulled into line with every edge near its position anywhere on the plan, so a room 15 m away could move a wall by up to 0.25 m, and an outer wall reached 0.1 m into the room. A counter drawn flush to that wall was then moved into the one beside it (the L-shaped pantry counter). Rooms from a CAD file are now tidied by the wall they stand at (`tidyCad`): two rooms across a wall meet in its middle, and an edge with no room beyond it steps out by half the wall built on it. Across the 15 plans: fewer pieces moved on opening (10 to 6, 13 to 10, 3 to 1), fewer overlapping, none in a wall.
2. *Cabins drawn alike read differently.* A wall cabinet drawn longer than its room was turned across the desk, so that cabin got the drawn size. It is now cut to the room first and stays along its wall. More cabins get our cabin table (3 to 5 in one plan, 3 to 4 in three).
3. *A T-shaped meeting table* whose stem is drawn as three lines against the bar was two unrelated pieces with chairs left loose. It is a table with its six people.
4. *A three-seat sofa drawn as three box seats* was three office chairs. Three or four such seats shoulder to shoulder, at no desk, are one sofa.
5. *Doors*: more are found, because rooms now meet at their walls (33 to 35, 7 to 11, 35 to 38).
6. *Small things*: the recess in front of a lift is a "Service area", not a store room; a thick wall is not a thin corridor; a closet's name written in its doorway does not rename the corridor outside.

**Still wrong in those plans:** a desk drawn on a notes layer and a side table on a dimension layer are left out; two lounge corners with loose stools are left out (no stool in the catalogue); a counter drawn 0.25 m into a pillar's casing is moved into the one beside it; a pantry table's six chairs are in place but count as loose chairs in the bill of quantities; a long shaft drawn with one cross reads as three spaces, one named a corridor; a few cabins drawn alike still differ (one or two desks a plan at the drawn size). "Floor outside the walls taken for a store room" was looked for and not found again. One plan is several plans drawn over each other and cannot be read.

**Decisions kept as they are** (ask Nitish before changing): a double-height space keeps its floor; lockers are listed and left blank; a single desk in a room with no name stays at its drawn size; the catalogue has no two-seat sofa and no stool, so those are listed and not placed.

## 2. Stress test

Five sizes, from the client's list: 1,200 sq ft with 15 people; 5,000 with 60; 15,000 with 150; 3,000 with 10 (cabins); 50,000 with 500.

- **By script** (made-up DXF files from `tests/helpers/dxf.ts`, kept as tests): seats and pieces counted against the file, no piece overlapping another or a wall, save and reopen gives the same design, the quotation total checked by hand, time to open and frames a second at 500 seats.
- **Real drawings** (CAD from the client and from the web, kept in `samples/`): counts by hand against the bill of quantities, scale checked with the Measure tool.
- **Pictures and PDFs** are paid reads: ask Nitish first, 10 plans at most. The accuracy of furniture from pictures has still never been measured (`tools/eval-furniture.mjs --go`).
- **Nitish tests** on a real iPhone and iPad in Safari. Every check so far was in Chrome.

### Made-up offices: done 21 Dec

`tools/stress/offices.ts` draws the five offices as DXF (blocks for workstations, cabin desks, meeting tables, a sofa, round café tables, sink, fridge, WC; rooms named on the drawing; columns; windows). `tests/stress.test.ts` reads each one with the app's code on every `npm test`. `tools/stress/run.cjs` opens each in the running app (`npm run dev`) and goes through the whole path: 2D, 3D, the checks, save and reopen, the quotation PDF.

| Office | Rooms | Chairs drawn / placed | Columns | Open to 2D | 3D ready | Triangles a frame | Draw calls | Saved | Layout check | Quotation |
|---|---|---|---|---|---|---|---|---|---|---|
| 1,550 sq ft, 16 desks | 5 / 5 | 28 / 28 | — | 0.7 s | 18 s | 2.8 M | 862 | 13 KB | clear | ₹6,53,400 + 1 on request, PDF 3 pages |
| 5,300 sq ft, 60 desks | 8 / 8 | 78 / 78 | 1 / 1 | 0.9 s | 13 s | 5.2 M | 1,169 | 32 KB | clear | ₹13,25,100 + 7 on request |
| 15,100 sq ft, 144 desks | 11 / 11 | 174 / 174 | 6 / 6 | 1.2 s | 23 s | 19.4 M | 5,487 | 76 KB | 2 seat-beside-door (right) | ₹45,73,600 + 1 on request |
| 3,400 sq ft, 5 cabins | 10 / 10 | 28 / 28 | — | 0.7 s | 17 s | 3.2 M | 908 | 12 KB | 1 door (right: the drawing has the sofa at the entrance) | ₹9,14,300 + 1 on request |
| 49,900 sq ft, 450 desks | 34 / 34 | 558 / 558 | 16 / 16 | 1.5 s | 30 s | 36.4 M | 7,074 | 218 KB | clear | ₹89,37,500 + 47 on request |

Everywhere: no script errors, no piece overlapping another or a wall, the reopened design the same as the saved one, the quotation's total equal to the prices added by hand, the PDF's layout page whole. The 3D timings are on a machine with no graphics card (about 1 frame a second for every office), so they compare the offices with each other, not with a laptop.

Found and fixed:

1. A small round café table drawn as a block named "ROUND TABLE" was read as a chair (one chair too many, the table missing). A block named as a table, desk or cabinet is never a chair now.
2. A meeting table in a wide boardroom whose name is written more than 3.5 m away became a shared desk. The block's own name ("MEETING TABLE", or a cabin word on a desk block) counts too now.
3. In the 2D editor, names of narrow rooms ran into each other on a large plan. Names and sizes now stay inside the room.
4. The review panel said "Rows tighter than our workstations" for rows of five a side at exactly 1.2 m a person. It now says "Rows with more seats than our workstations fit".

Found, for Nitish to decide:

- **Workstations priced on request.** FLEXI sharing comes two a side. A cluster of five a side (10 people on a 6 m desk) cannot be made from it, so it was kept at the drawn size with every seat, priced on request: on the 500-seat office that was 450 workstations, and the quotation total (₹89 lakh) left them all out. **Decided and built 22 Dec (Nitish):** such a cluster gets two FLEXI and one end table at the drawn size for the fifth person a side. The 500-seat office now totals ₹1,36,17,500 with 47 pieces on request (45 of them end tables), and the 60-desk office ₹19,49,100 (it was ₹13,25,100); the other three offices are unchanged. The table above still shows the totals of 21 Dec. A 1-a-side add-on or 6- and 10-seat modules in the catalogue (asked of Burosys already) would price the end pieces too.
- **Heavy 3D models: built and live 23 Dec.** A FLEXI sharing desk was 113,000 triangles, a cabin table 112,000, an ECHO chair 27,000, each copy drawn by itself and every shadow drawn again in every frame. Now the planner makes three lighter copies of each model in the browser and shows the lightest that cannot be told apart at its size on screen, draws all copies of a piece together, leaves out what is outside the view, and draws shadows again only when something moves. New products need nothing.

  | 500-seat office, one frame while turning the view | Before | Now |
  |---|---|---|
  | Triangles | 57.3 M | 1.2 M |
  | Draw calls | 15,535 | 1,116 |
  | Time on our test machine (no graphics card, small window) | 3.6 s | 0.3 s |

  The first frame after a piece moves also draws the shadows: 6 M triangles, 0.7 s on the same machine. (The table above, of 21 Dec, was measured before the end pieces of 22 Dec and in another way.) Pictures with the full and the light models were compared close up, of the whole office and from above. **Still to do: try the 500-seat office on an ordinary office laptop.**

## 3. Catalogue from the client's sheet

The client's price list has about 700 lines: the same products in other sizes, colours and legs. Today the catalogue is 13 products in `src/catalog/products.ts`, and every new one goes through us.

**The sheet** (template: [`docs/catalogue-sheet-template.csv`](../catalogue-sheet-template.csv)). One line per size and type that has its own price. Colours are not lines.

| Column | Meaning |
|---|---|
| Burosys code | Their SKU |
| Product name | As the customer should read it |
| Category | Workstation, Cabin table, Meeting table, Chair, Executive chair, Café, Lounge, Storage, Extra |
| **Family** | Lines that are the same product in another size or type share one family name |
| Type | What sets this line apart in its family besides size, e.g. "Sharing", "Angular leg". Shown as a choice |
| Width, Depth, Height (mm) | Of the whole piece |
| Seats | People it seats |
| Price (INR, before GST) and Price is per | "piece" or "user" |
| **Tier** | Essential, Performance or Signature |
| **Show in planner** | Yes or No. One or two types per product, not all 700 |
| **3D model name** | One model per family (per type when the shape differs, as with legs) |
| Colours | The finishes it comes in, when the price is the same |
| Lead time, Website page | Optional |

**Import** (`npm run catalogue`, no new package: the sheet is saved as CSV): checks every line (no size, a code twice, a price that is not a number, a family in two categories, a model that is missing) and prints what it left out; writes the data the catalogue reads.

**In the planner:** one card per family. The piece's card has the sizes and types as choices, and the price follows. Sizes of one family share its 3D model (`"stretch": true`). Each line is still a `Product`, so collision, rules, CAD matching and the quotation need no change.

**Not now:** an admin page, a database. Revisit when the client adds products weekly.

**Open:** is a 6-seat workstation three 2-seat modules joined, or its own product and price? Who makes the 3D models for the new families, and by when?

## 4. Change all at once

The client's case: 64 workstations with straight legs, the customer picks angular legs. Today each piece is switched one at a time (`swapPiece`).

- BOQ tab: each line gets "Change all 64". Pick the product; it says "64 will change, 2 do not fit"; one undo step.
- Scope: the whole office, or one room.
- The piece's card: "Switch to" gets "all 64 like this".
- Built on `swapPiece`, so finishes, wall backing and chairs are kept as they are today.
- Later: picking several pieces by hand. The client said customers usually change them all.

**Built 21 Dec.** `swapEvery` and `copiesOf` in `src/state/swap.ts` (each copy through `swapPiece`; a copy with no room within a metre stays as it was), store action `swapAllOf(sku, to, roomId?)`, one undo step. BOQ tab: a kept-lit line has "Change all 64 to another product": the products of its kind, "Where" (the whole office or a room that holds copies, shown when there are two or more), then "62 will change. 2 have no room where they stand and stay as … The office will seat 72 fewer people" and "Change 62". The piece's card: "This one / All 64" beside "Switch to". 120 desks change in about 0.1 s. Checked in the app on the 15,000 sq ft stress office (36 FLEXI sharing to non-sharing and back with Undo) and on a phone. With today's catalogue only workstations, lounge and storage have a second product to change to; chairs, cabin and meeting tables will once the sheet is imported.

## 5. Fewer steps

The flow only; the look comes last (step 9).

- A CAD file that reads cleanly opens straight in 3D. The 2D screen stays one click away. Pictures and PDFs still stop at 2D, because their reading needs a check.
- One clear next action on the view: "Furnish this office for me" when the plan is empty; "Change all" or "Upgrade" when it is furnished.
- Go through every control on the screen and list what can go.
- **A prototype first**, as with the phone layout. Nitish approves before it is built.

**Built 23 Dec**, as Nitish approved it in the prototype of 22 Dec:

- A CAD drawing that reads cleanly opens straight in 3D with a note of what was read ("8 rooms, 8 doors and 90 pieces, to scale") and a link to the 2D plan. A drawing with no outer walls, and every picture or PDF, still opens in 2D. File to quotation goes from 4 clicks to 3; with nothing drawn and "Furnish it for me", from 6 to 5.
- One next step on the view, as a bar between the toolbar and the panel (on a phone, above the products): "7 pieces priced on request: Review them" for a drawing; "This office is empty: Furnish it for me" for an empty plan; after furnishing, what was done and "Try another style".
- Off the screen, still one click away: New plan and the team card (a ⋯ menu), the Layout check bar when all is clear, the "Pick a piece" hint after the first piece, the three number boxes (one line), the Whole office button (first in the room list), the drawing's review and bill of quantities (top of the BOQ tab, not under the total on every tab), and the View tab's copies of Cut-away and Edit floor plan.
- Counted on today's screens with a 60-desk CAD office: 21 controls on the 2D screen, 31 on the 3D screen's first tab.
- "Try another style" takes back only what "Furnish it for me" placed, then furnishes the same rooms again. Pieces the customer added, copies included, stay, and the new furniture goes round them. A chair at a desk that goes, goes with it.

Three small things the prototype did not show: a drawing in which no door was found also opens in 2D; once the bar is closed ("Not now", or ×), furnishing stays in the ⋯ menu; and after furnishing, a room still empty is not offered again, because it was tried.

## 6. "Furnish this office for me"

**Built 21 Dec.**

- "Looks" are now called **Design styles** everywhere the customer reads them: the Finishes tab, the team chat, the toasts, the quotation's line about the team ("Warm Minimal style") and the leads' CSV column ("Design style").
- A design style also says how the open office is laid out (`LAYOUTS` in `src/state/furnish.ts`): sharing desks or desks facing one way, how many desks stand end to end before a walkway, and extra space between rows on top of the planning guidance.

  | Style | Desks | Group | Rows |
  |---|---|---|---|
  | Warm Minimal | sharing | 2 | easy walkways (+0.3 m) |
  | Corporate Classic | facing one way | 3 | easy walkways (+0.2 m) |
  | Tech Bold | sharing | 4 | close rows |
  | Creative Colour | sharing | 3 | wide walkways (+0.4 m) |
  | Calm Care | sharing | 2 | wide walkways (+0.6 m) |
  | Industrial | sharing | 3 | close rows |

- The Products tab shows a card "Furnish this office for me" while any room it furnishes is empty. "Choose a style" lists the styles (those that suit the customer's industry first), each with its picture and its layout in a few words. **One click on a style furnishes every empty room and puts the whole office in that style's colours, in one undo step.** On a phone the sheet folds down afterwards so the office is seen.
- By our own rules, **no AI**: `furnishOffice` in `src/state/furnish.ts` (pure; the store's `furnishIn`).
  - Open office: rows of workstations, the middle row first, walkways of 1.2 m at the row ends and between groups, every seat 1.07 m from the wall behind it, rows 1.83 m back to back. Clear of doors and columns: each piece is checked against the planning guidance as it is placed (`checkPlacement`), so a spot inside a door's clearance is skipped. Both directions of row and both kinds of desk are tried; the style's kind stays unless the other seats 1.5 times as many (a shallow room fits desks facing one way better).
  - Cabin: the cabin table, the person facing the door, two visitor chairs across, storage on the wall farthest from the door.
  - Meeting and conference room: the largest meeting table that fits with all its chairs, in the middle, along the room.
  - Reception and lounge: a sofa on the wall farthest from the door, a centre table in front, armchairs beside it.
  - Pantries, toilets, stores, service rooms and corridors stay empty (no café tables in the catalogue yet).
  - A room that already has furniture is left as it is.
  - Last, the whole office is put through the Layout check; a piece it would name is taken out with its chairs. **The test (`tests/furnish.test.ts`): the five stress offices, emptied, furnished in every style, give no Layout-check warnings.**
- **Team size**: when the team chat knows it, the open office stops there (cabins count) and the toast says so: "We stopped at 49 for your team of 26–50; there is room for 353", or "Only 48 fit; your team is 51–100". Without it the card offers "Tell us your team size".
- Results (desks for people; the drawn layouts of these offices were sparse, so the planner fits more):

  | Office | Warm Minimal | Corporate Classic | Tech Bold | Calm Care | Time |
  |---|---|---|---|---|---|
  | 1,550 sq ft | 11 | 11 | 13 | 9 | 0.05 s |
  | 5,300 sq ft | 95 | 93 | 127 | 83 | 0.2 s |
  | 15,100 sq ft | 353 | 351 | 473 | 269 | 0.4 s |
  | 3,400 sq ft (5 cabins) | 25 | 25 | 29 | 25 | 0.15 s |
  | 49,900 sq ft | 1,218 | 1,154 | 1,526 | 1,046 | 1.6 s |

  In the browser the 15,100 sq ft office takes 1.3 s to furnish and about 2 s more to draw its 479 pieces (dev build, software graphics).
- With one range in the catalogue every style places the same desks. They differ once step 3 brings more ranges, with no change here: the products are picked from the catalogue by category and size (`pick`).
- Open: Tech Bold and Industrial fill a floor at about 33 sq ft a person, which is tight for most Indian offices (50–70 sq ft is usual). Ask the client whether the close styles should keep the planning guidance's minimum or add space.

## 7 to 9

- **Tiers:** the plan is in [`later-features.md`](later-features.md#item-13-price-tiers-and-elevate-the-experience). It uses step 4's code and the Tier column of step 3. Names agreed on the call: Essential, Performance, Signature.
- **AI brief** ("5,000 sq ft, 60 workstations, 2 meeting rooms, 4 cabins, 35 lakh"): the AI only turns the words into a list; step 6 places it. A one-day test with an honest report. To offer it to customers, the client must relax two rules first: no AI in the chat (7 Dec) and never ask about budget.
  - **Test page built 23 Dec** (`/?brief` on a Vercel preview, never on the live site). The AI only returns a list; our own code draws a plain office, furnishes it, prices it and says what falls short. **Still to do: the paid run of the 20 test briefs.** The key is only in Vercel and previews ask for a Vercel sign-in, so Nitish runs it.
  - Our half, checked with the right lists for the 20 briefs: every office passes the Layout check. "5,000 sq ft, 60 workstations, 2 meeting rooms, 4 cabins" gets all of it, for ₹23,09,800 before GST.
  - **What the range lacks**, whatever the AI does: the only meeting table seats 8 and needs a room of 6.0 × 4.0 m (about 260 sq ft), so a 4-person room gets a table for 8 and a 12-person board room falls short; a pantry stays empty (no café tables); workstations come in twos and fours. Worth asking Burosys for with the catalogue sheet (step 3).
- **VR:** a one-day test on the client's headset in January. A showroom tool, not for customers. It was out of scope on 6 Dec; confirm it is back.
- **Voice:** only after steps 6 and 8.

## Decided on the call: not building

Acoustics, daylight, ergonomics scores, people walking about (simulation), "optimise for an objective", cut lists and production, a digital twin with a QR code on each desk. A layout score only if every number is one we measure (seats, area per seat, open checks). Three layout options come free once step 6 exists.

## Risks to raise with the client

- The client is building a "quick office" tool on their website that suggests furniture from a layout. Ask whether the planner replaces it, feeds it or sits beside it.
- Picture and PDF plans need credit on the AI account. Set a billing alert.
