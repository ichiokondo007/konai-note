import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesIn, copiedHtml, isOfType, markIn, nameOfCopy } from '../../src/core/copiedPicture.ts';

const FOLDER = '0123456789abcdef';

test('copiedHtml: one <img> with the whole picture, and where it is from', () => {
  assert.equal(copiedHtml({ type: 'image/png', base64: 'AQID', folder: FOLDER, path: 'asset/図 1&2.png' }),
    `<img src="data:image/png;base64,AQID" data-konai-note="${FOLDER}/asset/図 1&amp;2.png">`);
});

test('markIn gives back what copiedHtml has written, whatever the name', () => {
  for (const path of ['a.png', 'asset/図 1&2.png', 'a"b.png', '<b>.png', '&amp;.png', '&quot;/&lt;.png', "it's.png", 'a\u00a0b.png', 'x/data-konai-note="/y.png', 'a\nb.png']) {
    assert.deepEqual(markIn(copiedHtml({ type: 'image/png', base64: 'AAAA', folder: FOLDER, path })), { folder: FOLDER, path }, path);
  }
});

test('markIn reads what a browser makes of it, and what Windows puts round it', () => {
  assert.deepEqual(markIn(`<html>\r\n<body>\r\n<!--StartFragment--><img data-konai-note="${FOLDER}/a&nbsp;&lt;&gt;&amp;&quot;.png"><!--EndFragment-->\r\n</body>\r\n</html>`), { folder: FOLDER, path: 'a\u00a0<>&".png' });
});

test('markIn: null for what is no mark', () => {
  const marks = ['', FOLDER, `${FOLDER}/`, '/a.png', 'a.png', `${FOLDER.slice(1)}/a.png`, `${FOLDER}0/a.png`, `${FOLDER.toUpperCase()}/a.png`, ` ${FOLDER}/a.png`];
  for (const mark of marks) assert.equal(markIn(`<img data-konai-note="${mark}">`), null, mark);
  for (const html of ['', 'text', '<img src="a.png">', `<img data-konai-note="${FOLDER}/a.png`, `data-konai-note=${FOLDER}/a.png`]) assert.equal(markIn(html), null, html);
});

test('markIn: a text of many MB is gone through once, and a mark that is too long for a path is none', () => {
  const start = performance.now();
  assert.equal(markIn(`<img data-konai-note="${FOLDER}/${'a'.repeat(1e6)}.png">`), null);
  assert.equal(markIn(`<img data-konai-note="${FOLDER}/${'&'.repeat(3e7)}`), null);
  assert.equal(markIn('data-konai-note='.repeat(2e6)), null);
  assert.deepEqual(markIn(`<img src="${'&'.repeat(3e7)}" data-konai-note="${FOLDER}/a.png">`), { folder: FOLDER, path: 'a.png' });
  assert.ok(performance.now() - start < 5000, `${performance.now() - start} ms`);
});

test('nameOfCopy: its own name; where that is not of its type, only the ending; null when it is no picture', () => {
  assert.equal(nameOfCopy('asset/図 1.png', 'image/png'), '図 1.png');
  assert.equal(nameOfCopy('a.JPG', 'image/jpeg'), 'a.JPG');
  assert.equal(nameOfCopy('asset/x.sh', 'image/png'), '.png');
  assert.equal(nameOfCopy('asset/x.png', 'image/svg+xml'), '.svg');
  assert.equal(nameOfCopy('', 'image/jpeg'), '.jpg');
  assert.equal(nameOfCopy('a.tiff', 'image/tiff'), null);
});

test('bytesIn: how many bytes a base64 text is, before it is decoded', () => {
  for (let length = 0; length < 10; length++) assert.equal(bytesIn(Buffer.alloc(length).toString('base64')), length);
  assert.equal(bytesIn(Buffer.alloc(20 * 1024 * 1024 + 1).toString('base64')), 20 * 1024 * 1024 + 1);
});

test('isOfType: whether the bytes are a picture of the type that is said', () => {
  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
  const text = (words: string) => new TextEncoder().encode(words);
  assert.equal(isOfType(PNG, 'image/png'), true);
  assert.equal(isOfType(PNG, 'image/jpeg'), false);
  assert.equal(isOfType(text('MZ and so on'), 'image/png'), false);
  // By its name only: it is a text, and has no beginning of its own.
  assert.equal(isOfType(text('<svg/>'), 'image/svg+xml'), true);
  for (const type of ['image/png', 'image/svg+xml', 'image/tiff']) assert.equal(isOfType(new Uint8Array(0), type), false, type);
  assert.equal(isOfType(PNG, 'image/tiff'), false);
});
