# Roomtone — reverse-engineering report

Reference app: <https://madebysourasith-sudo.github.io/roomtone/> (analysed 2026-11-30).
Purpose: understand how it works so we can build an office-furniture planner (floor plan in → isometric 3D → stage with catalogue furniture → quotation).

## Evidence and method

| Source | What it gave us |
| --- | --- |
| Shipped artifact: `index.html`, 308,930 bytes, fetched over HTTPS | The whole app. One HTML file: inline CSS, an import map, and one 1,925-line ES module (267,975 chars). Not minified; original comments intact. |
| REA static analysis (`rea-agents` CLI, `analyze-javascript-application`) | Evidence `ev_42bce11b…ebdc72e` (full) / `ev_b6faa123…e20278` (summary). 4 files inventoried, 2 JS sources parsed completely, 70,079 AST nodes, 0 parse failures. Semantic graph is **partial** (hit the 20,000-node-per-file ceiling), so the graph cannot be used to prove absence of anything. |
| Direct source reading of the module | The architecture and algorithms below. |
| Walkthrough video (53 s screen recording, 2502×1220) | Runtime behaviour of Furnish, Style, Lighting tabs, wall modes and orbiting. |

Labels used below: **[observed]** = read in the shipped source or seen in the video; **[inferred]** = my conclusion from that; **[unknown]** = not established.

REA MCP tools were not connected in this session, so REA ran through its CLI. The page was never executed by us; the video is the only runtime evidence.

## The headline finding

**Roomtone does not convert an image or CAD file into 3D.** [observed] The source contains no file input, no `FileReader`, no drag-and-drop upload, no `fetch`/XHR/WebSocket call of its own, and no backend. A layout comes from exactly two places:

1. five hard-coded plans (`studio`, `onebed`, `twobed`, `threebed`, `loft`), and
2. a "build mode" where the user draws rectangular rooms on a grid and drops doors/windows onto walls.

So the "upload a plan, get an isometric view instantly" step is **new work** for our product, not something to copy. Everything after that step (3D shell, staging, finishes, pricing) has a direct model in Roomtone.

## Architecture [observed]

