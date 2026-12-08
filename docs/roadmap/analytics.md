# Build plan: analytics (how visitors use the planner)

Written 8 Dec 2026. Open since the first review: we cannot tell how many visitors upload a plan, how many plans read well, how many finish the chat, or how many download a quotation. Without that, nobody can say where visitors give up.

## 1. What we want to know

A simple funnel, per day and per week:

1. Visits (the page opened).
2. Plans uploaded, by kind: picture, PDF, DXF, DWG. Plus "Try a sample office" and "Draw my own plan".
3. Plans read: well, failed (with the reason: not a plan, reader busy, reader down), and how long the reading took.
4. The team chat: started, finished, skipped; the look chosen.
5. The 3D studio opened; at least one piece placed or moved.
6. The quotation form opened; quotations downloaded (that is a lead).
7. Saved designs reopened from a quotation's QR code or link.
8. Where visitors came from: the referring site's name only (for example `burosys.com` or `google.com`) and `utm_source` when the link has one.
9. Device: phone, tablet or computer.

Nothing else. We do not need clicks on every button.

## 2. Privacy rules (must hold)

- **No personal data.** No names, phones, emails, company names, IP addresses, file names, room names or website addresses. The lead stays where it is (`leads/` in the Blob store) and is never joined to these events.
- **No cookies and nothing kept across visits.** A visit has a random id kept in `sessionStorage`, so it is gone when the tab closes. Nothing collected can identify a person, which is why no consent banner is planned; the privacy notice on burosys.com should still mention the counting (Burosys to confirm). Keep it that way: if someone later wants to follow returning visitors, that needs a consent banner and a new decision.
- Only a fixed list of event names and values is accepted, on the page and again on the server.

## 3. Choice of tool

| Option | What it costs us | Good | Not so good |
|---|---|---|---|
| **A. Our own counter** (recommended) | One small Vercel function, no new package | Exactly our funnel; no cookies; data stays in our Blob store; works the same in dev | We build the report ourselves (a CSV first) |
| B. Vercel Web Analytics | Usually the `@vercel/analytics` package (a new dependency, ask first) and a switch in the Vercel dashboard | Page views and referrers with no work, a ready dashboard | Custom events (our funnel) may need a paid Vercel plan: check the current terms before choosing |
| C. Google Analytics or similar | A script from outside | Familiar | Cookies, a consent banner, visitor data sent to a third party; too much for this |

Recommended: **A** for the funnel. B can be added later for page views if Nitish wants the ready dashboard; it does not replace A.

## 4. Design of option A

**On the page, `src/analytics.ts`:**
- `track(name, props?)`. Names are a TypeScript union: `visit`, `upload`, `sample`, `draw`, `read-ok`, `read-failed`, `chat-start`, `chat-done`, `chat-skip`, `look`, `studio`, `first-edit`, `quote-form`, `quote-done`, `saved-open`. Props are a small fixed set: `file` (`image | pdf | dxf | dwg`), `ms` (rounded to the second), `why` (`not-a-plan | busy | down | other`), `look` (a look id from `STYLES`), `device` (`phone | tablet | computer`, from `NARROW` and `TOUCH` in `src/device.ts`), `from` (referrer host or `utm_source`, cut to 60 characters, only on `visit`).
- The events of one visit are kept in memory, in order, with the time since the visit began. They are sent as **one** small JSON body with `navigator.sendBeacon('/api/events', …)` when the page is hidden (`visibilitychange`) and right after `quote-done`. Each send carries all events so far, so a later send replaces an earlier one.
- Sending must never slow or break the planner: wrap it in `try/catch`, cap a visit at 200 events, and do nothing in tests.
- Calls go where the event happens: `Start.tsx` (upload, sample, draw, read-ok, read-failed), `TeamChat.tsx` (chat events, look), `Studio.tsx` and the store (studio, first-edit), the quotation dialog (quote-form, quote-done), `SavedLink` in `App.tsx` (saved-open).

**On the server, `api/events.ts`** (self-contained like `api/quotes.ts`: it imports nothing of ours):
- POST with JSON, from our own site only: the same `Origin` check as `api/parse-plan.ts` (`ALLOWED_ORIGINS` too). Body under 16 KB. A limit per visitor per hour.
- Check every event against the allowed names and values; drop the rest.
- Store one blob per visit: `events/<yyyy-mm-dd>/<visit id>.json`, overwritten by later sends from the same visit. Private Blob store as for quotations; `.data/events/` with `npm run dev`. About one small write per visit, so the cost stays tiny.
- **Report:** GET `/api/events?report=csv&key=…&days=30`, with the same `LEADS_KEY` as the leads CSV. One row per day: visits, uploads by file kind, plans read, plans failed, median reading time, chats started and finished, studio opened, quotation forms opened, quotations downloaded, saved designs reopened, visits by device, top 5 sources. Then the funnel as percentages of visits.
- Never log event bodies.

## 5. Step-by-step for Claude Code

1. `src/analytics.ts` with the event list, the visit buffer and `sendBeacon`. Unit tests in `tests/analytics.test.ts`: unknown names and props are dropped; the body never contains a file name or a lead field even if one is passed by mistake; 200-event cap.
2. `api/events.ts`: checks, storage, report. Tests in `tests/guard.test.ts` style: 403 from another site, 415 not JSON, 413 too large, unknown events dropped, the CSV adds up for three made-up visits stored in a temporary folder.
3. Call `track` in the places listed in §4.
4. Check in the app with Playwright against `npm run dev`: one visit that uploads the sample DXF, answers the chat, opens the studio and downloads a quotation; then read `/api/events?report=csv&key=…` and see one visit with each step. Also check that closing the tab mid-chat still records the steps so far.
5. Add `api/events.ts` to `vercel.json` (`maxDuration` 10), the README's env table and folder map, and `CLAUDE.md`. Merge only when Nitish says "merge".

## 6. Open points
- Option A, B or both (§3). Recommended: A.
- Is the CSV enough to start with, or should there be a small page with the funnel drawn as bars? A page can come later, behind the same key.
- How long to keep the events: proposed 13 months, then a monthly clean-up deletes older days.
