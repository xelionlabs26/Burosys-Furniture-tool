/**
 * Where the card of the selected piece goes on screen: beside the piece, never over it.
 * Everything is in window pixels. Kept free of React and three.js so it can be tested by itself.
 */
export interface Box { x0: number; y0: number; x1: number; y1: number }
export type CardSide = 'right' | 'left' | 'below' | 'above' | 'panel' | 'edge';

/** the card keeps this far from the piece */
export const CARD_GAP = 18;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(Math.max(lo, hi), v));

/**
 * `piece` is the box round the piece as it shows on screen; `free` is the part of the 3D view the card may
 * use (clear of the side panel and the toolbar); `panel` is the side panel.
 * The card goes to the right of the piece, else to its left, below it or above it: the first of these with
 * room for the whole card. The side it had last time is kept while it still has room, so the card does not
 * jump about while the piece is dragged. When the piece is so large on screen that no side has room, the
 * card moves over the side panel, as it does on a phone: the piece is still seen whole.
 */
export function cardSpot(piece: Box, card: { w: number; h: number }, free: Box, panel: Box | null, prev?: CardSide, gap = CARD_GAP): { x: number; y: number; side: CardSide } {
  // only the part of the piece that shows in the free area matters
  const b: Box = { x0: Math.max(piece.x0, free.x0), y0: Math.max(piece.y0, free.y0), x1: Math.min(piece.x1, free.x1), y1: Math.min(piece.y1, free.y1) };
  const midY = clamp((b.y0 + b.y1) / 2 - card.h / 2, free.y0, free.y1 - card.h), midX = clamp((b.x0 + b.x1) / 2 - card.w / 2, free.x0, free.x1 - card.w);
  // the piece is not in the free area at all: anywhere will do
  if (b.x1 <= b.x0 || b.y1 <= b.y0) return { x: midX, y: midY, side: 'right' };
  const at: Record<'right' | 'left' | 'below' | 'above', { x: number; y: number; ok: boolean }> = {
    right: { x: b.x1 + gap, y: midY, ok: b.x1 + gap + card.w <= free.x1 && card.h <= free.y1 - free.y0 },
    left: { x: b.x0 - gap - card.w, y: midY, ok: b.x0 - gap - card.w >= free.x0 && card.h <= free.y1 - free.y0 },
    below: { x: midX, y: b.y1 + gap, ok: b.y1 + gap + card.h <= free.y1 && card.w <= free.x1 - free.x0 },
    above: { x: midX, y: b.y0 - gap - card.h, ok: b.y0 - gap - card.h >= free.y0 && card.w <= free.x1 - free.x0 },
  };
  const order: ('right' | 'left' | 'below' | 'above')[] = ['right', 'left', 'below', 'above'];
  if (prev && prev !== 'panel' && prev !== 'edge' && at[prev].ok) return { x: at[prev].x, y: at[prev].y, side: prev };
  for (const s of order) if (at[s].ok) return { x: at[s].x, y: at[s].y, side: s };
  // no room beside the piece: over the side panel, level with the piece
  if (panel) return { x: Math.max(panel.x0, panel.x1 - card.w - 12), y: clamp((b.y0 + b.y1) / 2 - card.h / 2, panel.y0 + 12, panel.y1 - card.h - 12), side: 'panel' };
  // no panel to go to: against the edge of the view on the side with the most room
  const room = { right: free.x1 - b.x1, left: b.x0 - free.x0 };
  return room.right >= room.left ? { x: free.x1 - card.w, y: midY, side: 'edge' } : { x: free.x0, y: midY, side: 'edge' };
}
