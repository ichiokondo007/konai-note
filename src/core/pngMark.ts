// The mark in a picture that says from which drawing it was made: a tEXt chunk with the keyword `konai-note` and the
// text `1:<hash of the drawing>`, right after IHDR. 1 is the version of the mark. A mark of another version reads as
// none, so that notes of different versions do not redraw each other's pictures.

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const KEYWORD = 'konai-note\0';
/** More than a mark takes. A longer one is not read: a huge one cannot be made into text at once. */
const LONGEST = 256;

interface Chunk { type: string; data: Uint8Array; start: number; end: number }

/** One character for each byte. */
function latin1(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes);
}

/** The chunks up to IEND; null when this is no PNG, or it is cut off. */
function chunks(png: Uint8Array): Chunk[] | null {
  if (SIGNATURE.some((byte, i) => png[i] !== byte)) return null;
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const found: Chunk[] = [];
  // A chunk: the length of its data, its type, the data, a CRC.
  for (let start = SIGNATURE.length; start + 12 <= png.length;) {
    const end = start + 12 + view.getUint32(start);
    if (end > png.length) return null;
    const type = latin1(png.subarray(start + 4, start + 8));
    if (found.length === 0 && type !== 'IHDR') return null;
    found.push({ type, data: png.subarray(start + 8, end - 4), start, end });
    if (type === 'IEND') return found;
    start = end;
  }
  return null;
}

function isMark(chunk: Chunk): boolean {
  return chunk.type === 'tEXt' && latin1(chunk.data.subarray(0, KEYWORD.length)) === KEYWORD;
}

/** The CRC of PNG (CRC-32). Bit by bit: only the few bytes of the mark go through it. */
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** The picture with this mark in place of any it had. It throws when png is not a whole PNG. */
export function withMark(png: Uint8Array, mark: string): Uint8Array {
  const found = chunks(png);
  if (found === null) throw new Error('not a PNG');
  const text = `tEXt${KEYWORD}1:${mark}`;
  const chunk = new Uint8Array(text.length + 8);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, text.length - 4);
  for (let i = 0; i < text.length; i++) chunk[4 + i] = text.charCodeAt(i);
  view.setUint32(chunk.length - 4, crc32(chunk.subarray(4, -4)));
  const [head, ...rest] = found;
  const parts = [
    png.subarray(0, head!.end),
    chunk,
    ...rest.filter((c) => !isMark(c)).map((c) => png.subarray(c.start, c.end)),
    // Whatever follows IEND is kept too.
    png.subarray(found.at(-1)!.end),
  ];
  const marked = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    marked.set(part, at);
    at += part.length;
  }
  return marked;
}

/** The hash in the mark; null when there is none, or this is not a whole PNG. */
export function markOf(png: Uint8Array): string | null {
  for (const chunk of chunks(png)?.filter(isMark) ?? []) {
    if (chunk.data.length > LONGEST) return null;
    const value = latin1(chunk.data.subarray(KEYWORD.length));
    if (value.startsWith('1:')) return value.slice(2);
  }
  return null;
}
