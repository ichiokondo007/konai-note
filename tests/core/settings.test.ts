import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSettings, DEFAULTS, fontPercent, nextTheme, stepFont } from '../../src/core/settings.ts';

test('checkSettings: whatever comes, the settings have their form', () => {
  assert.deepEqual(checkSettings(null, DEFAULTS), DEFAULTS);
  assert.deepEqual(
    checkSettings({ lang: 'fr', theme: 'dark', fontSize: 99, sidebar: 'x', view: 'split', lastRoot: 5 }, DEFAULTS),
    { ...DEFAULTS, theme: 'dark', fontSize: 24, view: 'split' },
  );
  for (const value of [undefined, 1, 'x', [], {}, { more: 1 }]) assert.deepEqual(checkSettings(value, DEFAULTS), DEFAULTS);
  const all = { lang: 'ja', theme: 'light', fontSize: 18, sidebar: false, sideWidth: 300, view: 'source', lastRoot: '/a', konaiDraw: '/b/konai-draw', window: { x: -5, y: 6, width: 700, height: 500, maximized: true } } as const;
  assert.deepEqual(checkSettings({ ...all, more: 1 }, DEFAULTS), all);
});

test('checkSettings: the size of the letters is a whole number from 12 to 24', () => {
  const size = (fontSize: unknown): number => checkSettings({ fontSize }, DEFAULTS).fontSize;
  assert.deepEqual([12, 24, 11, -1, 1e9, 14.6].map(size), [12, 24, 12, 12, 24, 15]);
  assert.deepEqual([NaN, Infinity, '18', null].map(size), [15, 15, 15, 15]);
});

test('checkSettings: the width of the list', () => {
  const width = (sideWidth: unknown): number => checkSettings({ sideWidth }, DEFAULTS).sideWidth;
  assert.deepEqual([300, 300.4, 1, 1e9, NaN, '300', null].map(width), [300, 300, 160, 600, 250, 250, 250]);
});

test('checkSettings: what is missing is that of the defaults it is given', () => {
  assert.equal(checkSettings({}, { ...DEFAULTS, lang: 'ja' }).lang, 'ja');
  assert.equal(checkSettings({ lang: 'en' }, { ...DEFAULTS, lang: 'ja' }).lang, 'en');
});

test('checkSettings: the last folder is an absolute path', () => {
  const root = (lastRoot: unknown): string | null => checkSettings({ lastRoot }, DEFAULTS).lastRoot;
  for (const path of ['/home/a', 'C:\\a', 'c:/a', '\\\\server\\a']) assert.equal(root(path), path);
  for (const path of ['', '.', 'a', '../a', 'a/b', 'C:a', '\\a', '~/a']) assert.equal(root(path), null);
  assert.equal(checkSettings({ lastRoot: 'a' }, { ...DEFAULTS, lastRoot: '/b' }).lastRoot, '/b');
});

test('checkSettings: the chosen konai-draw is an absolute path', () => {
  const chosen = (konaiDraw: unknown): string | null => checkSettings({ konaiDraw }, DEFAULTS).konaiDraw;
  for (const path of ['/opt/konai-draw', 'C:\\k\\konai-draw.exe']) assert.equal(chosen(path), path);
  for (const path of ['', 'konai-draw', './konai-draw', 'C:konai-draw.exe', 5, null]) assert.equal(chosen(path), null);
  assert.equal(checkSettings({ konaiDraw: null }, { ...DEFAULTS, konaiDraw: '/b' }).konaiDraw, null);
});

test('nextTheme goes round', () => {
  assert.deepEqual((['system', 'light', 'dark'] as const).map(nextTheme), ['light', 'dark', 'system']);
});

test('stepFont stays in its limits, and 15 px is 100%', () => {
  assert.deepEqual([stepFont(15, 1), stepFont(24, 1), stepFont(15, -1), stepFont(12, -1)], [16, 24, 14, 12]);
  assert.deepEqual([12, 15, 24].map(fontPercent), ['80%', '100%', '160%']);
});
