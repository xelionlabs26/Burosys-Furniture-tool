# Plans for later: items 11–13 and 15

Status: planned for after the 8–9 Dec 2026 demo. These are designs to build from, not yet step-by-step contracts. Turn each into a detailed build plan, like `clearance-rules.md`, when it is scheduled. Research behind the choices was done on 5 Dec 2026; prices and rules change, so recheck them before buying anything.

Order when the time comes: **15 phase A** (with item 14, because the QR code needs a saved link), then **11 + 12**, then **13**, then **15 phase B**.

---

## Item 11: waiting-time chat and styles (with item 12, colours by industry)

**Status (5 Dec 2026): phase 1 is built** (build outline steps 1 to 4): `src/catalog/styles.ts`, `src/ui/TeamChat.tsx`, the look applied in the store (`chooseStyle`, `applyStyle`, `finishAt`), the profile on the quotation and in the lead. Differences from the design below: the chat replaces the left side of the start screen instead of a popup; the website question is asked for the sales team, with no promise about brand colours; pictures come from `npm run style-pics`; step 5 (analytics) waits for analytics; phase 2 is not started.

### What the client wants
While a plan is being read (1–2 minutes once furniture detection on images is added), keep the visitor engaged. A friendly popup or bottom bar asks their industry and website, replies warmly ("Burosys would love to help with your move"), offers office styles that suit them, and invites them to browse the catalogue or past projects. **Never ask about budget.** A legal office should not get blue, pink and yellow; a tech company or agency might.

### Design
- **When it shows:** whenever reading takes more than about 3 s: AI reading of images and PDFs, or a large DXF. A DXF with blocks reads in the browser almost instantly (item 7), so there the questions appear on the Furnish screen as a small "Tell us about your team" card instead. The chat never blocks: ignoring it changes nothing.
- **Steps** (scripted first; phase 1 has no AI):
  1. "While I read your plan, tell me a little about your team."
  2. **Industry chips:** Technology, Finance & banking, Legal & consulting, Marketing & media, D2C & retail, Trading & manufacturing, Healthcare, Education, Other.
  3. **A warm reply** from a template per industry, one or two sentences, e.g. Technology: "Tech teams grow fast, so we'll leave room to add desks later."
  4. **"What's behind the move?"** chips: Growing the team / Same team, better space / Bringing teams together. This is where "it seems you're expanding" comes from.
  5. **Website** (optional): "Share your website and we'll match your brand colours." Phase 2 only (see below); in phase 1 it is just stored.
  6. **Styles:** 3–4 looks suited to the industry, with pictures, plus "Show all". The chosen look sets the default finishes when the 3D view opens: floor per room type, wall paint, desk tops, frames, fabrics.
  7. **While still waiting:** "Discover our range" (catalogue cards with collection names), and "Recent Burosys projects" once the client sends pictures (open question Q9).
  8. **When the plan is ready:** "Your plan is ready" with a button; the conversation stays available from the dock.
- **Data:** `design.profile = { industry?, motive?, website?, style? }` is saved with the design. It is printed on the quotation ("Prepared for a technology team · Warm Minimal look") and becomes part of the lead (item 15).

### Styles and colours (item 12)
- New `src/catalog/styles.ts`: `STYLES: { id, name, blurb, industries, finishes: { floors: Partial<Record<RoomType, string>>, wall, top, frame, fabric, accentFabric? } }[]`. It only references finish ids from `finishes.ts`; a unit test checks every id exists.
- **Starting looks** (built as below; no client sign-off needed, 6 Dec 2026):
  - **Corporate Classic:** greys, walnut, navy. For finance and legal.
  - **Warm Minimal:** oak, white frames, oatmeal fabric. For any industry.
  - **Tech Bold:** charcoal, black frames, one strong accent. For technology.
  - **Creative Colour:** light woods, several accent fabrics. For marketing and D2C.
  - **Calm Care:** soft neutrals and greens. For healthcare and education.
  - **Industrial:** concrete, black, rust. For trading and manufacturing.
- **Guard rails:** each industry lists its allowed accent families; legal and finance exclude pink, yellow and bright blue.
- **Pictures:** render the sample office in each look with a dev script like `tools/make-thumbs.mjs` into `public/styles/<id>.webp`.

