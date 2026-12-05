# Build plan: space-planning rules (items 1–4)

Status: planned. Owner: Claude Code, following the steps at the end.
Read first: `CLAUDE.md` (conventions), `src/model/placement.ts`, `src/model/walls.ts`, `src/catalog/products.ts` (slots), `src/three/engine.ts` (`updateGhost`, `move`, `up`, rotate at `blockedBy(... r)`), `src/state/store.ts`.

## 1. What the client asked for

From the 4 Dec 2026 review (`README.md` items 1–4):

1. **Seat to wall:** from the desk edge where a person sits to the wall behind them, at least 3–3.5 ft.
2. **Back to back:** two rows of people sitting back to back need at least 6 ft between the desk edges. "They should not be able to do this."
3. **Doors:** furniture at least 4 ft from a door; nobody seated right beside a door as you walk in.
4. **Aisles:** a minimum walkway between rows, and a way to measure gaps in the 2D plan.

Goal: the planner behaves like an experienced space planner. It stops or flags layouts a Burosys designer would reject, says why in plain words with numbers, and shows the zones it is protecting.

## 2. Rule values

All values live in one place, `src/model/rules.ts` → `RULES`, in metres. The UI always shows metres with feet: "1.07 m (3′6″)". Values marked *confirm* wait for open question Q3/Q4 in `README.md`; until answered, build with the defaults below.

| Key | Default | Feet | Meaning | Source / note |
|---|---|---|---|---|
| `seatToWall` | 1.07 | 3′6″ | Seat-side desk edge to any wall, or to the body of another piece (storage, a desk's back) | Client: 3–3.5 ft. *Confirm.* See research notes §9. |
| `backToBack` | 1.83 | 6′0″ | Seat-side edge to seat-side edge when two people sit back to back | Client: 6 ft |
| `doorDepth` | 1.22 | 4′0″ | Clear depth in front of a door, on every side that has a room | Client: 4 ft |
| `doorSide` | 0.30 | 1′0″ | Extra clear width beyond each side of the door leaf | Latch-side manoeuvring space; see §9 |
| `seatBesideDoor` | 0.60 | 2′0″ | A seat zone must stay this far (along the wall) from a door zone | Client: "not seated right next to the door" |
| `minGap` | 0.90 | 3′0″ | Narrowest gap between two pieces that still counts as a walkway; smaller gaps (except pieces touching) are flagged | *Confirm* (client gave no value) |
| `touching` | 0.05 | — | Pieces closer than this are one cluster (modular pieces snapped together) | Existing snap tolerance |
| `appliesTo` | `['workstations', 'desks', 'tables']` | — | Categories whose seats get rules 1–2 | *Confirm* (Q4) |

Severity per rule, `RULES.severity`: `'block' | 'warn'`. Defaults until Q3 is answered:
- `seat-wall`, `seat-piece`, `back-to-back`, `door`: **block**
- `seat-door`, `aisle`: **warn**

A toggle **Planning rules: on/off** (like Snap) switches everything off for designers who must break a rule. Default on, saved with the other settings.

## 3. Definitions

**Seat side.** A side of a desk or table where people sit, in the product's own frame: an edge segment `(a, b)` on the piece and an outward unit normal `n` (pointing from the desk towards the person's back).

Derived automatically from `Product.slots` by `seatSidesOf(p)`, memoised per sku:
- A slot `[x, z, rot]` seats a person facing `f = (sin rot, cos rot)` (chairs face +z; π faces −z). The outward direction is `−f`, rounded to the nearest of ±x, ±z.
- Group slots by outward direction. For each group, if every slot lies **outside** the footprint rectangle on that side, the seat edge is the footprint's edge on that side, full length (for example `flexi-linear-2`: +z edge, 2.4 m; `flexi-sharing-4`: +z and −z edges).
- If any slot lies **inside** the footprint (L-shaped pieces such as `loop-cabin`, where the chair sits in the inner corner), the product **must** declare its seat sides by hand in `products.ts`: new optional field `seatSides?: { a: [x, z]; b: [x, z]; n: [x, z] }[]`. For `loop-cabin` the edge is the front of the 750-deep top: `a = [-0.47, -0.14]`, `b = [0.9, -0.14]`, `n = [0, 1]`. Check these numbers against the model before committing.
- Round tables (`p.round`) have no seat sides in this phase.
- A unit test asserts every product in `appliesTo` with `slots` resolves to at least one seat side, so a new product cannot silently skip the rules.

