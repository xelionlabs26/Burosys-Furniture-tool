# Adding your product models

This guide is for the Burosys team. It explains how to put your own 3D models into the Space Planner, so customers stage their office with your real products instead of the simple stand-in shapes.

There are two cases, and both use the same folder:

- **A product already in the planner** (for example AUSTIN HB): your model replaces its stand-in shape. Name and price stay as they are.
- **A new product**: your model adds it to the catalogue. A small text file next to the model gives its name, tab, price and size.

## In short

1. Export the product as a **`.glb`** file (see [Getting a GLB](#1-getting-a-glb-file)).
2. Name the file: the product's code for an existing product, or a new code for a new one.
3. For a new product, add a `.json` file with the same name (see [The product file](#3-the-product-file-new-products)).
4. Upload the file(s) to the **`public/models`** folder of the repository on GitHub.
5. Wait about two minutes for the site to rebuild, then refresh the planner with **Ctrl + Shift + R**.

Nothing else needs editing: the planner finds every `.glb` in the folder by itself each time the site is built.

## 1. Getting a GLB file

The planner reads **GLB** (binary glTF), the standard 3D format for the web. It cannot read SketchUp (`.skp`), 3ds Max (`.max`) or FBX files directly, so convert them first. If you already exported GLBs for your internal tool, use those.

**From SketchUp**
- Install a glTF/GLB exporter from the Extension Warehouse (Window → Extension Warehouse, search "glTF"), then export the model as `.glb`.
- Or, with SketchUp Pro, export as **FBX** or **OBJ** (File → Export → 3D Model), open that in Blender (free), and use File → Export → glTF 2.0, choosing **glTF Binary (.glb)**.

**From 3ds Max**
- Recent versions can export glTF/GLB directly (File → Export). Otherwise export FBX and convert it in Blender as above.

**Before exporting**
- **One product per file**, with nothing else in the scene: no floor, people, lights or cameras.
- **Front facing front.** In SketchUp, the side you see in Camera → Standard Views → **Front** must be the product's front: the side a person sits at, or the side that faces the room. If it comes out facing the wrong way, fix it with `rotate_deg` in its product file instead of re-exporting.
- **Real size, any unit.** Millimetres, centimetres, inches or metres all work; the planner detects which.
- **Keep it light**: ideally under 5 MB per file. Reduce very detailed parts such as castors, stitching and screws, and keep textures at 2048 px or less.
- **Compression**: if your exporter offers Draco compression, you can use it. If a compressed model does not appear, export it again without compression.

## 2. Naming the file

**A product already in the planner**: use its code exactly, for example `austin-hb.glb`. The full list of codes is at the [end of this guide](#product-codes).

**A new product**: choose a short code of lower-case letters, numbers and hyphens, for example `nova-desk-1600.glb`. Spaces and capitals are turned into hyphens and lower case, so `Nova Desk 1600.glb` also works and becomes `nova-desk-1600`.

**Letting customers change colours.** Customers change finishes part by part: top, frame, seat and so on. For a part to follow the finish picker, its **material name** in the model must match the part's name:

- For a product already in the planner, use the material names in the [code list](#product-codes), for example `seat`, `back` and `frame` for a task chair.
- For a new product, you choose the names and list them in its product file.

Parts with any other material name keep the colour they were exported with.

## 3. The product file (new products)

Next to `nova-desk-1600.glb`, put `nova-desk-1600.json`. You can write it in Notepad. Example:

```json
{
  "name": "Nova desk, 1600",
  "category": "desks",
  "price": 18500,
  "size_mm": [1600, 750, 740],
  "against_wall": true,
  "table": true,
  "seats": 1,
  "lead_time": "3 weeks",
  "finishes": {
    "top": ["lam-oak", "lam-walnut", "lam-white"],
    "frame": ["met-black", "met-white"]
  }
}
```

| Field | What it does | If left out |
|---|---|---|
| `name` | Name in the catalogue and on the quotation | Made from the file name |
| `category` | Which tab it appears under (codes below) | Extras |
| `price` | Price in rupees, before GST | "On request" |
| `size_mm` | `[width, depth, height]` in millimetres. Width is side to side as you face the front. The model is scaled to this footprint. | Taken from the model |
| `against_wall` | `true` for pieces that stand with their back to a wall (storage, sofas, desks against a wall): they snap to walls | `false` |
| `chair` | `true` for chairs and stools: they can slide under desks and tables, and appear in the chair list | `false` |
| `table` | `true` for desks and tables: chairs can slide under them | `false` |
| `seats` | People it seats. With `table`, the planner offers to add that many chairs round it. | none |
| `lead_time` | Shown on the product card and the quotation, e.g. `"3 weeks"` | none |
| `note` | A line shown on the product card and the quotation | none |
| `rotate_deg` | Turns the model if it faces the wrong way: `90`, `180` or `270` | `0` |
| `finishes` | For each material name in the model, the finish codes customers can pick; the first is the default | Fixed colours |

A product file can also sit next to a model for a product **already in the planner**. There it can correct `name`, `price`, `size_mm`, `lead_time`, `note` and `rotate_deg`.

If a product file has a typing mistake (for example a missing comma or quote mark), it is ignored, and the build log on Vercel says which file.

### Tab codes (`category`)

| `category` | Tab in the app |
|---|---|
| `workstations` | Workstations |
| `desks` | Desks |
| `tables` | Tables |
| `task` | Task chairs |
| `exec` | Executive |
| `cafe` | Café |
| `lounge` | Lounge |
| `storage` | Storage |
| `extras` | Extras |

### Finish codes (`finishes`)

| Finish code | Name | Group |
|---|---|---|
| `lam-white` | White laminate | laminate |
| `lam-oak` | Light oak | laminate |
| `lam-walnut` | Walnut | laminate |
| `lam-grey` | Stone grey | laminate |
| `lam-black` | Black | laminate |
| `lam-marble` | White marble | laminate |
| `fab-graphite` | Graphite | fabric |
| `fab-slate` | Slate blue | fabric |
| `fab-teal` | Teal | fabric |
| `fab-moss` | Moss | fabric |
| `fab-rust` | Rust | fabric |
| `fab-ochre` | Ochre | fabric |
| `fab-sand` | Sand | fabric |
| `fab-light` | Light grey | fabric |
| `lea-black` | Black leatherette | leather |
| `lea-tan` | Tan leatherette | leather |
| `lea-cream` | Cream leatherette | leather |
| `met-black` | Black | metal |
| `met-white` | White | metal |
| `met-silver` | Silver | metal |
| `mesh-black` | Black mesh | mesh |
| `mesh-grey` | Grey mesh | mesh |

## 4. Uploading on GitHub

You need a GitHub account with access to the repository.

1. Open the repository on GitHub and go into the **`public`** folder, then **`models`**.
2. Click **Add file → Upload files** and drag in the `.glb` (and `.json` for a new product). Several products can be uploaded together.
3. Under **Commit changes**, write a short note such as "Add Nova desk", and commit to the **`main`** branch.
4. Vercel rebuilds the site automatically, usually in one to two minutes. In Vercel, the project's **Deployments** page shows when it's done.
5. Open the planner and press **Ctrl + Shift + R**. The product appears in its tab, with a picture made from your model.

**To try a product before it goes live**, choose **Create a new branch** in step 3 instead of committing to `main`. Vercel then builds a separate preview link. Check the product there, and merge it when it looks right.

**To replace a model**, upload a file with the same name: GitHub asks to overwrite it.

**To remove one**, open the file on GitHub and delete it. An existing product goes back to its stand-in shape; a new product disappears from the catalogue.

## 5. If something looks wrong

| What you see | What to do |
|---|---|
| The product does not appear | Check the file ends in `.glb` and is in `public/models`, wait for the deployment to finish, then press Ctrl + Shift + R |
| It faces the wrong way | Add `"rotate_deg": 90`, `180` or `270` to its product file |
| It is far too big or too small | Add `size_mm` to its product file |
| Colours do not change | The material names in the model must match the part names: the [code list](#product-codes) for existing products, `finishes` for new ones |
| A new product is under Extras with "On request" | Its product file is missing, misnamed, or has a typing mistake; check the Vercel build log |
| It sits slightly off the floor | Something else is in the file (a floor, a shadow plane). Export the product on its own |

## Product codes

Codes of the products already in the planner, and the material names that take finishes.

| Code (file name) | Product | Tab | Material names that take finishes |
|---|---|---|---|
| `cubicle-2` | Fabric Partition Cubicle — 2 Seat | Workstations | `top`, `screen`, `frame` |
| `cubicle-3` | Fabric Partition Cubicle — 3 Seat Run | Workstations | `top`, `screen`, `frame` |
| `cubicle-4` | Fabric Partition Cubicle — 4 Seat Cluster | Workstations | `top`, `screen`, `frame` |
| `bench-2` | Linear workstation, 2 seat | Workstations | `top`, `screen`, `frame` |
| `bench-4` | Bench workstation, 4 seat | Workstations | `top`, `screen`, `frame` |
| `bench-6` | Bench workstation, 6 seat | Workstations | `top`, `screen`, `frame` |
| `bench-8` | Bench workstation, 8 seat | Workstations | `top`, `screen`, `frame` |
| `desk-staff` | Staff desk, 1200 | Desks | `top`, `frame` |
| `desk-manager` | Manager desk, 1500 | Desks | `top`, `frame` |
| `desk-exec` | Executive desk, 1800 | Desks | `top` |
| `hat-frame` | Height Adjustable Frame only | Desks | `top`, `frame` |
| `compact-meeting` | Compact Meeting Table | Tables | `top`, `frame` |
| `boardroom-walnut` | Custom Boardroom Table — Walnut | Tables | `top`, `base` |
| `boardroom-marble` | Custom Boardroom Table — Marble | Tables | `top`, `base` |
| `stand-kx36` | Titan (KX36) table stand, top up to Ø1500 | Tables | `top`, `frame` |
| `stand-kt22` | Tandem (KT22) table stand, top up to 900 × 2100 | Tables | `top`, `frame` |
| `stand-ur30` | Atlas (UR30) table stand, top up to 900 × 900 | Tables | `top`, `frame` |
| `fit-all-hb` | FIT ALL HB | Task chairs | `seat`, `back`, `frame` |
| `bravo` | BRAVO | Task chairs | `seat`, `back`, `frame` |
| `echo` | ECHO | Task chairs | `seat`, `back`, `frame` |
| `winner-mb` | WINNER MB | Task chairs | `seat`, `back`, `frame` |
| `optima-hb` | OPTIMA HB | Task chairs | `seat`, `back`, `frame` |
| `q88-hb` | Apex HB (Q88) | Task chairs | `seat`, `back`, `frame` |
| `posh-hb` | POSH HB | Executive | `seat`, `frame` |
| `bond-hb` | BOND HB | Executive | `seat`, `frame` |
| `austin-hb` | AUSTIN HB | Executive | `seat`, `frame` |
| `winster-hb` | WINSTER HB | Executive | `seat`, `frame` |
| `freedom-fg` | FREEDOM HEADREST (F/G) | Executive | `seat`, `frame` |
| `cane` | CANE W/O ARMS | Café | `seat`, `frame` |
| `bistro-arms` | BISTRO WITH ARMS | Café | `seat`, `frame` |
| `wishbone` | WISHBONE | Café | `seat`, `frame` |
| `woody-barstool` | WOODY BARSTOOL | Café | `seat`, `frame` |
| `stand-ur22` | Circlet (UR22) table stand, top up to Ø800 | Café | `top`, `frame` |
| `stand-gs22` | Squire (GS22) table stand, top up to 750 × 750 | Café | `top`, `frame` |
| `alto-z218` | Alto (Z-218) bar-height table | Café | `top`, `frame` |
| `futon` | FUTON | Lounge | `seat`, `frame` |
| `tokyo` | TOKYO | Lounge | `seat`, `frame` |
| `aero` | AERO | Lounge | `seat`, `frame` |
| `liberty` | LIBERTY | Lounge | `seat`, `frame` |
| `flow` | FLOW | Lounge | `seat`, `frame` |
| `alex-fixed` | ALEX FIXED | Lounge | `seat`, `frame` |
| `louis` | LOUIS | Lounge | `seat`, `frame` |
| `albert` | ALBERT pouf | Lounge | `seat` |
| `kenzi` | KENZI pouf | Lounge | `seat` |
| `stilt-322` | Stilt (322) coffee table | Lounge | `top`, `frame` |
| `piper-299s` | Piper (299S-1) coffee table | Lounge | `top`, `frame` |
| `pebble-922b` | Pebble (922B) coffee table | Lounge | `top`, `frame` |
| `halo-009` | Halo (009) coffee table | Lounge | `top`, `frame` |
| `pedestal` | Mobile pedestal, 3 drawer | Storage | `body` |
| `cab-low` | Low storage cabinet, 900 | Storage | `body` |
| `cab-tall` | Tall storage cabinet, 900 | Storage | `body` |
| `shelf-open` | Open shelving, 900 | Storage | `body` |
| `lockers` | Locker bank, 9 door | Storage | `body` |
| `reception-desk` | Reception counter, 2400 | Extras | `front`, `top` |
| `phone-booth` | Phone booth, single | Extras | `shell`, `seat` |
| `whiteboard` | Mobile whiteboard, 1500 | Extras | `frame` |
| `planter` | Floor planter | Extras | `pot` |
| `floor-lamp` | Floor lamp | Extras | `frame` |
