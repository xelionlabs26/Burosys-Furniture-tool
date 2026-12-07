import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { z } from 'zod';

/**
 * POST /api/parse-plan  { image: base64, mediaType, widthM? }  →  { plan }
 * Reads an office floor plan with Claude and returns rooms as rectangles plus doors and windows,
 * in coordinates normalised to the image (0–1000 on each axis). The browser turns that into metres.
 */
const RoomType = z.enum(['open', 'cabin', 'meeting', 'conference', 'reception', 'lounge', 'pantry', 'utility', 'corridor']);
const Plan = z.object({
  is_floor_plan: z.boolean().describe('false when the image is not a building floor plan'),
  image_width_m: z.number().describe('real-world width in metres spanned by the full image, from x = 0 to x = 1000'),
  scale_basis: z.string().describe('how the scale was found, e.g. "dimension string 12000 across the north wall" or "estimated from door widths"'),
  scale_confidence: z.enum(['high', 'medium', 'low']),
  rooms: z.array(z.object({
    name: z.string(),
    label_size_m: z.object({ a: z.number(), b: z.number() }).nullable().describe('the size printed inside this room on the drawing, in metres (e.g. "3.6M X 3.6M" → a 3.6, b 3.6; convert mm or feet), or null when none is printed'),
    type: RoomType,
    rects: z.array(z.object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() })),
  })),
  openings: z.array(z.object({
    kind: z.enum(['door', 'glassdoor', 'window', 'glazing', 'open']),
    x: z.number(), y: z.number(),
    width: z.number().describe('length of the opening along its wall, in the same 0–1000 units of that axis'),
    orientation: z.enum(['horizontal', 'vertical']).describe('direction in which the wall it sits on runs across the image'),
  })),
  notes: z.string().describe('one or two short sentences for the user about anything uncertain or simplified'),
});

const SYSTEM = `You convert drawings of office floor plans into a simple room model for a 3D space planner. A person will check and correct your result in a 2D editor, so aim for a faithful, clean first pass.

Coordinate system: normalised to the image. x runs from 0 at the left edge to 1000 at the right edge; y runs from 0 at the top edge to 1000 at the bottom edge. The two axes are normalised separately.

Work in this order. First find the outer walls of the floor. Then read every label printed on the drawing. Then trace each space between the walls.

Rooms
- Every space inside the outer walls is a room, however small: work areas, cabins, meeting rooms, reception, lounges, pantry or kitchen, toilets and baths, stores, and the corridors, passages, halls and lobbies that join them. A corridor is easy to miss: if there is floor between rooms that is not inside any of them, it is a corridor.
- Together the rooms must cover the whole floor inside the outer walls, with no gaps and no overlaps.
- Each room is one or more axis-aligned rectangles. Use two or three rectangles for L- or T-shaped rooms. If walls are slightly angled or curved, approximate with rectangles.
- Measure to the centre-line of the walls: the middle of the thick drawn wall line. Neighbouring rooms share an edge exactly, so use the identical number on both rooms for a shared wall.
- Every separate label naming a space (e.g. KITCHEN, DINING, LIVING ROOM) is its own room, even where the spaces are open to each other with no wall between them. Put the boundary where the drawing implies it and add an opening of kind "open" covering that whole shared boundary.
- Name rooms from the labels on the drawing where they exist; otherwise give a plain name such as "Open office" or "Cabin 2". Copy any size printed in the room into label_size_m.
- Leave out lift shafts, stair cores, ducts, and anything outside the outer walls such as balconies, verandas, terraces and gardens.
- Types: open (open-plan work area), cabin (private office), meeting (small meeting room, up to about 8 people), conference (large meeting or board room), reception, lounge (breakout or waiting), pantry (pantry, café, cafeteria), utility, corridor (passage or lobby).

Openings
- List every door (shown as a gap in the wall with a swing arc), glass door, window (a thin multi-line section in the wall) and full-height glass partition ("glazing"), on outer and inner walls alike. Give the centre point on the wall line and the width along the wall.
- Use kind "open" for a boundary between two of your rooms where no wall is drawn; its width is the full length of that boundary.
- orientation is the direction the wall runs: "horizontal" for a wall drawn left-to-right, "vertical" for one drawn top-to-bottom.
- Only list openings you can see. Do not invent windows.

Scale
- image_width_m is the real distance covered by the whole image width, including the margins around the drawing. Work it out from dimension strings, room sizes printed in rooms, a scale bar or a stated scale when the drawing has them, and say which in scale_basis. Dimensions on Indian drawings are usually millimetres, or feet and inches.
- With no dimensions, estimate from door widths (a single door is about 0.9 m) or furniture, and set scale_confidence to "low".

If the image is not a floor plan, set is_floor_plan to false, return empty rooms and openings, and say what the image shows in notes.`;

