import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Drawing, Entry } from '../../src/core/api.ts';
import { cardAfter, nextTo, picturesIn } from '../../src/core/pictures.ts';

const entry = (path: string, dir = false): Entry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, dir });
/** What is there of each: the path, whether there is a file of it, and its drawing. */
const given = (...args: Parameters<typeof picturesIn>) => picturesIn(...args).map(({ path, isThere, drawing }) => [path, isThere, drawing?.drawing ?? null]);
const drawn = (name: string): Drawing => ({ drawing: `asset/konai/${name}.konai`, picture: `asset/${name}.png`, state: 'drawn', making: false });

test('the pictures in a folder: the files of that kind, in the order of the list', () => {
  const entries = [entry('pics/album.png', true), entry('pics/2.svg'), entry('pics/10.JPG'), entry('pics/notes.md'), entry('pics/x.konai')];
  assert.deepEqual(given('pics', entries, [drawn('a')], 'Linux x86_64'), [['pics/2.svg', true, null], ['pics/10.JPG', true, null]]);
  assert.deepEqual(given('pics', [], [drawn('a')], 'Linux x86_64'), []);
});

test('a drawing is there before its picture is, at its place', () => {
  const entries = [entry('asset/konai', true), entry('asset/a.png'), entry('asset/図 10.png')];
  assert.deepEqual(given('asset', entries, [drawn('a'), drawn('b'), drawn('図 9')], 'Linux x86_64'), [
    ['asset/a.png', true, 'asset/konai/a.konai'], ['asset/b.png', false, 'asset/konai/b.konai'], ['asset/図 9.png', false, 'asset/konai/図 9.konai'], ['asset/図 10.png', true, null],
  ]);
  // Its folder has none of them.
  assert.deepEqual(given('asset/konai', [entry('asset/konai/a.konai')], [drawn('a')], 'Linux x86_64'), []);
});

test('on Windows a picture is that of its drawing also in other capitals', () => {
  const entries = [entry('Asset/A.PNG')];
  assert.deepEqual(given('Asset', entries, [drawn('a'), drawn('b')], 'Win32'), [['Asset/A.PNG', true, 'asset/konai/a.konai'], ['asset/b.png', false, 'asset/konai/b.konai']]);
  assert.deepEqual(given('Asset', entries, [drawn('a')], 'Linux x86_64'), [['Asset/A.PNG', true, null]]);
});

test('from one that is gone, it goes on with the one after it, or the last one', () => {
  const order = ['p/2.png', 'p/10.png', 'p/図.png'];
  assert.deepEqual(['p/1.png', 'p/9.png', 'p/11.png', 'p/図 2.png'].map((gone) => nextTo(gone, order)), ['p/2.png', 'p/10.png', 'p/図.png', 'p/図.png']);
  assert.equal(nextTo('p/1.png', []), null);
});

test('the keys go from card to card, and stay at the ends', () => {
  // 0 1 2 / 3 4 5 / 6
  const go = (key: string, ...from: number[]) => from.map((at) => cardAfter(key, at, 7, 3));
  assert.deepEqual(go('ArrowRight', 0, 2, 6), [1, 3, 6]);
  assert.deepEqual(go('ArrowLeft', 0, 3, 6), [0, 2, 5]);
  assert.deepEqual(go('ArrowUp', 1, 4, 6), [1, 1, 3]);
  // The last row is shorter: down goes to its end.
  assert.deepEqual(go('ArrowDown', 0, 3, 5, 6), [3, 6, 6, 6]);
  assert.deepEqual([...go('Home', 4), ...go('End', 4)], [0, 6]);
  assert.deepEqual(go('a', 4), [null]);
});
