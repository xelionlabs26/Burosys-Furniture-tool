# Preparing a CAD drawing for the Space Planner

A short checklist for the Burosys team. A drawing that follows it opens with its rooms, doors and furniture in place. A drawing that does not may still open, but the planner has to guess more, and the counts need checking.

The planner reads **DWG** (saved as AutoCAD 2018 or older) and **DXF**. Nothing is uploaded: the file is read inside the browser.

## Before you upload

1. **One floor in the file.** Delete or move away elevations, sections, details and other floors. When a file holds several plans, the planner asks which one to open.
2. **Set the drawing units.** Type `UNITS` in AutoCAD and set "Insertion scale" to millimetres (or the unit the plan is drawn in). If the unit is missing or wrong, the planner judges the scale from the size of the doors and chairs. Check one known length with the Measure tool.
3. **Walls on a wall layer.** Only lines on wall layers make rooms. The layer name must hold a word such as `WALL`, `PARTITION`, `BRICK`, `COLUMN`, `GLASS` or `WINDOW`. Examples: `A-WALL`, `WALL-NEW`, `GLASS PARTITION`.
4. **Walls must meet.** A room is a space closed by walls and doors. A gap of up to 1.1 m with no door in it is read as an open doorway; a wider gap joins the two rooms into one.
5. **Doors on a door layer**, drawn in their openings with the swing. The layer name must hold `DOOR`.
6. **Furniture on furniture layers.** The layer name must hold a word such as `FURNITURE`, `DESK`, `TABLE`, `WORKSTATION` or `STORAGE`; chairs `CHAIR` or `SEAT`. Furniture on layer `0` or on a wall layer is easily misread.
7. **Furniture as blocks, not exploded.** One block for a desk, a chair, or a desk with its chair. Give blocks plain names such as `WS 1200x600`, `CHAIR`, `MEETING TABLE 2400`. The bill of quantities counts blocks by name, as BCOUNT does. Exploded furniture is read too, but it cannot be counted by block.
8. **A chair at every seat.** Seats are counted from the chairs drawn. A desk with no chair is read as a table nobody sits at.
9. **Name each room** with text inside it: "MD Cabin", "Meeting Room", "Pantry", "Toilet", "Store". The name tells the planner what the room is and which table suits it.
10. **Text, dimensions and services on their own layers** (`TEXT`, `DIM`, `ELECTRICAL`, `CEILING`, `FLOORING`). They are then ignored.
11. **Switch off or freeze what should not be read.** Layers that are off or frozen are skipped.
12. **Bind xrefs** (`XREF` → Bind) so the whole plan is in one file. Then `PURGE` and save.

## What the planner leaves out on purpose

- Plants, rugs, carpets, artwork and curtains: they are decor, not furniture.
- Lockers and tall units drawn as a box with a cross: listed in the bill of quantities as "Not placed".
- Electrical, ceiling and flooring layers.

## After it opens

- Check the number of rooms and their names in the 2D screen.
- Open "Bill of quantities from your drawing" and compare the counts with BCOUNT.
- Open "Review furniture from your drawing" to see where a Burosys product was placed at a different size from the one drawn.

## What still needs a look after it opens

These read less surely, even in a tidy drawing:

- Walls with rounded corners: a small extra opening can appear.
- An open reception with no wall between it and the office is one room with it.
- An aluminium front drawn on a layer whose name does not say wall, glass or window.
- Two rooms joined by a wide gap with no door: the line between them can fall in the wrong place.

All of these can be put right in the 2D screen.

## If it still reads badly

Send the file to Xelion Labs. Most often the drawing uses a layer word the planner has not met, and teaching it that word is a one-line change.
