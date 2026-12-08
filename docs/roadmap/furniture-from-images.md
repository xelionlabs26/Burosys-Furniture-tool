# Build plan: furniture from PDF and picture plans (item 7, phase 3)

Written 8 Dec 2026. **Status: built 8 Dec 2026** (steps 1–3, 5–7 of §6; §9 says how it differs). The measuring run (step 4) is ready in `tools/eval-furniture.mjs` and waits for an API key and Nitish's go-ahead.

A DXF or DWG opens with its furniture already placed (`cad-furniture-import.md`). A PDF or a picture of the same layout opens with rooms and doors only, so the customer furnishes it from scratch. Many customers will only have a PDF from their architect, so this is the bigger audience.

## 1. Goal

When a PDF or picture plan shows furniture, open it with the furniture placed, the same way a CAD file does:
- each desk row, sharing desk, cabin table, meeting table, round table, storage unit and sofa matched to the closest Burosys product by size and seats;
- rows FLEXI cannot seat kept at the drawn size with every seat (the 7 Dec rule);
- pieces standing clear of the walls (`clearOfWalls`);
- a bill of quantities, marked "read from a picture: please check";
- the review panel (`cad-furniture-import.md` §13) to fix what the reader got wrong.

It will be less exact than CAD. The note and the review panel must say so plainly: "We read the furniture from your picture. Check the counts before you rely on them."

## 2. Approach

**Reuse the CAD placing, feed it from the AI reader.** The CAD import works in two halves inside `findFurniture` (`src/ingest/cad/furniture.ts`): first it turns line work into shapes (desk and table outlines) and chairs; then step 7 places catalogue products for each shape, from its size and the chairs on each side. Only the first half is CAD-specific. So:

1. Split step 7 and what follows into its own function, `placeShapes(shapes, chairs, ctx)`, in a new file `src/ingest/place.ts`. `ctx` gives what it now takes from the drawing: `wallGap(point, direction)` (distance to a wall) and `isMeeting(point)` (a room named or typed for meetings). For CAD it is built from the line work and labels, as today. For a picture it is built from the plan the reader returned (`deriveWalls`, room types).
2. Ask the AI reader for the furniture as **rectangles with seats per side**, not single chairs. Counting chair symbols is where a picture reader is weakest; "this desk has 3 people on its top side" is easier and is all the placing needs. Turn each side's count into evenly spaced chairs facing the desk, then call `placeShapes`.

