# Roadmap: client review of 4 December 2026

The first demo of the planner was reviewed with Burosys on 4 Dec 2026 (49-minute call). This file is the agreed list of what they asked for, in the agreed order, with decisions and open questions. Detailed build plans sit next to it:

- [`clearance-rules.md`](clearance-rules.md): items 1–4, space-planning rules
- [`cad-furniture-import.md`](cad-furniture-import.md): item 7 (with 8 and 9), furniture from the customer's CAD layout
- [`later-features.md`](later-features.md): items 11–13 and 15, planned for after the next demo
- [`furniture-from-images.md`](furniture-from-images.md): item 7 phase 3, furniture read from PDF and picture plans (8 Dec 2026)

Next demo: Tuesday 8 or Wednesday 9 Dec 2026. The client said "UX first, then UI": make it work well before polishing looks.

## Build order

1. **Item 7**, CAD furniture blocks (the client's "key takeaway")
2. **Items 1–4**, space-planning rules: built 5 Dec 2026
3. **Item 5**, partitions (built 5 Dec 2026); **item 14**, 2D plan and QR code in the quotation (built 5 Dec 2026); **item 6**, junction points (built 5 Dec 2026)
4. Then **items 11–13** and **15**
5. Items 16–17 are out of scope for now (6 Dec 2026)

**Next, planned 8 Dec 2026** (in this order):
1. The CAD review panel: see and change what was placed for each drawn piece (`cad-furniture-import.md` §13). **Built 8 Dec 2026.**
2. Walking routes and the planning zones in the 2D editor (`clearance-rules.md` §13).
3. Furniture from PDF and picture plans (`furniture-from-images.md`): **built first, 8 Dec 2026**, because Nitish chose it after a picture plan opened empty. Its accuracy still needs the measuring run (§5 of that plan).

## The 17 items

### A. Space-planning rules (plan: `clearance-rules.md`)
1. **Seat to wall.** From the desk edge where a person sits to the wall behind them: about 3–3.5 ft (client said "3½ or 4 ft"). Value to confirm.
2. **Back to back.** Two rows of people sitting back to back: at least 6 ft between the desk edges. The client wants users to be *unable* to place them closer.
3. **Doors.** Keep furniture at least 4 ft from a door, and do not seat anyone right beside a door as you walk in.
4. **Aisles.** A minimum walkway between workstation rows (value not given), and a way to measure gaps in the 2D plan (measuring in 3D is not needed).

### B. Walls
5. **Partitions.** Select a wall; the side panel converts it to a glass partition (aluminium-framed, demountable) or a gypsum partition. **Built 5 Dec 2026.** The client's remark "which glass? not glass like that" was settled by a reference picture: full-height glass in a slim black aluminium frame, butt-jointed panes, a wide frosted band with four clear stripes above and below it, and a glass door in the same frame. That is the default film ("Frosted band"); "Fully frosted" and "Clear" are also offered. A gypsum partition is thinner than a built wall, with a joint every 1.2 m and an aluminium skirting, and takes the wall paint. Partitions appear in the quotation by the running metre, priced on request. **Added 7 Dec:** a partition can stop below the ceiling, at 2.1 m (door height) or 1.2 m (a desk-height screen), chosen under Height in the Finishes tab; the quotation measures it at that height. **Added 9 Dec (client request):** any single wall can be removed, outer walls too: in 3D with "Remove this wall" in the Finishes tab (or Delete), in 2D by clicking the wall with Select (or the No wall tool). Its doors, windows and partition go with it; it shows in 2D as a dashed line that can be put back. Not built: converting walls from the 2D editor, and "all walls of this room" in one click.

### C. Cabling
6. **Junction points.** A red dot on the floor (floor box) or on a wall (riser) where power and data come in. **Built 5 Dec 2026:** the "Cable point" tool in the 3D toolbar; a click on the floor drops a floor box, a click close to a wall puts the point on the wall. Points can be dragged, deleted and undone, show through furniture, appear in the 2D plan, and are counted in the quotation PDF. **Cable animation added 7 Dec:** red cable runs with a moving pulse go from each point to the desks and tables it feeds (the nearest point, in the same room when there is one), along the floor and up into the desk. They show when "Show cable runs" is on in the View tab, while placing points, or for a selected point; they show faintly through furniture, so they can be followed in the close-up view. It is a picture of the idea, not an electrical design. **Automatic since 10 Dec** (client request): the Cable point tool is removed. A floor box sits under the middle of every desk or table, or under the middle of each set of desks that stand together, and moves with them; each desk of a set is fed from its set's box. Wall risers are no longer made. **Boxes joined (10 Dec):** thick red lines join the floor boxes of a room by the shortest network, and the rooms to each other through their doorways, crossing each wall straight through the door.

### D. Reading the customer's CAD layout (plan: `cad-furniture-import.md`)
7. **Furniture blocks.** Detect the furniture blocks in an uploaded CAD layout and place the closest Burosys product by size, over the drawing. Start with the 2–3 product types that have 3D models today, then scale to about 50.
   **The building in the drawing (10 Dec 2026):** after an audit of the client's ground-floor drawing, the reader also takes windows and glass partitions from the glazing layers, columns (pillars in 3D), stairs and shafts, cafés, training rooms and store rooms, and the pieces nobody sits at: storage, counters, tables and armchairs. Lockers are no longer read as chairs: they are listed in the bill of quantities and left blank. See §15 of the plan. Since 11 Dec the Layout check, the cable runs and the walkthrough take the columns into account.
8. **Any CAD format.** AutoCAD, BricsCAD, different versions; convert as needed. **Built 5 Dec 2026:** DWG and DXF both open, read in the browser. DXF: every version, text or binary. DWG: read by the `@node-projects/acad-ts` library (MIT, approved by Nitish on 5 Dec, loaded only when a DWG is opened) and passed to the same reader as a DXF, so rooms, doors, furniture and the bill of quantities work the same. A DWG is recognised by its content, not its file name. Trial results and what is still untested are in `cad-furniture-import.md` §12. Not built: drawings whose walls sit in an attached reference file (xref), and password-protected DWGs; both get a plain message.
9. **Bill of quantities.** Count each furniture type in the drawing. **Built 5 Dec 2026:** opening a DXF with furniture gives "Bill of quantities from your drawing" (a button in the 2D editor and under the quotation button in 3D). It lists each type drawn (workstation rows, cabin tables, meeting tables, storage, sofas, chairs by block) with its size, how many, the seats at each and the Burosys product placed, then the products as totals, the shapes nothing was placed for, and every block on the plan as AutoCAD's BCOUNT counts them. It downloads as CSV for Excel. It is a count of the drawing as opened; the quotation counts what is on the plan now. A count per room was added on 7 Dec: each drawn piece is counted in the room it stands in, in the dialog and the CSV. The check against AutoCAD's BCOUNT is the client's: they will run it themselves once they have the demo link (Q2). Cross-checked on 5 Dec without AutoCAD: on the reference layout our count was compared with a plain scan of the DXF text and with the DWG read by the acad-ts library. All three agree on 16 of 17 block names; for the 17th we count 10 copies and the other two count 11, because one copy is on a layer that is switched off, which we leave out on purpose (205 copies against 206). AutoCAD's own result is still wanted: BCOUNT may count that hidden copy.
10. **Delete traced areas** such as a mezzanine. This already works in the 2D editor; check only.

### E. While the plan is being read (plan: `later-features.md`)
11. **Waiting-time chat.** Reading a plan with furniture takes 1–2 minutes. A friendly popup or bottom bar asks the visitor's industry and website, replies warmly, shows office styles, and invites them to browse the catalogue or past projects. **Never ask about budget.** **Phase 1 built 5 Dec 2026:** when reading takes more than 3 seconds, a chat takes the left side of the start screen. It asks the industry (nine choices), what is behind the move, and the website (both can be skipped), answers each warmly from a script, then shows three or four looks with pictures. The chosen look is what the 3D office opens in. While still waiting it shows the range. A visitor in the middle of the chat is not interrupted: they see "Your plan is ready" and open it when they like; one who ignores the chat goes straight in. A CAD file reads at once, so there the same questions are behind a small "Tell us about your team" card in the 3D view. The answers are printed on the quotation ("A technology team · Tech Bold look") and saved with the lead. **7 Dec: no AI in the chat.** Nitish decided the chat stays scripted questions; the AI replies and website reading planned as phase 2 are dropped. **Seven questions (7 Dec):** industry, what is behind the move, team size (1–10 to 100+), how the team works (own desks, mix, mostly meetings, hybrid), the spaces that matter most (pick any of cabins, meeting rooms, workstations, breakout, pantry, reception), when they plan to move in, and the website. Each has chip answers, a Skip and a short reply. All answers reach the sales team with the lead (CSV and email); the quotation shows the team size. Not built: past-project pictures (dropped on 6 Dec: the chat asks questions only, Q9).
12. **Colours by industry.** E.g. a legal office should not get blue, pink and yellow; a tech company or ad agency might. **Built 5 Dec 2026** with item 11. Six looks (Warm Minimal, Corporate Classic, Tech Bold, Creative Colour, Calm Care, Industrial), each a full set of floors, wall paint and furniture finishes. Each industry is offered the looks that suit it; legal and finance are never offered a look with the bright fabrics (ochre, teal, rust), even under "Show all looks". One click in the Finishes tab changes the whole office and can be undone; new pieces then come in the look. Creative Colour gives each room its own chair fabric. Limits: the workstation and storage models have no named materials, so they keep their own colours; the six looks stand as built; the client does not need to sign them off (6 Dec).

### F. Collections and upgrades (plan: `later-features.md`)
13. **Price tiers A/B/C/D** matching the collections on burosys.com (Quick Office → Desks). After furnishing, offer "elevate the experience", especially for cabins and meeting rooms; allow swaps per room (the MD's cabin differs from the business head's). Make it fun.

### G. Quotation and customer journey
14. **Quotation PDF** includes the 2D furniture layout next to the 3D view, and a QR code to reopen and keep editing. **Built 5 Dec 2026.** The first page shows the 3D picture and the 2D layout side by side; the last page is the layout plan on its own, with room names and a scale bar, turned to suit the shape of the office. The 2D layout is drawn as lines, so it prints sharp at any size (`src/quote/plan2d.ts`). When the quotation is downloaded the design is saved on the server (`api/quotes.ts`, a private Vercel Blob store) and the PDF carries a 25 mm QR code with a short link (`/?d=<id>`); the link is also printed in the notes and shown on screen with a Copy button. Opening it loads the design in 3D; a design already in that browser is replaced only after asking. If the save fails the PDF is still made, without the code. Not built: the layout in the 2D editor's own colours, a legend, and dimensions on the plan. Vercel Blob was used instead of the Supabase set-up planned for item 15 because this step needs no login; item 15 can move the saved designs when accounts arrive.
15. **Saved versions in a profile page** (plan: `later-features.md`). Buying is not a one-time decision: customers change a 6-seater to a 10-seater and compare versions. **Decided 6 Dec 2026:** login is built by Burosys's own team, inside their main website, as the proposal says. We do not build login; what the planner hands to their website is to be agreed when they integrate it (Q8).

### G2. Asked for after the first demos (10 Dec 2026)
- **Pieces tab.** A list in the panel of every product used in the plan, with how many. Pointing at a line lights up every copy in the 3D view at once (glow, ripple on the floor, a pin above each), so the customer sees how often and where a piece is used. A click keeps it lit and steps from copy to copy. **Built 10 Dec 2026.** **Changed the same day after the client's screen recording:** the lights are blue (they were orange-red and could not be told from the red floor boxes); the floor boxes and cable runs are hidden while pieces are lit; pointing at a line steps the view back to the whole office first; the lights are stronger (solid box, patch on the floor, larger pins, darker surroundings); and the whole-office view now fills the free part of the screen and is centred in it.
- **Switch a piece from its card**, and **place furniture inside the clearances with a warning.** **Built 10 Dec 2026** (see `clearance-rules.md` §12).

### H. Out of scope for now
Voice control (16) and VR (17) were taken out of scope on 6 Dec 2026 (Nitish). They may come back later.

### Keep as they are (approved in the review)
Sample office and "draw my own plan" on the home screen; lighting (not needed, fine to keep); floor, wall and fabric changes; the see-through zoom view; furniture detection from images (nice to have; "largely we get CAD").

## Decisions and facts from the call
- No new 3D models until the next demo; about 50 more SKUs come later.
- Send the client the demo link.
- In the demo, the quotation was described as asking for name, company, city, timeline and phone. **Lead capture was built on 5 Dec 2026:** name, company, city and phone are needed before the PDF downloads (an Indian mobile number, or any number with its country code); email and a note are optional; a separate unticked box asks whether Burosys may send offers. Each download saves a lead (details, quotation number, total, items, link to the design) next to the saved design. The sales team downloads all leads as a CSV with a secret key (`LEADS_KEY`). **Email alert added 7 Dec:** each new lead is emailed to the sales team (name, company, city, phone, the quotation's total and items, the team's answers, the link to the design; a reply goes to the customer's email when given). It is sent through Resend and starts once `RESEND_API_KEY`, `LEADS_ALERT_TO` and `LEADS_ALERT_FROM` are set in Vercel; until then nothing is sent. Not built: a WhatsApp alert, phone verification (OTP), and deleting a lead on request (done by hand in the Blob store for now). The wording of the notice under the form should be checked by Burosys against their privacy policy.
- The client said the 2D plan should show what is placed in 3D. The 2D editor does not draw furniture yet: items 4 and 14 both need a 2D furniture layer.

## Open questions (owner: Nitish, with the client)

| # | Question | Needed for |
|---|---|---|
| Q1 | **Answered 5 Dec:** the layout arrived as DXF. Findings in `cad-furniture-import.md` §2. Burosys's own CAD blocks are not needed | Item 7 |
| Q2 | **Settled 6 Dec:** the client will run `BCOUNT` on the layout themselves once Nitish sends the demo link | Items 7, 9 |
| Q3 | **Decided 5 Dec (Nitish):** use the client's values where given: 3′6″ seat to wall, 6′ back to back, 4′ at doors. Where the client gave none, use the researched defaults: 3′ walkways, about 4′ main aisles; block back-to-back, doors and seat-to-wall (Alt overrides), warn for the rest | Items 1–4 |
| Q4 | **Decided 5 Dec (Nitish):** the rules apply to workstations, cabin tables and meeting tables | Items 1–3 |
| Q5 | "Which glass? Not glass like that": which partition types? | Item 5 |
| Q6 | **Closed 6 Dec:** the two websites from the Google Meet chat were for reference and discussion only; there is no tool or link to build on | Items 7–9 |
| Q7 | Will Burosys add Tier (A–D) and Family columns to their product sheet? | Item 13 |
| Q8 | **Decided 6 Dec:** login is built by Burosys's team inside their main website (as in the proposal), not by us | Item 15 |
| Q9 | **Closed 6 Dec:** no past-project pictures for now; the waiting-time chat asks questions only | Item 11 |
| Q10 | **Answered:** FLEXI is 1200 × 600 mm per user (the "Test Package" sheet). Rows are placed at that size, and a row for two or more people drawn shorter than one module (for example 1.8 m for two) still gets FLEXI rather than a planning piece. Where the drawing seats people closer (0.81–0.91 m) and FLEXI would seat fewer people than drawn, the desk is kept at its drawn size as a planning piece, priced on request, with every drawn seat (7 Dec) | Item 7 |