- **Zero build, zero backend.** Static page on GitHub Pages. Dependencies come from jsDelivr through an import map: `three@0.170.0`, `postprocessing@6.36.4` (mapped but the passes used are three's own), `n8ao@1.9.4`.
- **Persistence is `localStorage` only**: `roomtone.auto` (autosave of the current design), `roomtone.homes` (named saves with a JPEG thumbnail), `roomtone.slot`, `roomtone.intro`.
- **The whole design is one JSON object**: `{ plan, roof, yard, lay, up, surf, items, t, frames }`. Undo/redo is a stack of up to 80 JSON snapshots of it. Any edit → mutate state → `rebuildAll()` or a targeted update → `commit()` (re-render UI + autosave).
- **No 3D model files for furniture.** All 75 catalogue pieces are built in code from three primitives — box `B()`, rounded box `RB()`, cylinder `C()` — plus a few lathe/sphere shapes. The only downloaded model is a car (Khronos "Car Concept" glTF, CC BY 4.0).
- **No image textures.** Every finish (30+ woods, stones, fabrics, paints, plus wallpapers/tiles) is painted onto a canvas at start-up and used as a `CanvasTexture`.
- A debug surface `window.__api` exposes state, camera and most actions.

## Layout data model [observed]

Units are metres; plan space is x (width) × z (depth).

```
room    = { id, n: name, t: type, r: [[x0,z0,x1,z1], …] }      // a room is a union of rectangles → L-shapes work
preset  = { W, D, H, rooms, walls: [[x0,z0,x1,z1, [[kind,start,width], …]], …], furn, wallf }
custom  = { H, rooms, ops: [[kind, horizontal?, lineCoord, centreAlongWall, width], …] }
kinds   : d door · w window · W tall window · s sliding glass · G garage door
```

Walls are **derived, not drawn**: `layoutSubs()` collects every rectangle edge, merges collinear runs, splits them wherever the neighbouring room changes, and marks each piece interior or exterior by probing 5 cm either side. Openings are then matched onto the wall piece they sit on. This is the key idea to reuse: if we can get *rooms as rectangles + openings* out of an uploaded plan, the 3D shell follows mechanically.

## Rendering — why it looks "isometric" [observed]

- It is a **perspective** camera with a narrow 30° field of view, orbiting at azimuth −0.5 rad, elevation 0.64 rad, distance 31 m. The long lens gives the dollhouse / near-isometric look; it is not an orthographic projection.
- **Cut-away walls**: walls between the camera and the rooms drop to a low stub; modes are Cut-away / All up / All down. Tall furniture between camera and focus point fades to glass when zoomed in.
- **Lighting**: one shadow-casting directional "sun" (2048² PCF soft shadows), a hemisphere light, a fill light, and a tiny procedural environment map. A single time-of-day value `t` (0–24) drives sun angle, colours, exposure and background. Up to 10 lamps get real point lights; lamps switch on automatically after dark.
- **Post-processing chain**: N8AO ambient occlusion → custom depth-of-field pass (focus = camera distance) → bloom → colour grade/vignette → output. ACES tone mapping. This chain is most of the "premium render" feel.
- **Finish changes animate**: a custom shader wipes diagonally from the old texture to the new one, starting at the click point.
- UI is a fixed 1280×720 design scaled to the window; the 3D view is offset so the model sits left of the right-hand dock.

## Features, as shown in the video and source [observed]

| Area | Behaviour |
| --- | --- |
| Tabs | Layout · Furnish · Style · Decorate · Lighting |
| Header | Layout name, area (m²), piece count, running **"Home value"** total, room filter ("Whole home" / single-room focus) |
| Furnish | Category chips (Living, Bedroom, Kitchen, Bath, Garage, Garden), search, 3-column grid of thumbnails with price badges. Click a piece → it follows the pointer as a translucent ghost (red where it cannot go) → click to place. Toast "Sofa, two-seat placed". |
| Selected piece | Floating glass card beside the object: name, room, price, finish swatches per part ("Upholstery", "Cushions", "Legs"), Move / Rotate / Copy / Delete, plus a round rotate handle in the scene. |
| Style | Finish families (Timber, Stone, Textile, Paint, Wallpaper, Tile). Click a floor, wall or furniture part, then a swatch — or drag a swatch onto the surface. Global "Doors and frames" and "Outside walls". |
| Lighting | Four atmospheres (Linen morning 08:30, Clay noon 13:00, Forest dusk 18:45, Ink night 22:30), per-lamp badges for dimming/colour, wall mode, and a Warmth / Light / Contrast "mood" read-out. |
| Bottom toolbar | Undo, Redo, Recentre, Floor-plan (top-down) view, 25 cm grid snap, Wall snap, Save, My homes, Export PNG, Outside view (roof on), Help/intro. |
| Build mode | Room, Move wall, Move room, Door, Window, Glass door, Garage door, Erase. Live validity checks and room size labels. Optional second storey with an auto-placed staircase. |
| Extras | Garden/lot editor (pool, deck, fences, trees), garage with a car, roofs, four coach-mark intro. Not relevant to offices. |

Catalogue thumbnails are **rendered at start-up from the real 3D models** into 320×240 PNG data URLs, so they always match.

## Placement rules [observed]

- Each piece has a footprint `dim = [w, d, h]`; collision is an oriented-bounding-box overlap test (separating axis) against walls ("solids") and other solid pieces. A blocked move tries sliding along x only, then z only.
- Flags per catalogue entry: `wall` (snaps its back to the nearest wall and rotates to face the room), `top` (surface height that small items sit on), `small` (sits on tops, travels with its host), `rug` (flat, non-blocking), `mount` (hangs on a wall at a height), `rs` (resizable), `lamp`.
- Grid snap is 25 cm. Pieces must stay inside a room.
- Modular runs exist already: kitchen counters are one worktop over 60 cm cabinet modules that grow or shrink a module at a time — the same pattern as linear workstation clusters.

## Pricing [observed]

The "Home value" is a pure function of the state — there is no price list:

- Furniture: an explicit `price` if set, otherwise a formula from the footprint and height (`60 + 340·w·d + 140·h`, with variants for small items, rugs and wall pieces, a per-category multiplier, rounded to $5). Resizable pieces scale by s²; modular runs scale by length.
- Building shell: per-m² rate by room type, per-metre wall cost, fixed cost per door/window, surcharge for wood/stone floors.

For us this confirms the mechanism (total = Σ over placed items, recomputed on every commit) but the numbers must come from a real SKU price list, and the output must be a line-item quotation, which Roomtone does not have.

## What carries over, and what does not

| Reuse the idea | Replace or add |
| --- | --- |
| Rooms-as-rectangles model and derived walls | **Plan ingestion** (image / PDF / CAD → rooms + openings) — does not exist in Roomtone |
| Narrow-FOV orbit camera, cut-away walls, AO + soft shadows | Residential catalogue → office catalogue (workstations, desks, chairs, storage, meeting/conference, reception, lounge, pods) |
| Ghost placement, OBB collision, wall snap, grid snap | Formula prices → SKU price list; "Home value" → itemised **quotation** (qty, rate, finish, tax, PDF) |
| Per-part finish swatches on a floating card | Garden, garage, car, roofs, second storey — drop |
| Single JSON design state + snapshot undo + local autosave | `localStorage`-only saves → shareable/saved quotes if sales staff need them |
| Thumbnails rendered from the live models | Procedural furniture is fine for generic pieces; real product lines may need real models or accurate parametric ones |

## Unknowns

- Whether any behaviour differs at runtime from the source (we did not execute the page; the video covers Furnish, Style and Lighting only — Layout/build mode and Decorate were read from source, not seen running).
- REA's semantic graph was truncated, so call/data-flow relationships are incomplete; the findings above rest on direct reading of the source, not on that graph.
- Authorship and licence of Roomtone: no licence text is present in the page. We treat it as a reference for ideas and techniques and write our own code, catalogue and artwork.
