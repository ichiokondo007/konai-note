import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPlace, openingPlace, tellsPlace, type Rect } from '../../src/core/windowPlace.ts';

const rect = (x: number, y: number, width: number, height: number): Rect => ({ x, y, width, height });
const place = (x: number, y: number, width: number, height: number, maximized = false) => ({ ...rect(x, y, width, height), maximized });
/** With a task bar of 40 at its bottom. */
const MAIN = rect(0, 0, 1920, 1040);
const RIGHT = rect(1920, 0, 2560, 1400);
const LEFT = rect(-1600, -200, 1600, 900);

test('openingPlace: the first start, in the middle, and not larger than the screen', () => {
  assert.deepEqual(openingPlace(null, [MAIN, RIGHT]), { width: 1280, height: 800 });
  assert.deepEqual(openingPlace(null, [rect(0, 0, 1024, 728), RIGHT]), { width: 1024, height: 728 });
});
test('openingPlace: where it was, when that is there', () => {
  for (const saved of [place(100, 50, 900, 700), place(2000, 100, 2000, 1200), place(-1500, -150, 800, 600), place(0, 0, 1920, 1040),
    // Over two screens; with the unseen edge Windows has; half out at a side, and low, but to be taken hold of.
    place(1500, 100, 900, 700), place(-8, 0, 976, 1048 - 8), place(1920 + 2560 - 500, 100, 900, 700), place(100, 700, 900, 600)]) {
    const { maximized: _, ...same } = saved;
    assert.deepEqual(openingPlace(saved, [MAIN, RIGHT, LEFT]), same, JSON.stringify(saved));
  }
});
test('openingPlace: its screen is unplugged', () => {
  assert.deepEqual(openingPlace(place(2500, 300, 900, 700), [MAIN]), rect(1020, 300, 900, 700));
  assert.deepEqual(openingPlace(place(-1500, -150, 800, 600), [MAIN]), rect(0, 0, 800, 600));
  // Larger than the one that is left; the nearest one of several.
  assert.deepEqual(openingPlace(place(2000, 100, 2400, 1300), [MAIN]), rect(0, 0, 1920, 1040));
  assert.deepEqual(openingPlace(place(5000, 100, 900, 700), [LEFT, MAIN]), rect(1020, 100, 900, 700));
  // What it goes back to from being maximized, too.
  assert.deepEqual(openingPlace(place(2500, 300, 900, 700, true), [MAIN]), rect(1020, 300, 900, 700));
});
test('openingPlace: its screen is smaller now', () => {
  assert.deepEqual(openingPlace(place(1000, 600, 900, 400), [rect(0, 0, 1280, 680)]), rect(380, 200, 900, 480));
  assert.deepEqual(openingPlace(place(100, 50, 1700, 900), [rect(0, 0, 1280, 680)]), rect(0, 0, 1280, 680));
  // Smaller than the window can be: from its corner.
  assert.deepEqual(openingPlace(place(300, 200, 900, 700), [rect(10, 20, 600, 400)]), rect(10, 20, 640, 480));
});
test('openingPlace: too little of it is seen', () => {
  // Its top is over the screen, and nothing is left to take hold of; only a strip at a side, or at the bottom.
  assert.deepEqual(openingPlace(place(100, -40, 900, 700), [MAIN]), rect(100, 0, 900, 700));
  assert.deepEqual(openingPlace(place(1850, 100, 900, 700), [MAIN]), rect(1020, 100, 900, 700));
  assert.deepEqual(openingPlace(place(100, 1000, 900, 700), [MAIN]), rect(100, 340, 900, 700));
  // Under the task bar of a screen at negative coordinates.
  assert.deepEqual(openingPlace(place(-1500, 690, 800, 600), [MAIN, LEFT]), rect(-1500, 100, 800, 600));
});
test('openingPlace: the size alone, where the OS tells no place', () => {
  const saved = { x: null, y: null, width: 2000, height: 1200, maximized: false };
  assert.deepEqual(openingPlace(saved, [MAIN, RIGHT]), { width: 2000, height: 1200 });
  assert.deepEqual(openingPlace(saved, [MAIN]), { width: 1920, height: 1040 });
  // No screen at all is told.
  assert.deepEqual(openingPlace(place(1, 2, 900, 700), []), { width: 900, height: 700 });
});
test('checkPlace: whatever comes', () => {
  assert.deepEqual(checkPlace({ x: 1.4, y: -2, width: 700.6, height: 500, maximized: true, more: 1 }), place(1, -2, 701, 500, true));
  assert.deepEqual(checkPlace({ x: 1, y: 'a', width: 700, height: 500, maximized: 'yes' }), { x: null, y: null, width: 700, height: 500, maximized: false });
  for (const value of [undefined, null, 1, 'x', [], {}, { width: 700 }, { width: 0, height: 5 }, { width: NaN, height: 5 }, { width: 1e9, height: 5 }]) assert.equal(checkPlace(value), null);
});
test('tellsPlace: not Wayland, by the switch first', () => {
  assert.deepEqual([tellsPlace('win32', '', undefined), tellsPlace('linux', '', 'x11'), tellsPlace('linux', '', undefined), tellsPlace('linux', 'x11', 'wayland')], [true, true, true, true]);
  assert.deepEqual([tellsPlace('linux', '', 'wayland'), tellsPlace('linux', 'wayland', 'x11')], [false, false]);
});
