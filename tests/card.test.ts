import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CARD_GAP, cardSpot, type Box } from '../src/ui/cardSpot.ts';

// a 1366 × 768 window: the panel takes the right 376 px, the toolbar the bottom 84 px
const PANEL: Box = { x0: 990, y0: 16, x1: 1350, y1: 752 }, FREE: Box = { x0: 12, y0: 12, x1: 978, y1: 684 }, CARD = { w: 272, h: 520 };
const over = (b: Box, s: { x: number; y: number }) => Math.min(b.x1, s.x + CARD.w) > Math.max(b.x0, s.x) && Math.min(b.y1, s.y + CARD.h) > Math.max(b.y0, s.y);
const inside = (a: Box, s: { x: number; y: number }) => s.x >= a.x0 && s.y >= a.y0 && s.x + CARD.w <= a.x1 && s.y + CARD.h <= a.y1;

test('the card of a selected piece stands beside the piece, never over it', () => {
  // a piece on the left of the view: the card goes to its right, level with it
  const left: Box = { x0: 200, y0: 300, x1: 420, y1: 460 }, a = cardSpot(left, CARD, FREE, PANEL);
  assert.equal(a.side, 'right'); assert.equal(a.x, left.x1 + CARD_GAP); assert.ok(!over(left, a) && inside(FREE, a));
  // a piece near the panel: no room on its right, so the card goes to its left
  const right: Box = { x0: 700, y0: 300, x1: 940, y1: 460 }, b = cardSpot(right, CARD, FREE, PANEL);
  assert.equal(b.side, 'left'); assert.equal(b.x + CARD.w, right.x0 - CARD_GAP); assert.ok(!over(right, b) && inside(FREE, b));
  // a wide piece across the top of the view: the card goes below it
  const wide: Box = { x0: 60, y0: 20, x1: 940, y1: 130 }, c = cardSpot(wide, CARD, FREE, PANEL);
  assert.equal(c.side, 'below'); assert.ok(!over(wide, c) && inside(FREE, c));
  // and one across the bottom: above it
  const low: Box = { x0: 60, y0: 580, x1: 940, y1: 680 }, d = cardSpot(low, CARD, FREE, PANEL);
  assert.equal(d.side, 'above'); assert.ok(!over(low, d) && inside(FREE, d));
  // near the top or bottom edge the card stays on screen
  const top = cardSpot({ x0: 200, y0: 14, x1: 420, y1: 90 }, CARD, FREE, PANEL); assert.equal(top.y, FREE.y0);
  const bottom = cardSpot({ x0: 200, y0: 640, x1: 420, y1: 684 }, CARD, FREE, PANEL); assert.equal(bottom.y + CARD.h, FREE.y1);
});

test('a piece that fills the view sends its card over the side panel', () => {
  const big: Box = { x0: 150, y0: 120, x1: 860, y1: 600 }, s = cardSpot(big, CARD, FREE, PANEL);
  assert.equal(s.side, 'panel');
  assert.ok(!over(big, s), 'the piece is still seen whole');
  assert.ok(inside(PANEL, s), 'and the card stays on the panel, on screen');
  // a piece that reaches under the panel and off the screen: only the part in the view counts
  const huge = cardSpot({ x0: -300, y0: -100, x1: 1500, y1: 900 }, CARD, FREE, PANEL);
  assert.equal(huge.side, 'panel'); assert.ok(inside(PANEL, huge));
  // with no panel (it is hidden), the card goes to the edge of the view with the most room
  const none = cardSpot(big, CARD, FREE, null);
  assert.equal(none.side, 'edge'); assert.equal(none.x, FREE.x0);
});

test('the card keeps its side while the piece is dragged, as long as it fits there', () => {
  // in the middle of the view both sides have room: the card stays on the side it was on
  const mid: Box = { x0: 400, y0: 300, x1: 560, y1: 420 };
  assert.equal(cardSpot(mid, CARD, FREE, PANEL).side, 'right');
  assert.equal(cardSpot(mid, CARD, FREE, PANEL, 'left').side, 'left');
  assert.equal(cardSpot(mid, CARD, FREE, PANEL, 'right').side, 'right');
  // dragged on towards the panel, the right side runs out of room and the card changes side
  assert.equal(cardSpot({ x0: 600, y0: 300, x1: 760, y1: 420 }, CARD, FREE, PANEL, 'right').side, 'left');
  // back from the panel: beside the piece again
  assert.equal(cardSpot(mid, CARD, FREE, PANEL, 'panel').side, 'right');
});

test('wherever a piece is and however large, the card never covers it', () => {
  let n = 0;
  for (let w = 40; w <= 900; w += 86) for (let h = 40; h <= 640; h += 75) for (let x = -200; x <= 1100; x += 97) for (let y = -150; y <= 760; y += 83) {
    const b: Box = { x0: x, y0: y, x1: x + w, y1: y + h }, s = cardSpot(b, CARD, FREE, PANEL);
    // the part of the piece that shows in the 3D view
    const seen: Box = { x0: Math.max(b.x0, 0), y0: Math.max(b.y0, 0), x1: Math.min(b.x1, PANEL.x0), y1: Math.min(b.y1, 768) };
    if (seen.x1 > seen.x0 && seen.y1 > seen.y0 && s.side !== 'panel') assert.ok(!over({ x0: Math.max(seen.x0, FREE.x0), y0: Math.max(seen.y0, FREE.y0), x1: Math.min(seen.x1, FREE.x1), y1: Math.min(seen.y1, FREE.y1) }, s), JSON.stringify([b, s]));
    assert.ok(s.x >= 0 && s.y >= 0 && s.x + CARD.w <= 1366 && s.y + CARD.h <= 768, 'on screen: ' + JSON.stringify([b, s]));
    if (s.side === 'panel') assert.ok(s.x >= PANEL.x0);
    n++;
  }
  assert.ok(n > 5000);
});
