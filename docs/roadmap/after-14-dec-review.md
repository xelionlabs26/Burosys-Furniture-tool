# Plan after the client call of 14 December 2026

The client sent a 16-page list of ideas (written by ChatGPT, which could not open the app: about half of it is already built) and went through it on a call on 14 Dec. They are away until January and review by WhatsApp. This is the agreed order of work (Nitish, 21 Dec). Their own summary of where we are: "let's get the basics, then add a layer", and "the final UI on mobile, iPad and web is the last stage".

## Order

| # | Step | Waiting on | Status |
|---|---|---|---|
| 0 | Send the client the catalogue sheet template; ask for the drawing that read badly | Nitish | Template made 21 Dec |
| 1 | Fix what they saw go wrong on the call | Their drawing, for the reading faults | Started 21 Dec (§1) |
| 2 | Stress test on five sizes of office, then fix what it finds | Nitish's OK for paid reads; real-device tests | Made-up offices done 21 Dec, 4 fixes (§2). Two findings to decide. Real drawings and pictures next |
| 3 | Catalogue import from the sheet | The filled sheet | Not started |
| 4 | Change all pieces of one kind at once | — | Built 21 Dec (§4) |
| 5 | Fewer steps on screen | Nitish's OK on a prototype | Not started |
| 6 | "Furnish this office for me" in a design style | — | Not started |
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

When their drawing arrives: keep it in `samples/`, reproduce each fault, and give each fix a test on a made-up drawing that has the same fault.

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

- **Workstations priced on request.** FLEXI sharing comes two a side. A cluster of five a side (10 people on a 6 m desk) cannot be made from it, so it is kept at the drawn size with every seat, priced on request. On the 500-seat office that is 450 workstations, and the quotation total (₹89 lakh) leaves them all out. A 1-a-side add-on or 6- and 10-seat modules in the catalogue would fix it (asked of Burosys already). The other way is to place FLEXI with fewer seats than drawn, which the review panel already offers per row.
- **Heavy 3D models.** A FLEXI sharing desk is 113,000 triangles, a cabin table 112,000, an ECHO chair 27,000. The 500-seat office draws 36 million triangles a frame (shadows and soft shading count the scene more than once). A plain office laptop will turn it slowly. The fix is a lighter copy of each model for big offices and far views (meshoptimizer's simplifier, already installed), and one draw call for all copies of a piece. About two days. Measure on a real laptop first.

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

## 6. "Furnish this office for me"

- "Looks" are renamed **Design styles**. A style now also says which furniture: the range, how close the rows are, what goes in the reception and the cabins.
- One click on a style furnishes every empty room, by our own rules. **No AI places or prices furniture.**
  - Open office: rows of workstations, walkways from the doors, round the columns.
  - Cabin: a table facing the door, visitor chairs, storage on a wall.
  - Meeting room: the largest table that fits with its chairs.
  - Reception: sofas. Pantry: café tables when the catalogue has them. Toilets, stores and service rooms: nothing.
- A pure function in `src/model/` (`furnishRoom`), tested without the browser. **The test: the result passes our own Layout check with no warnings.**
- A room that already has furniture is left alone. One undo step.
- When the team chat knows the team size it stops there, or says "48 fit; you asked for 60".
- With one range in the catalogue every style places the same desks. They differ once step 3 brings more ranges.

## 7 to 9

- **Tiers:** the plan is in [`later-features.md`](later-features.md#item-13-price-tiers-and-elevate-the-experience). It uses step 4's code and the Tier column of step 3. Names agreed on the call: Essential, Performance, Signature.
- **AI brief** ("5,000 sq ft, 60 workstations, 2 meeting rooms, 4 cabins, 35 lakh"): the AI only turns the words into a list; step 6 places it. A one-day test with an honest report. It needs the client to relax two rules first: no AI in the chat (7 Dec) and never ask about budget.
- **VR:** a one-day test on the client's headset in January. A showroom tool, not for customers. It was out of scope on 6 Dec; confirm it is back.
- **Voice:** only after steps 6 and 8.

## Decided on the call: not building

Acoustics, daylight, ergonomics scores, people walking about (simulation), "optimise for an objective", cut lists and production, a digital twin with a QR code on each desk. A layout score only if every number is one we measure (seats, area per seat, open checks). Three layout options come free once step 6 exists.

## Risks to raise with the client

- The client is building a "quick office" tool on their website that suggests furniture from a layout. Ask whether the planner replaces it, feeds it or sits beside it.
- Picture and PDF plans need credit on the AI account. Set a billing alert.
