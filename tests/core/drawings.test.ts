import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Drawing } from '../../src/core/api.ts';
import { DRAWINGS, drawingContent, drawingName, drawingOf, drawingWith, EMPTY_DRAWING, mustMake, pictureOf, saidInstead, whyNotDrawing } from '../../src/core/drawings.ts';

test('pictures and drawings belong together only right in asset/', () => {
  assert.equal(DRAWINGS, 'asset/konai');
  assert.equal(drawingOf('asset/hoge.png'), 'asset/konai/hoge.konai');
  assert.equal(drawingOf('asset/図 #1.png'), 'asset/konai/図 #1.konai');
  for (const p of ['hoge.png', 'docs/asset/hoge.png', 'asset/sub/hoge.png', 'asset/hoge.jpg']) assert.equal(drawingOf(p), null);
  assert.equal(pictureOf('asset/konai/hoge.konai'), 'asset/hoge.png');
  for (const p of ['hoge.konai', 'asset/hoge.konai', 'asset/konai/sub/hoge.konai']) assert.equal(pictureOf(p), null);
});

test('a name that is typed', () => {
  assert.equal(drawingName('  構成図 '), '構成図');
  assert.equal(drawingName('hoge.konai'), 'hoge');
  assert.equal(drawingName('hoge.PNG'), 'hoge');
  // With `.konai`, up to 255 bytes of UTF-8.
  assert.equal(drawingName('x'.repeat(249)), 'x'.repeat(249));
  for (const n of ['', '.', 'a/b', 'a:b', 'CON', 'con.x', '.konai', 'x'.repeat(250), '図'.repeat(84)]) assert.equal(drawingName(n), null);
});

test('why a name that is typed cannot be that of a drawing', () => {
  assert.deepEqual([' 構成図 ', 'x'.repeat(249), '', 'a/b', 'CON', 'con.x.png', 'x'.repeat(250), '図'.repeat(84)].map(whyNotDrawing),
    [null, null, 'badName', 'badName', 'nameOfWindows', 'nameOfWindows', 'nameTooLong', 'nameTooLong']);
});

test('what of a drawing makes its picture', () => {
  assert.equal(drawingContent(EMPTY_DRAWING).kind, 'empty');
  for (const t of ['', '{', '[]', 'null', '{"type":"excalidraw","elements":[]}', '{"type":"konai-draw"}']) assert.equal(drawingContent(t).kind, 'notDrawing');
  const at = (zoom: number, x: number) => JSON.stringify({ type: 'konai-draw', version: 2, elements: [{ type: 'rectangle', x }], appState: { viewBackgroundColor: '#ffffff', zoom, scrollX: zoom, scrollY: 0 }, files: {} }, null, 2);
  assert.deepEqual(drawingContent(at(1, 5)), drawingContent(at(3, 5))); // only where one looks
  assert.deepEqual(drawingContent(at(1, 5)), drawingContent(`\uFEFF${at(1, 5).replaceAll('\n', '\r\n')}`));
  assert.notDeepEqual(drawingContent(at(1, 5)), drawingContent(at(1, 6)));
  assert.notDeepEqual(drawingContent(at(1, 5)), drawingContent(at(1, 5).replace('#ffffff', '#000000'))); // the ground is in the picture
});

test('the empty drawing is as konai-draw writes one', () => {
  assert.deepEqual(JSON.parse(EMPTY_DRAWING), { type: 'konai-draw', version: 2, elements: [], appState: { viewBackgroundColor: '#ffffff', zoom: 1, scrollX: 0, scrollY: 0 }, files: {} });
});

test('when a picture is made', () => {
  assert.equal(mustMake('d1', null, false), true); // there is no PNG
  assert.equal(mustMake('d1', { mark: 'd1' }, true), false); // they match (git pull, another computer)
  assert.equal(mustMake('d2', { mark: 'd1' }, false), true); // only the drawing changed, seen even if note was not running
  assert.equal(mustMake('d1', { mark: null }, false), false); // a PNG a person put there is left alone
  assert.equal(mustMake('d1', { mark: null }, true), true); // that drawing was just changed
});

test('a drawing nested too deep to be written again is none', () => {
  const deep = `{"type":"konai-draw","elements":[${'['.repeat(20_000)}${']'.repeat(20_000)}]}`;
  assert.deepEqual(drawingContent(deep), { kind: 'notDrawing' });
});

test('a backslash, which leads elsewhere on Windows, pairs nothing', () => {
  assert.equal(drawingOf('asset/..\\..\\x.png'), null);
  assert.equal(pictureOf('asset/konai/..\\..\\x.konai'), null);
});

test('the drawing of a picture: on Windows also by a name in other capitals', () => {
  const all = ['asset/Hoge.png', 'asset/図.png'].map((picture): Drawing => ({ drawing: '', picture, state: 'drawn', making: false }));
  // As navigator.platform says it.
  for (const platform of ['Win32', 'Linux x86_64']) {
    assert.equal(drawingWith(all, 'asset/Hoge.png', platform), all[0]);
    assert.equal(drawingWith(all, 'asset/図.png', platform), all[1]);
    assert.equal(drawingWith(all, 'asset/none.png', platform), undefined);
  }
  assert.equal(drawingWith(all, 'ASSET/hoge.PNG', 'Win32'), all[0]);
  // Two files there.
  assert.equal(drawingWith(all, 'asset/hoge.png', 'Linux x86_64'), undefined);
});

test('what is said in the place of a picture', () => {
  const of = (state: Drawing['state'], making = false): Drawing => ({ drawing: 'asset/konai/a.konai', picture: 'asset/a.png', state, making });
  assert.deepEqual([of('empty'), of('notDrawing'), of('drawn'), of('drawn', true), undefined].map((drawing) => saidInstead(drawing, false)),
    ['imageNotDrawn', 'imageNotDrawing', 'imageNotYet', 'imageMaking', 'imageNotFound']);
  // The picture that is there is shown, but not that of a drawing that is empty now.
  assert.deepEqual([of('empty'), of('notDrawing'), of('drawn'), of('drawn', true), undefined].map((drawing) => saidInstead(drawing, true)),
    ['imageNotDrawn', null, null, null, null]);
});