### Phase 2: personal replies with AI (built 7 Dec 2026)
**As built:** `api/chat-reply.ts` and `src/ui/aiReply.ts`. One reply, only when a website is given (without one, the AI has nothing to add to the script). It uses the plan reader's key and model family at low effort, returns a reply and a look id from the offered looks, and is dropped if it has a link or talks money. Logo colours are not read (theme colour only). The plan below is kept for reference.

- **Endpoint:** `/api/chat-reply`, using a fast Claude model and a short system prompt in Burosys's voice.
- **What it sends:** only the industry, the motive and a website summary. **Never** name, phone or email. Rate-limited.
- **If the AI fails:** fall back to the scripted text.
- **Website reading:** a server function fetches the home page only. It times out after 5 s, caps the size at 1 MB, and blocks private addresses. It extracts the title, meta description, `theme-color` and logo colours. That gives replies like "I see you've been building X since 2014" and brand-colour accents.
- **Privacy:** the chat must say its answers go to an AI provider (see DPDP below).

### Build outline
1. `styles.ts` + test.
2. A `WaitingChat` component, used by `Start.tsx` during `busy` and by the Furnish dock as a card.
3. Apply the chosen style when the studio opens: `setFloor` for all rooms, `setWallFinish`, and default finishes for new pieces.
4. The profile on the quotation.
5. Analytics events per step.
6. Phase 2: AI replies and website reading.

---

## Item 13: price tiers and "elevate the experience"

### What the client wants
Burosys's collections (burosys.com → Quick Office → Desks) fall into price brackets. Each product gets a category A/B/C/D. After the office is furnished, ask "do you want to elevate the experience?" and swap to the next category, especially in meeting rooms and cabins. Allow per-room swaps: the MD's cabin gets a better desk than the business head's. "Gamify it, make it fun; buying office furniture is boring."

### Data
- **New `Product` fields** in `products.ts`:
  - `collection?` (e.g. 'FLEXI', 'LOOP')
  - `tier?: 'A' | 'B' | 'C' | 'D'`
  - `family?`: a like-for-like slot such as 'ws-linear-2', 'ws-sharing-4', 'cabin-table', 'meeting-6', 'task-chair' or 'storage-low'.
- **Source:** the Burosys sheet, with the client adding Tier and Family columns (open question Q7). Until then, assign tiers by price within each family. Confirm which way round A–D runs; assume A is entry level.
- **Display names**, to agree: A Essential · B Plus · C Premium · D Signature.
- **Rooms** get an optional `role` (MD/CEO, Director, Business head, Manager, Team), set in the room panel. Roles map to a default tier (MD → D, Director → C, Head → B).

### Swap engine (`src/model/swap.ts`, pure, tested)
- `alternatives(item, design)` returns the same-family products in other tiers, each with its price difference and whether it **fits** at the same spot.
  - The fit check uses `blockedBy` plus the clearance rules (`clearance-rules.md`).
  - Wall-backed pieces stay against the wall; seats keep their seat edge.
  - If it doesn't fit, try shifts up to 0.3 m. Otherwise mark it "needs more space".
- `elevate(design, scope, steps = 1)` returns a **proposal**: a list of swaps plus the total difference. Nothing changes until it is applied as one undoable edit. Finishes carry over by role name.

### What the user sees
- **An "Elevate" card** after furnishing or a CAD import: "Upgrade cabins and meeting rooms to Premium: +₹1,20,000". Choose all, by room type, or by room.
- **Room panel:** tier chips A–D with the price difference and a mini preview.
- **Item menu:** "Swap", listing alternatives with picture, tier badge and price difference.
- **Before/after toggle** to compare the current layout with the proposal.
- **Quotation:** collection and tier on each line.
- **The fun:** tier badges and a short celebratory message when upgrading. No points, no timers.

### Note
With 12 products there are almost no same-family alternatives yet. Build and test the engine with fixture products. It shows its value when the ~50 SKUs arrive.

---

## Item 15: saved layouts and quotation versions in a customer profile

**Decided 6 Dec 2026:** login is built by Burosys's own team inside their main website, as the proposal says. The Supabase login below is no longer ours to build; keep it as background for that team.

### What the client wants
Buying is not a one-time decision. Customers come back, turn a 6-seater into a 10-seater, and keep versions of layouts and quotations in a profile page. The quotation's QR code (item 14) reopens the design to keep editing.

### Chosen approach (research, 5 Dec 2026)
- **Supabase** for database, files and login:
  - Mumbai region (ap-south-1); billing can go through the Vercel Marketplace.
  - Pro plan $25/month. The free plan pauses after a week without use, so it is not suitable for production.
  - The Vercel project itself should be on Pro ($20 per member) for commercial use.