**World transform.** The same as `addChairs` in `store.ts`: local `(lx, lz)` → world `(x + c·lx + s·lz, z − s·lx + c·lz)`, `c = cos r`, `s = sin r`. Normals rotate the same way without the translation.

**Zones** (oriented rectangles, the existing `OBB` type from `placement.ts`):
- `seatZone(side, depth)`: one edge is the seat edge, extending `depth` outward along `n`.
- `doorZone(opening)`: for `door` and `glassdoor` only, a rectangle along the wall of length `w + 2·doorSide`, `doorDepth` deep, on **each side of the wall that has a room** (`roomAt` probe 5 cm off the wall). An exterior door gets its inside zone only. Doors have no stored swing direction, so both sides are protected.
- `entryZone(opening)`: the door zone widened by `seatBesideDoor` on both ends along the wall.

**Obstacles.**
- Walls are the solid runs of `wallsOf(plan)` (`solidRuns` in `placement.ts`; `open` runs are not walls; windows and glazing are).
- Furniture bodies are the footprints of items that are not `flat` and not `tuck`. Chairs are ignored by rules 1, 2 and 4 (they move), but chairs **do** count for rule 3 (a chair in a doorway is still in the way).

## 4. The checks

Each check returns `Violation` objects; nothing in `rules.ts` imports three.js or React.

```ts
export type RuleId = 'seat-wall' | 'seat-piece' | 'back-to-back' | 'door' | 'seat-door' | 'aisle';
export interface Violation {
  rule: RuleId;
  severity: 'block' | 'warn';
  itemId: string;            // the piece the rule protects or that breaks it
  otherId?: string;          // second piece, if any
  openingId?: string;        // the door, for door rules
  measured: number;          // metres, the actual clearance (0 when overlapping)
  required: number;          // metres
  at: [x: number, z: number];// where to draw the label (middle of the shortfall)
  key: string;               // stable id, e.g. "back-to-back:f12:f19"
}
```

1. **seat-wall**: `seatZone(side, seatToWall)` overlaps a wall run. `measured` = shortest distance from the seat edge segment to that wall rectangle.
2. **back-to-back**: sides A (item i) and B (item j ≠ i) with `nA · nB < −0.98`. Each edge lies in front of the other: `(mid(B) − mid(A)) · nA > 0`. Their edges overlap sideways by more than 0.10 m when projected on the edge direction. `measured` = gap between the edges along `nA`; fails if `< backToBack`.
3. **seat-piece**: `seatZone(side, seatToWall)` overlaps the body of another piece. Skip the pair if back-to-back already reported it, so only the stricter rule shows.
4. **door**: any non-flat footprint (chairs included) overlaps a `doorZone`. `measured` = distance from the footprint to the door opening segment.
5. **seat-door**: a `seatZone(side, 0.75)` (just the chair space) overlaps an `entryZone`.
6. **aisle**: two furniture bodies whose distance is between `touching` and `minGap`. Skip pairs already reported by another rule. Warn only.

Geometry helpers, in `rules.ts`:
- `polyDistance(a: OBB, b: OBB)`: 0 if the existing SAT `overlap` says they overlap; else the minimum vertex-to-edge distance in both directions (exact for convex quads).
- `segmentRectDistance(p, q, rect)`.
- Reuse `obb`, `corners`, `overlap` and `solidRuns` from `placement.ts`: export them instead of copying.

Public API:

```ts
/** every violation in the design (cached per design object, like wallsOf) */
export function checkDesign(w: World): Violation[];
/** violations that involve a piece if it stood at (x, z, r): its own seat zones, other pieces' zones it would enter, doors */
export function checkPlacement(w: World, it: Pick<Item, 'id' | 'sku'>, x: number, z: number, r: number): Violation[];
export const fmtLen: (m: number) => string; // "1.07 m (3′6″)"
```

`checkPlacement` must be symmetric. Placing desk A next to desk B can break **B's** seat zone even when A's own zones are clear.

Performance target: `checkPlacement` under 1 ms for 300 items on a laptop, because it runs on every pointer move. Pre-compute the world's seat sides, zones and door zones once per design (WeakMap on the design object). Test only the nearby pieces: pieces within `max(backToBack, seatToWall) + piece size`.

