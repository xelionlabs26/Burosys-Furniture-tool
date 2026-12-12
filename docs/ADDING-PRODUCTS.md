# Adding your product models

This guide is for the Burosys team. It explains how to put your own 3D models into the Space Planner, so customers stage their office with your real products instead of the simple stand-in shapes.

There are two cases, and both use the same folder:

- **A product already in the planner** (for example the ECHO chair): your model replaces its stand-in shape. Name and price stay as they are.
- **A new product**: your model adds it to the catalogue. A small text file next to the model gives its name, tab, price and size.

## In short

1. Export the product as a **`.glb`** file (see [Getting a GLB](#1-getting-a-glb-file)).
2. Name the file: the product's code for an existing product, or a new code for a new one.
3. For a new product, add a `.json` file with the same name (see [The product file](#3-the-product-file-new-products)).
4. Upload the file(s) to the **`public/models`** folder of the repository on GitHub.
5. Wait about two minutes for the site to rebuild, then refresh the planner with **Ctrl + Shift + R**.

Nothing else needs editing: the planner finds every `.glb` in the folder by itself each time the site is built.

6. Afterwards, someone with the code on their computer makes the new model quick to load (see [Making models quick to load](#6-making-models-quick-to-load)). Until then it works, but every visitor downloads it at start-up.

## 1. Getting a GLB file

The planner reads **GLB** (binary glTF), the standard 3D format for the web. It cannot read SketchUp (`.skp`), 3ds Max (`.max`) or FBX files directly, so convert them first. If you already exported GLBs for your internal tool, use those.

**From SketchUp**
- SketchUp 2025 and newer export GLB directly: File → Export → 3D Model, then choose **GLTF Binary File (*.glb)**.
- **Many files at once:** put the `.skp` files in one folder, open Extensions → Developer → Ruby Console, paste in the script [`tools/sketchup/export-glb.rb`](../tools/sketchup/export-glb.rb) and press Enter, then pick the folder. It writes a `glb` folder with each model already named with its product code.
- Older SketchUp: install a glTF exporter from the Extension Warehouse (Window → Extension Warehouse, search "glTF"), or export **FBX** or **OBJ**, open it in Blender (free), and use File → Export → glTF 2.0, choosing **glTF Binary (.glb)**.

**From 3ds Max**
- Recent versions can export glTF/GLB directly (File → Export). Otherwise export FBX and convert it in Blender as above.

**Before exporting**
- **One product per file**, with nothing else in the scene: no floor, people, lights or cameras.
- **Front facing front.** In SketchUp, the side you see in Camera → Standard Views → **Front** must be the product's front: the side a person sits at, or the side that faces the room. If it comes out facing the wrong way, fix it with `rotate_deg` in its product file instead of re-exporting.
- **Real size, any unit.** Millimetres, centimetres, inches or metres all work; the planner detects which.
- **Keep it light**: aim for under 150,000 triangles and textures of 1024 px or less. Reduce very detailed parts such as castors, stitching, screws and lettering. After compression (step 6) a model should be under **1.5 MB**; most of ours are 0.3 to 1.4 MB.
- **Compression**: leave it off when exporting. Step 6 compresses every model the same way.

## 2. Naming the file

**A product already in the planner**: use its code exactly, for example `echo.glb`. The full list of codes is at the [end of this guide](#product-codes).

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
| `stretch` | `true` stretches the model to exactly its size: the width, depth and height each. Use it when the model is drawn in other proportions than the product, so it comes out narrower or lower than its listed size | Scaled evenly to fit inside the size |
| `finishes` | For each material name in the model, the finish codes customers can pick; the first is the default | Fixed colours |

A product file can also sit next to a model for a product **already in the planner**. There it can correct `name`, `price`, `size_mm`, `lead_time`, `note`, `rotate_deg` and `stretch`.

If a product file has a typing mistake (for example a missing comma or quote mark), it is ignored, and the build log on Vercel says which file.

### Tab codes (`category`)

| `category` | Tab in the app |
|---|---|
| `workstations` | Workstations |
| `desks` | Cabin tables |
| `tables` | Meeting tables |
| `task` | Chairs |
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
| It is a little narrower or lower than its listed size | The model is drawn in other proportions. Add `"stretch": true` to its product file |
| Colours do not change | The material names in the model must match the part names: the [code list](#product-codes) for existing products, `finishes` for new ones |
| A new product is under Extras with "On request" | Its product file is missing, misnamed, or has a typing mistake; check the Vercel build log |
| It sits slightly off the floor | Something else is in the file (a floor, a shadow plane). Export the product on its own |

## 6. Making models quick to load

The planner downloads a product's model only when someone picks or places that product. The catalogue shows a small ready-made picture instead, so opening the planner costs almost nothing. Each new or changed model needs two commands, run in the project folder on a computer with the code:

```
npm run compress-models
npm run thumbs
```

- `compress-models` packs each model's shapes to about a quarter of their size without a visible change (to a tenth of a millimetre). It checks every file after packing, and skips files that are already packed.
- `thumbs` makes the catalogue pictures in `public/models/thumbs`. Each picture is tied to the exact model and product file: after changing either, run it again.

Then commit the changed models and the `thumbs` folder. The Vercel build log says which models still need either step, and which are over 1.5 MB.

## Product codes

Codes of the products in the planner (the Burosys test package, December 2026), and the material names that take finishes.

| Code (file name) | Product | Burosys SKU | Tab | 3D model | Material names that take finishes |
|---|---|---|---|---|---|
| `flexi-sharing-4` | FLEXI sharing workstation, 4 users | WFLX-LNR-SH-PB-1200-F | Workstations | Yours | `top`, `screen`, `frame` |
| `flexi-linear-2` | FLEXI non-sharing workstation, 2 users | WFLX-LNR-NSH-PB-1200-F | Workstations | Yours | `top`, `screen`, `frame` |
| `loop-cabin` | LOOP cabin table with side unit | CBLP-RST-PB-1800x750+1800 | Cabin tables | Yours | `top`, `frame` |
| `loop-meeting` | LOOP meeting table, medium | MTLP-MD-PB-2400-1200 | Meeting tables | Yours | `top`, `frame` |
| `echo` | ECHO task chair | BS-ECHO | Chairs | Yours | `seat`, `back`, `frame` |
| `zara-3` | ZARA sofa, 3 seater | BS-ZARA | Lounge | Yours | none (keeps its own colours) |
| `zara-1` | ZARA armchair, 1 seater | BS-ZARA | Lounge | Stand-in, model to come | `seat` |
| `corse-016` | Corse (016) centre table set | BS-016 | Lounge | Stand-in, model to come | `top`, `frame` |
| `pebble-922b` | Pebble (922B) side table | BS-922B-TABLE | Lounge | Stand-in, model to come | `top`, `frame` |
| `dp-3` | DP drawer pedestal, 3 drawer | STR-DP-PB-685 x 450 x 450-STD | Storage | Yours | `body` |
| `lhs-1200` | LHS low-height storage, 1200 | STR-LHS-PB-1200 x 400 x 1200-STD | Storage | Yours | `body` |
| `fhs-800` | FHS full-height storage, 800 | STR-FHS-PB-800 x 400 x 2400-STD | Storage | Yours | `body` |