- **Login:**
  - **Email one-time code** (6 digits, not a magic link, because corporate link-scanners use up links), sent through **Resend** (free up to 3,000 emails/month).
  - Supabase's built-in mailer is limited to 2 emails/hour, so custom SMTP is required.
  - The **phone** number is collected as a profile field (sales wants it).
  - Phone OTP can come later through Supabase's Send-SMS hook and **MSG91** (about ₹0.20–0.30 per OTP). Burosys must first complete **TRAI DLT registration**: entity, sender ID and template, about ₹5,900 and 1–2 weeks. Avoid Firebase phone auth (about ₹6 per SMS, reported delivery problems in India) and Twilio Verify (about ₹12).
- **QR code:** the `qrcode` npm package (MIT; ask before adding it, per `CLAUDE.md`). Draw the modules as vector squares with `doc.rect` so print stays sharp.
  - 25–30 mm on A4, error correction M, 4-module white margin.
  - A short URL (`/d/<22-char id>`), printed as text under the code and clickable with `doc.link`.
- **Share links:**
  - At least 128 bits of randomness (`crypto.randomBytes(16)` as base64url, 22 characters).
  - Kept separate from database ids, so they can be revoked.
  - `noindex`, rate-limited, no personal data on the shared view.
  - Valid about 12 months. After the quote's validity ends, show "prices may have changed: request a revised quote" instead of an error.

### Phases
- **Phase A, with item 14: save without login.**
  - "Save & get link" stores a frozen version and returns the share link. The PDF gets the QR code.
  - A `claim_token` goes to localStorage; the server stores only its hash. Logging in later claims the designs. The public share id can never claim ownership.
  - Opening a share link loads a read-only view with "Edit a copy".
- **Phase B: profile page `/account`.**
  - Email OTP login.
  - Projects, each with versions: thumbnail, seats, total, date, note such as "10-seater".
  - Actions: open, duplicate as a new version, rename, compare two versions (seats, pieces and price differences), download the quotation again, delete.
  - Consent toggles. "Delete my account and designs."
- **Phase C: Burosys sales view.** Leads with their latest versions, filters, and export.

### Data model (Postgres, row-level security on every table)
```sql
customers(id uuid pk = auth.users.id, name, company, city, phone, email, marketing_ok bool default false, created_at)
projects(id uuid pk, owner uuid null references customers, name, created_at, updated_at)
versions(id uuid pk, project_id uuid references projects, n int, note text, design jsonb, quote jsonb,  -- priced lines + totals + quote number
         seats int, total_inr bigint, thumb_path text, created_at)
share_links(id text pk /* 22-char random */, version_id uuid references versions, expires_at, revoked bool default false)
claim_tokens(hash text pk, project_id uuid references projects, created_at)
```
- A version is **frozen**: editing a shared version creates the next version with a new quotation number.
- Plan background images go to a private storage bucket, served with short-lived signed URLs. Design JSON is capped at 1 MB.
- **Endpoints** (`api/`):
  - `POST /api/designs`: save a version (and a project if new).
  - `GET /api/d/:shareId`
  - `POST /api/claim`
  - `GET /api/me/projects`
  - Rate limits through Upstash Redis or Vercel Firewall.

### Privacy: India's DPDP Act 2023 and DPDP Rules 2025
Most duties apply from **13 May 2027**. Build them in from the start:
- **Notice:** a plain notice listing what is collected and why: save designs, send the quote, sales follow-up.
- **Consent:**
  - Saving and quoting are the purpose the user asked for.
  - Use a **separate, unticked** checkbox for sales calls and WhatsApp marketing.
  - Withdrawing must be as easy as consenting.
- **Rights:** access, correction and deletion, answered within 90 days, with a named contact person.
- **Retention:** a written retention policy, for example delete 2–3 years after last use, with notice first. Keep access logs for at least 1 year.
- **Security:** encryption and access control.
- **Breaches:** notify affected users, and the Board within 72 hours.
- **Processors:** Supabase, Vercel, Anthropic, Resend and MSG91. Have agreements with each.
- **AI chat:** never send name, phone or email to the AI provider, and say that chat answers go to an AI provider.

### Connects to
Lead capture (from the earlier review): the quotation form gains a **required phone** field. The same details create the customer record here, so the sales team gets one list.