## 5. How the rules act

| Action | Rules on | Code |
|---|---|---|
| Placing a new piece (ghost) | A `block` violation turns the ghost red (`GHOST_BAD`); a click shows a toast naming the rule and the numbers instead of placing | `engine.updateGhost`, `engine.up` |
| Dragging a piece | It glides along the limit and stops there, like it stops at walls today. If the piece already broke a rule when the drag began (an imported layout), only **new** blocking violations stop it | `resolveMove` → `blockedBy(..., { rules })` |
| Rotating (R key, menu) | Refused if it creates a new blocking violation; toast | engine rotate path (`blockedBy(... r)`) |
| Copy | `freeSpotNear` looks for a spot with no blocking violation | `store.copyItem` |
| Add chairs | Unchanged, except a chair is not placed inside a door zone | `store.addChairs` |
| Imported layouts (CAD, item 7) | Never moved automatically; every violation is listed | `checkDesign` |
| Rules off | Everything as today | — |

**Rule snapping** (makes it feel intelligent): in `snapTarget`, when a seat side is within 0.15 m short of `seatToWall` or `backToBack`, move the piece out to exactly the limit. Do the same for door zones. The piece then "clicks" to the right distance instead of stopping 2 cm short on the 5 cm grid.

Toast wording (keep this style):
- "Leave 1.07 m (3′6″) behind a seat. This one is 0.85 m (2′9″) from the wall."
- "Back-to-back desks need 1.83 m (6′) between them. These are 1.40 m (4′7″) apart."
- "Keep 1.22 m (4′) clear in front of doors."
- Warnings start with "Check:", e.g. "Check: the walkway here is 0.70 m (2′4″); 0.90 m (3′) is the usual minimum."

## 6. What the user sees

- **While placing or dragging** a piece with seat sides: its seat zones on the floor as soft translucent rectangles, `seatToWall` deep. Neutral grey when clear, red where they break a rule. A small label at the shortfall reads "0.85 m — needs 1.07 m".
- **While placing anything:** door zones as light red hatched areas on both sides of each door.
- **Selected piece with a problem:** a red outline instead of the accent outline, and the reason in its action menu.
- **Plan check:** a line in the Furnish tab, "Layout check: all clear" or "3 things to look at". It opens a list; clicking an entry selects the piece and moves the camera to it. This matters most after a CAD import.
- **Settings:** a "Planning rules" checkbox in the View tab next to "Snapping", and a toolbar button like "Snap on".

Implementation: new `src/three/zones.ts` builds floor overlays (flat `PlaneGeometry` quads at y = 0.012, `depthWrite: false`, under the outline ring). Labels are HTML elements positioned with `engine.project(x, 0.02, z)`, the same way the action menu is positioned today. Rebuild overlays only when the ghost or dragged piece moves to a new snapped spot, not every frame.

## 7. Item 4's measuring: the 2D furniture layer (phase 2)

The 2D editor (`src/ui/PlanEditor.tsx`) draws rooms and openings but **no furniture**. The client expects to see in 2D what is placed in 3D, and to measure aisles there. Item 14 (2D plan in the quotation) needs the same drawing. Build it once:

1. **`src/ui/plan2d/drawFurniture.ts`.** Draws each item as its footprint, an outline plus a light fill. Chairs are drawn as small rounded squares, and each desk's seat edge as a thicker line. It works on both the editor's canvas/SVG and an offscreen canvas for the PDF.
2. **A read-only furniture layer in `PlanEditor`,** shown by default with a toggle. Items are not editable there in this phase.
3. **Measure tool.** Click two points to get a distance in m and ft. Hover a selected piece to see dimension lines to the nearest wall or piece in its four directions. Overlay the seat zones and door zones with the same colours as in 3D.
4. **Re-use `drawFurniture` for item 14.**

## 8. Tests

Add `tests/rules.test.ts`, in the style of `tests/model.test.ts`. Use a 10 × 8 m room plan with one door, and the real `PRODUCT` footprints through `fp`. Every case states its numbers:

