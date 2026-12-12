import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NARROW, PHONE_SHEET, PHONE_TOP, TOUCH, phoneSheet, tap } from '../src/device.ts';

test('the phone layout breakpoint is the same in the code and in the stylesheet', () => {
  // the 3D view, the piece card and the panel must switch to the phone layout together
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const queries = [...css.matchAll(/@media ([^{]*orientation: portrait[^{]*)\{/g)].map(m => m[1].trim());
  assert.ok(queries.length >= 3, 'the narrow rules are in styles.css');
  for (const q of queries) assert.equal(q, NARROW);
});

test('the phone layout\'s bars are the same size in the code and in the stylesheet', () => {
  // the 3D view is fitted between the top bar and the sheet, so they must agree
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  assert.equal(css.match(/--phone-top:\s*(\d+)px/)?.[1], String(PHONE_TOP));
  assert.equal(css.match(/--phone-sheet:\s*min\((\d+)px,\s*(\d+)dvh\)/)?.slice(1).join(' '), `${PHONE_SHEET.px} ${Math.round(PHONE_SHEET.share * 100)}`);
  assert.equal(phoneSheet(844), 388); assert.equal(phoneSheet(1024), 400);
});

test('without a browser the planner reads as a desktop', () => {
  assert.equal(TOUCH, false); assert.equal(tap, 'click');
});

test('the light on lit pieces is one colour in 3D and in the list, far from the red of the floor boxes', async () => {
  const { SPOT_COLOR } = await import('../src/three/spots.ts');
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  assert.equal(css.match(/--spot:\s*(#[0-9a-f]{6})/i)?.[1].toLowerCase(), SPOT_COLOR.toLowerCase());
  const red = readFileSync(new URL('../src/three/points.ts', import.meta.url), 'utf8').match(/const RED = '(#[0-9a-f]{6})'/i)?.[1];
  assert.ok(red, 'the floor boxes have their colour in points.ts');
  // hue, in degrees round the colour wheel
  const hue = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360;
  };
  const apart = (a: string, b: string) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
  assert.ok(apart(SPOT_COLOR, red!) > 90, 'not a red');
  assert.ok(apart(SPOT_COLOR, '#ff5733') > 90, 'not the orange of the selection');
});
