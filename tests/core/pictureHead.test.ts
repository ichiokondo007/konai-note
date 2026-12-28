import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pictureHead } from '../../src/core/pictureHead.ts';

const u16 = (n: number): number[] => [n >> 8 & 255, n & 255];
const u32 = (n: number): number[] => [...u16(n >>> 16), ...u16(n)];
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));
const segment = (marker: number, data: number[], length = data.length + 2): number[] => [0xff, marker, ...u16(length), ...data];
/** 300 wide, 200 high. */
const sof = (marker = 0xc0, width = 300, height = 200): number[] => segment(marker, [8, ...u16(height), ...u16(width), 1, 1, 0x11, 0]);
const JFIF = segment(0xe0, [...ascii('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const SOS = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
/** entries: a tag and its value, as SHORT. count: how many there are said to be. */
function exif(little: boolean, entries: [number, number][], { count = entries.length, at = 8, type = 3 } = {}): number[] {
  const order = (bytes: number[]): number[] => (little ? bytes.reverse() : bytes);
  return segment(0xe1, [...ascii('Exif\0\0'), ...ascii(little ? 'II' : 'MM'), ...order(u16(42)), ...order(u32(at)), ...order(u16(count)),
    ...entries.flatMap(([tag, value]) => [...order(u16(tag)), ...order(u16(type)), ...order(u32(1)), ...order(u16(value)), 0, 0]), 0, 0, 0, 0]);
}
const jpeg = (...parts: number[][]) => pictureHead(Uint8Array.from([0xff, 0xd8, ...parts.flat(), ...SOS]));
const SHOWN = { type: 'image/jpeg', pixels: 60_000, isUpright: true };
const TURNED = { ...SHOWN, isUpright: false };

test('a JPEG without EXIF is upright, baseline or progressive', () => {
  for (const marker of [0xc0, 0xc1, 0xc2]) assert.deepEqual(jpeg(JFIF, sof(marker)), SHOWN);
  // Tables have markers among those of the sizes.
  assert.deepEqual(jpeg(segment(0xc4, [1, 2, 3, 4, 5, 6, 7]), segment(0xcc, [1, 2, 3, 4, 5, 6, 7]), segment(0xdb, [0]), sof()), SHOWN);
  assert.deepEqual(jpeg([0xff, 0xff], sof()), SHOWN);
  assert.equal(jpeg(sof(0xc0, 65535, 65535))?.pixels, 65535 * 65535);
});

test('the orientation in the EXIF, in both orders of bytes, wherever that is', () => {
  for (const little of [true, false]) {
    assert.deepEqual(jpeg(exif(little, [[0x0112, 1]]), sof()), SHOWN);
    assert.deepEqual(jpeg(exif(little, [[0x010f, 6]]), sof()), SHOWN);
    assert.deepEqual(jpeg(exif(little, []), sof()), SHOWN);
    for (const turn of [2, 3, 6, 8]) assert.deepEqual(jpeg(exif(little, [[0x010f, 1], [0x0112, turn]]), sof()), TURNED);
    assert.deepEqual(jpeg(JFIF, segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0<x/>')), segment(0xfe, ascii('words')), exif(little, [[0x0112, 6]]), sof()), TURNED);
    assert.deepEqual(jpeg(sof(), exif(little, [[0x0112, 6]])), TURNED);
  }
  // Browsers go by none of these, and neither may this: real files have the number in another type.
  for (const type of [1, 2, 4, 9]) assert.deepEqual(jpeg(exif(true, [[0x0112, 6]], { type }), sof()), SHOWN, String(type));
  for (const value of [0, 1, 9, 0x600]) assert.deepEqual(jpeg(exif(true, [[0x0112, value]]), sof()), SHOWN, String(value));
  // Two that do not say the same: not known.
  assert.deepEqual(jpeg(exif(true, [[0x0112, 1]]), exif(true, [[0x0112, 6]]), sof()), TURNED);
});

test('an EXIF that cannot be read is not taken for upright', () => {
  const UPRIGHT: [number, number][] = [[0x0112, 1]];
  for (const [name, part] of Object.entries({
    'more entries than there are': exif(true, UPRIGHT, { count: 500 }), 'far away': exif(true, UPRIGHT, { at: 0xffffffff }), 'at its own start': exif(true, UPRIGHT, { at: 0 }),
    'cut off': segment(0xe1, [...ascii('Exif\0\0II'), 42, 0]), empty: segment(0xe1, ascii('Exif\0\0')), 'another order': segment(0xe1, [...ascii('Exif\0\0XX'), 42, 0, 8, 0, 0, 0, 0, 0]),
  })) assert.deepEqual(jpeg(part, sof()), TURNED, name);
});

test('null for a JPEG whose head cannot be read', () => {
  for (const [name, parts] of Object.entries<number[][]>({
    'no size': [JFIF], 'no width': [sof(0xc0, 0, 200)], 'no height': [sof(0xc0, 300, 0)], 'two sizes': [sof(), sof(0xc2, 9000, 9000)], 'a length of 0': [segment(0xe0, [], 0), sof()], 'a length of 1': [segment(0xe0, [], 1), sof()],
    'a length beyond the end': [segment(0xe0, [1], 60000), sof()], 'no marker': [[0, 1, 2, 3], sof()], 'a short size': [segment(0xc0, [8, 0])], 'an end before the size': [[0xff, 0xd9], sof()],
  })) assert.equal(jpeg(...parts), null, name);
});

test('a head that is cut off anywhere is null, and ends', () => {
  const whole = Uint8Array.from([0xff, 0xd8, ...JFIF, ...exif(false, [[0x0112, 1]]), ...sof(), ...SOS]);
  const start = whole.length - SOS.length + 2;
  for (let length = 0; length < start; length++) assert.equal(pictureHead(whole.subarray(0, length)), null, String(length));
  assert.deepEqual(pictureHead(whole), SHOWN);
  // As part of a larger buffer, which Node gives for small files.
  assert.deepEqual(pictureHead(Uint8Array.from([9, 9, 9, ...whole]).subarray(3)), SHOWN);
});

test('it is gone through once, whatever is in it', () => {
  const start = performance.now();
  for (const byte of [0xff, 0xd8, 0, 0xe0]) assert.equal(pictureHead(new Uint8Array(3e7).fill(byte).fill(0xff, 0, 1).fill(0xd8, 1, 2).fill(0xff, 2, 3)), null);
  const small = new Uint8Array(3e7);
  small.set([0xff, 0xd8]);
  for (let at = 2; at + 4 <= small.length; at += 4) small.set([0xff, 0xe0, 0, 2], at);
  assert.equal(pictureHead(small), null);
  assert.ok(performance.now() - start < 5000, `${performance.now() - start} ms`);
});

const png = (width: number, height: number, type = 'IHDR', length = 13): number[] => [0x89, ...ascii('PNG\r\n\x1a\n'), ...u32(length), ...ascii(type), ...u32(width), ...u32(height), 8, 2, 0, 0, 0, 1, 2, 3, 4];

test('a PNG: its size', () => {
  assert.deepEqual(pictureHead(Uint8Array.from(png(5000, 4000))), { type: 'image/png', pixels: 20_000_000, isUpright: true });
  assert.equal(pictureHead(Uint8Array.from(png(0x7fffffff, 2)))?.pixels, 0xfffffffe);
  for (const bytes of [png(0, 5), png(5, 0), png(5, 5, 'IDAT'), png(5, 5, 'IHDR', 5), png(5, 5).slice(0, 20), png(5, 5).slice(0, 8)]) assert.equal(pictureHead(Uint8Array.from(bytes)), null);
});

test('null for anything else', () => {
  for (const text of ['', 'MZ', 'GIF89a', '<svg/>', 'not a picture']) assert.equal(pictureHead(Uint8Array.from(ascii(text))), null, text);
});