1. `flexi-linear-2` (seat side +z) at r = 0, seat edge 0.50 m from the south wall → `seat-wall`, measured ≈ 0.50, block. At 1.10 m → no violation.
2. The same desk rotated π/2 and π: the seat side follows the rotation (regression test for the transform).
3. Two `flexi-linear-2` back to back (seat sides facing each other's backs), edge gap 1.40 m → `back-to-back` 1.40; gap 1.90 → clear.
4. `flexi-sharing-4` (seats both sides) alone in the room centre → clear; next to a wall at 0.6 m on either long side → `seat-wall`.
5. Two desks facing the same way, the second 1.00 m in front of the first's seat side → `seat-piece` (seat zone hits the other desk's back).
6. Offset back-to-back desks whose edges overlap sideways by only 0.05 m → not back-to-back (sideways overlap threshold).
7. Storage unit 0.5 m in front of an interior door, on either side → `door`; 1.5 m away → clear. Exterior door: only the inside is protected.
8. A desk whose seat zone ends 0.3 m beside a door zone, along the wall → `seat-door` (warn).
9. Desk and storage 0.60 m apart → `aisle` (warn); 0.02 m apart → touching, clear; 1.00 m → clear.
10. A chair (`echo`) in a seat zone → ignored; a chair in a door zone → `door`.
11. `checkPlacement` symmetry: placing B so it breaks A's seat zone reports a violation with `itemId` A.
12. `loop-cabin` uses its hand-declared seat side; every product in `appliesTo` with slots resolves seat sides.
13. `fmtLen(1.07)` → "1.07 m (3′6″)", `fmtLen(1.83)` → "1.83 m (6′0″)".
14. With rules on, `resolveMove` dragging a desk towards a wall stops with the seat edge at ≥ 1.07 m. With rules off, it reaches the wall.
15. Performance: `checkPlacement` with 300 random desks, under 5 ms per call in the test environment (generous, to stay stable in CI).

## 9. Research notes

Filled in from the standards research (see "Sources" below); keep the table in §2 in step with it.

<!-- research-notes -->

## 10. Step-by-step for Claude Code

Work on a feature branch. After each step: `npm test`, `npx tsc --noEmit`, commit with a clear message.

1. **Read** `CLAUDE.md`, this file, and the answers to Q3/Q4 in `README.md`. If they are still unanswered, use the defaults in §2 and say so in the commit message.
2. **Export geometry** from `placement.ts` (`obb`, `corners`, `overlap`, `solidRuns`, `OBB`). No behaviour change; existing tests pass.
3. **Create `src/model/rules.ts`** with `RULES`, `fmtLen`, `seatSidesOf` (plus the `seatSides` field in `Product` and its value for `loop-cabin`), the zone builders and the distance helpers. Write tests 1, 2, 12 and 13 first, then make them pass.
4. **Implement the checks** in this order: `seat-wall`, `back-to-back`, `seat-piece`, `door`, `seat-door`, `aisle`. Add the matching tests (3–11) as you go. Then `checkDesign` (cached) and the symmetric `checkPlacement`.
5. **Wire into placement:** `blockedBy(w, it, x, z, r, opts?)` returns `'rule'` when a blocking violation is new. Thread the option through `resolveMove` and `freeSpotNear`. Add `rules: boolean` + `toggleRules()` to the store (persisted like `snap`) and pass it in from `worldOf` callers. Write test 14.
6. **Engine:** the ghost colour and click refusal with toast, drag gliding, rotate refusal, Copy, Add chairs (door zones only).
7. **Overlays:** `src/three/zones.ts` for seat zones and door zones with labels. Show them only while placing, dragging or selecting.
8. **Rule snapping** in `snapTarget`.
9. **UI:** the View-tab checkbox, the toolbar button, and the "Layout check" line and list.
10. **Check in the app** with a Playwright script against `npm run dev` (`window.__planner` gives `store` and `engine`). Place a desk 0.5 m from a wall: it should be refused with the toast. Drag a desk towards another back to back: it should stop at 1.83 m. Try a door zone. Take screenshots of each and look at them. Then run test 15 for speed.
11. **Commit, push, and update** the status in `CLAUDE.md` and `README.md`. Do not merge until Nitish says "merge".
12. **Phase 2:** the 2D furniture layer and measure tool (§7), together with item 14.

## 11. Out of scope for now
- Round tables' radial clearances; storage door/drawer opening clearances (about 0.9–1.0 m in front of storage is common; add as a rule later if the client asks).
- Fire-code egress compliance. These rules are planning guidance, not a code check; the UI must not claim code compliance.
- Door swing direction (not stored; both sides are protected). CAD import (item 7) can read swings from door blocks later.