**A second call, in parallel with the rooms.** The rooms call already takes 30–60 s. Adding furniture to the same answer would make it longer and riskier. Instead `api/parse-plan.ts` takes a `task` field: `rooms` (today's call, the default) or `furniture`. `Start.tsx` sends both at once. The rooms open as soon as they are ready; the furniture follows. If the furniture call fails, the plan still opens, with "We could not read the furniture this time" in the note.

## 3. The furniture answer

Same image as the rooms call. A Zod schema like the rooms one:

```ts
const Piece = z.object({
  kind: z.enum(['desk-row', 'sharing', 'cabin-table', 'meeting-table', 'round-table', 'storage', 'sofa', 'other']),
  // the outline, in the same 0–1000 image units as rooms
  x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number(),
  // people seated along each side of the outline, as seen on the drawing
  seats_top: z.number().int(), seats_bottom: z.number().int(), seats_left: z.number().int(), seats_right: z.number().int(),
  note: z.string().nullable().describe('text printed on or beside it, e.g. "FULL HT STORAGE"'),
});
const Furniture = z.object({ pieces: z.array(Piece), loose_chairs: z.array(z.object({ x: z.number(), y: z.number() })), notes: z.string() });
```

- Axis-aligned outlines only. Plans are almost always drawn that way; an angled piece comes back as its bounding box, which the note mentions.
- Two rows back to back drawn as one block are one `sharing` piece.
- `loose_chairs` are chairs at no desk (waiting areas, training rows).
- The prompt explains the kinds with the sizes we expect (a row is 0.6–0.75 m deep, a sharing desk 1.2–1.5 m, storage 0.4–0.6 m) and asks it to leave out doors, toilets, plants and text.

In the browser, `src/ingest/imageFurniture.ts` turns the answer into metres with the same scale as the rooms (`widthM`), drops pieces outside every room or smaller than 0.3 m, builds the shapes and chairs, and calls `placeShapes`.

## 4. Cost, time and guards

- Each plan becomes two paid calls. The guards in `api/parse-plan.ts` count calls: raise the visitor limit from 8 to 16 calls in 10 minutes, and count both in `PLAN_MAX_PER_HOUR`. A `furniture` call is refused unless the same visitor made a `rooms` call in the last 10 minutes, so it cannot be used on its own.
- Set its `max_tokens` to 16,000; a 100-piece office is about 6,000 output tokens.
- Measure the time on real plans. If the furniture call runs past the 60 s `maxDuration`, raise it in `vercel.json` if the Vercel plan allows, or stream the answer.
- The waiting-time chat already covers a long read. When rooms are ready before furniture, the start screen says "Your rooms are ready. Placing your furniture…" and opens the 2D editor when both are in, or rooms alone after 90 s.
- The monthly spend limit on the Anthropic account stays the real ceiling. Nitish should know the cost per plan roughly doubles for plans with furniture.

## 5. How we know it works

We already have exact answers for one layout: the client's reference DXF, read by the CAD import. Use it as the measuring stick.

1. Render `samples/reference-layout.dxf` to a PNG and to a PDF **without the text layers** (walls, doors and furniture only; drawing labels never go to the AI reader). `fromCad` already draws the plan; add a test-only option to include furniture strokes.
2. Run the furniture reader on both. Compare with the CAD result: pieces per kind, seats per kind, and how far each piece lands from its CAD twin.
3. Aim: seats within 10 %, pieces per kind within 15 %, 80 % of pieces within 0.3 m of where they are drawn. Below that, improve the prompt before building the UI.
4. Repeat on two or three real PDF layouts from other customers if Nitish can share some (in `samples/`, never committed).

This step makes paid calls. **Ask Nitish before running it**, and say roughly how many calls.

Written as `tools/eval-furniture.mjs` (next to the other hand-run tools), run by hand, never by `npm test`. Unit tests use a saved, made-up answer (`tests/fixtures/furniture-answer.json`) so they need no key.

## 6. Step-by-step for Claude Code

1. **Split `placeShapes` out of `findFurniture`** with no change in behaviour. Before splitting, save the CAD import's output for every file in `samples/` to a git-ignored folder; after, compare: it must be identical. All of `tests/cad.test.ts` must pass unchanged.
2. **The `furniture` task** in `api/parse-plan.ts`: schema, prompt, guards (§4). Tests in `tests/guard.test.ts`: a `furniture` call with no earlier `rooms` call is refused; unknown `task` values are refused.
3. **`imageFurniture.ts`**: the answer to shapes and chairs, then `placeShapes`. Tests with the saved fixture: a row with 3 seats on top becomes a run with 3 chairs facing it; a sharing desk with 4 and 4 becomes FLEXI sharing or the drawn size by the 7 Dec rule; a piece outside the rooms is dropped.
4. **The measuring run** (§5), after asking Nitish. Write the numbers into §8 of this file.
5. **`Start.tsx`**: both calls in parallel; furniture into `design.items` through `fitted()`; a bill of quantities with `from: 'picture'`, so `BoqDialog` and the review panel say it was read from a picture.
6. **Check in the app** with Playwright against `npm run dev` on the rendered reference PNG and PDF. With no key in the container, check the flow with the API call routed to the saved fixture.
7. **Docs**: `CLAUDE.md` (plan-reading bullet and roadmap table), `README.md`, and the status at the top of `cad-furniture-import.md`. Merge only when Nitish says "merge".

## 7. Open points
- Build the review panel first (`cad-furniture-import.md` §13). Furniture read from a picture needs it more than CAD does.
- Hand-drawn or photographed plans: out of scope. The reader may try; the note says the result is rough.
- Should the customer be able to turn the furniture reading off ("Rooms only, I'll furnish myself")? Proposed: a checkbox on the start screen, on by default. It also saves the second call.

## 8. Results of the measuring run

Not run yet. On the reference layout the CAD import gives 84 chairs, and pieces by kind: run 6, sharing 3, cabin 6, meeting 2, round 2, storage 9, sofa 1, other 16. The picture for the reader (line work only, no text) is made by the first stage of the script.

## 9. As built (8 Dec 2026)

- **Split**: `placeShapes(shapes, chairs, ctx)` in `src/ingest/place.ts`, with `ctx = { catalog, wallGap, isMeeting, blocks }`. A shape knows it was two rows merged (`pair`) or a sofa (`sofa`) instead of the CAD reader's maps. The CAD import's output on the reference DXF and DWG was compared before and after: identical.
- **Server**: `task` is `rooms` (default) or `furniture`; anything else gets 400. The schema is as in §3, plus `facing` for loose chairs. **Not built: "a furniture call is refused unless the same visitor made a rooms call".** The two calls go out together, and the counts live in each server instance, so the furniture call can reach an instance that never saw the rooms call and would be refused at random. A furniture call alone costs no more than a rooms call alone, and both count against the same limits: 16 calls a visitor in 10 minutes, and `PLAN_MAX_PER_HOUR` (now 120 calls, so the same 60 plans an hour as before).
- **Picture to shapes** (`src/ingest/imageFurniture.ts`): an outline becomes a shape along its longer side; each side's people become chairs 0.4 m out from the edge, evenly spaced, facing the piece. Pieces smaller than 0.3 m, larger than 14 m or outside every room are dropped. `isMeeting` is true for a `meeting-table` or a piece in a meeting or conference room. Storage takes its note (or "storage"), so "FULL HT" picks full-height units.
- **Start screen**: both calls at once; "Your rooms are ready. Placing your furniture…" while the furniture is still coming; rooms alone 90 s after the start. The note says "We read your furniture from the picture too … Check the counts before you rely on them." The bill of quantities has `from: 'picture'`, kept by `cleanDesign`, and the dialog says it was read from a picture.
- **Checked** with a saved, made-up answer (`tests/fixtures/furniture-answer.json`, test in `tests/cad.test.ts`), and in the app with both calls routed to saved answers: the plan opens furnished; a failed furniture call opens the rooms with the note.
- **Still open**: the measuring run; the time a real furniture call takes against the 60 s limit in `vercel.json`; the "Rooms only" checkbox (§7) is not built.
