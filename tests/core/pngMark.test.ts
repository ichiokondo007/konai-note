import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { markOf, withMark } from '../../src/core/pngMark.ts';

/** Made by konai-draw 0.9.3 (--konai-render). */
const PNG = new Uint8Array(readFileSync(new URL('../fixtures/drawing.png', import.meta.url)));
const HASH = 'a3'.repeat(32);

/** The chunks as read here, not by the code under test, each with its CRC checked. */
function chunks(png: Uint8Array): { type: string; data: string; bytes: Buffer }[] {
  const b = Buffer.from(png);
  const found = [];
  for (let at = 8, end = 0; at < b.length; at = end) {
    end = at + 12 + b.readUInt32BE(at);
    assert.equal(b.readUInt32BE(end - 4), crc32(b.subarray(at + 4, end - 4)), 'CRC');
    found.push({ type: b.toString('latin1', at + 4, at + 8), data: b.toString('latin1', at + 8, end - 4), bytes: b.subarray(at, end) });
  }
  return found;
}

test('a mark is read as it was put in, right after IHDR', () => {
  assert.equal(markOf(PNG), null);
  const marked = withMark(PNG, HASH);
  assert.equal(markOf(marked), HASH);
  const [head, mark, ...rest] = chunks(marked);
  assert.deepEqual([mark!.type, mark!.data], ['tEXt', `konai-note\x001:${HASH}`]);
  // Not a byte of the rest is changed.
  assert.deepEqual(marked.subarray(0, 8), PNG.subarray(0, 8));
  assert.deepEqual([head, ...rest].map((c) => c!.bytes), chunks(PNG).map((c) => c.bytes));
});

test('a mark put in again replaces the one there', () => {
  const again = withMark(withMark(PNG, HASH), 'b4');
  assert.equal(markOf(again), 'b4');
  assert.deepEqual(again, withMark(PNG, 'b4'));
});

test('a picture in the middle of a buffer', () => {
  const all = new Uint8Array(PNG.length + 6);
  all.set(PNG, 3);
  assert.deepEqual(withMark(all.subarray(3, 3 + PNG.length), HASH), withMark(PNG, HASH));
});

/** The same picture with a chunk put in after IHDR, made here. */
function withChunk(type: string, data: string): Uint8Array {
  const named = Buffer.from(type + data, 'latin1');
  const chunk = Buffer.alloc(named.length + 8);
  chunk.writeUInt32BE(data.length);
  named.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(named), named.length + 4);
  return Buffer.concat([PNG.subarray(0, 33), chunk, PNG.subarray(33)]);
}

test('a text that is not the mark stays', () => {
  const other = withChunk('tEXt', 'Comment\x001:x');
  assert.equal(markOf(other), null);
  assert.deepEqual(chunks(withMark(other, HASH)).map((c) => c.type).slice(0, 3), ['IHDR', 'tEXt', 'tEXt']);
  assert.equal(chunks(withMark(other, HASH))[2]!.data, 'Comment\x001:x');
});

test('a mark of a version that is not known is none', () => {
  assert.equal(markOf(withChunk('tEXt', `konai-note\x002:${HASH}`)), null);
});

test('what is no whole PNG has no mark and takes none', () => {
  const marked = withMark(PNG, HASH);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  // Cut inside the signature, inside a chunk, after the mark, and before the last byte.
  const cut = [4, 20, 33, marked.length - 12, marked.length - 1].map((n) => marked.subarray(0, n));
  for (const bytes of [...cut, jpeg, new Uint8Array()]) {
    assert.equal(markOf(bytes), null);
    assert.throws(() => withMark(bytes, HASH));
  }
});

test('a huge mark is none', () => {
  const huge = withChunk('tEXt', `konai-note\x001:${'a'.repeat(200_000)}`);
  assert.equal(markOf(huge), null);
  assert.equal(markOf(withMark(huge, HASH)), HASH);
  // 256 bytes of data are the most: the keyword and `1:` take 13 of them.
  assert.equal(markOf(withMark(PNG, 'a'.repeat(243))), 'a'.repeat(243));
  assert.equal(markOf(withMark(PNG, 'a'.repeat(244))), null);
});
