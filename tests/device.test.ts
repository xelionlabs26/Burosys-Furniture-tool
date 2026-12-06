import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { NARROW, TOUCH, tap } from '../src/device.ts';

test('the phone layout breakpoint is the same in the code and in the stylesheet', () => {
  // the 3D view, the piece card and the panel must switch to the phone layout together
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
  const queries = [...css.matchAll(/@media ([^{]*orientation: portrait[^{]*)\{/g)].map(m => m[1].trim());
  assert.ok(queries.length >= 3, 'the narrow rules are in styles.css');
  for (const q of queries) assert.equal(q, NARROW);
});

test('without a browser the planner reads as a desktop', () => {
  assert.equal(TOUCH, false); assert.equal(tap, 'click');
});