/*
 * Protection against abuse (each plan is a paid call): POST with JSON only, from our own pages only
 * (Origin; more sites in ALLOWED_ORIGINS), 8 plans per visitor in 10 minutes and a cap per hour
 * (PLAN_MAX_PER_HOUR, 60 by default). The same guards are in chat-reply.ts; each function is built by itself.
 */
const one = (v: string | string[] | undefined) => String(Array.isArray(v) ? v[0] : v ?? '').split(',')[0].trim().toLowerCase();
function fromOurSite(h: Record<string, string | string[] | undefined>): boolean {
  let from: string; try { from = new URL(one(h.origin)).host; } catch { return false; }
  const own = one(h['x-forwarded-host']) || one(h.host);
  const extra = (process.env.ALLOWED_ORIGINS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean).map(o => { try { return new URL(o).host; } catch { return o; } });
  return !!from && (from === own || extra.includes(from));
}
function counter(max: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const now = Date.now(), list = (hits.get(key) ?? []).filter(t => now - t < windowMs);
    list.push(now); hits.set(key, list); if (hits.size > 5000) hits.clear();
    return list.length > max;
  };
}
const perVisitor = counter(8, 10 * 60_000), perHour = counter(Number(process.env.PLAN_MAX_PER_HOUR) || 60, 60 * 60_000);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  if (!/^application\/json\b/i.test(String(req.headers['content-type'] ?? ''))) return res.status(415).json({ error: 'Send the plan as JSON.' });
  if (!fromOurSite(req.headers)) return res.status(403).json({ error: 'Plans can only be read from the Burosys planner.' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(501).json({ error: 'Automatic plan reading is not configured (ANTHROPIC_API_KEY is missing).' });
  const ip = String(req.headers['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
  if (perVisitor(ip)) return res.status(429).json({ error: 'Too many plans in a short time. Please try again in a few minutes.' });
  if (perHour('all')) return res.status(429).json({ error: 'The plan reader is busy. Please try again later, or draw the plan by hand.' });

  const { image, mediaType, widthM } = (req.body ?? {}) as { image?: string; mediaType?: string; widthM?: number };
  if (typeof image !== 'string' || image.length < 200 || image.length > 6_000_000) return res.status(400).json({ error: 'Send the plan as a base64 image under 4 MB.' });
  if (mediaType !== 'image/jpeg' && mediaType !== 'image/png') return res.status(400).json({ error: 'Only JPEG or PNG images are accepted.' });
  const known = typeof widthM === 'number' && widthM > 1 && widthM < 2000 ? widthM : null;

  // An organisation-level key (not tied to a workspace) must name the workspace on every request.
  const workspace = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  const client = new Anthropic(workspace ? { defaultHeaders: { 'anthropic-workspace-id': workspace } } : {});
  const effort = (['low', 'medium', 'high'] as const).find(e => e === process.env.PLAN_EFFORT) ?? 'medium';
  try {
    const msg = await client.beta.messages.parse({
      model: process.env.PLAN_MODEL || 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      output_config: { effort, format: betaZodOutputFormat(Plan) },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: known
            ? `Read this office floor plan. The drawing comes from a CAD file, so the scale is known: the full image width is exactly ${known.toFixed(3)} m. Return that value as image_width_m with scale_confidence "high".`
            : 'Read this office floor plan.' },
        ],
      }],
    });
    if (msg.stop_reason === 'refusal') return res.status(422).json({ error: 'This image could not be processed. Try another export of the plan, or trace it by hand.' });
    const plan = msg.parsed_output;
    if (!plan) return res.status(502).json({ error: 'The plan reader returned an incomplete answer. Please try again.' });
    if (!plan.is_floor_plan || !plan.rooms.length) return res.status(422).json({ error: `That does not look like a floor plan. ${plan.notes}`.trim() });
    if (known) plan.image_width_m = known;
    return res.status(200).json({ plan });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ error: 'The plan reader is busy. Please try again in a minute.' });
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) { console.error('parse-plan: API key rejected'); return res.status(501).json({ error: 'Automatic plan reading is not configured correctly.' }); }
    if (err instanceof Anthropic.BadRequestError) {
      console.error('parse-plan: bad request', err.message);
      // a problem with the key or its settings is ours to fix, not the customer's file
      if (/api key|workspace|model|permission|beta/i.test(err.message)) return res.status(501).json({ error: 'Automatic plan reading is not configured correctly.' });
      return res.status(400).json({ error: 'The plan image could not be read. Try a JPG or PDF export.' });
    }
    if (err instanceof Anthropic.APIError) { console.error('parse-plan: API error', err.status, err.message); return res.status(502).json({ error: 'The plan reader is unavailable right now. Please try again.' }); }
    console.error('parse-plan: unexpected', err);
    return res.status(500).json({ error: 'Something went wrong while reading the plan.' });
  }
}
