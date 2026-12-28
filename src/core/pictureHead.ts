// What the head of a PNG or a JPEG says of it, before anything is decoded: that costs by the pixels, not by the bytes of
// the file. No length in it is believed without looking whether the file goes on for so long.

/**
 * isUpright: it is to be shown as its pixels are. A camera held upright writes them lying on their side, and only says so
 * in the EXIF; one that cannot be read is not upright, as it is not known. pixels: width × height.
 */
export interface PictureHead { type: 'image/png' | 'image/jpeg'; pixels: number; isUpright: boolean }

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const ORIENTATION = 0x0112;
/** The type of a number of 2 bytes in the EXIF. */
const SHORT = 3;

/** null: it is neither, or its head cannot be read. */
export function pictureHead(bytes: Uint8Array): PictureHead | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (PNG_START.every((byte, i) => bytes[i] === byte)) return pngHead(view);
  return bytes[0] === 0xff && bytes[1] === 0xd8 ? jpegHead(view) : null;
}

/** IHDR is always the first part: its length, its name, the width and the height. */
function pngHead(view: DataView): PictureHead | null {
  // 33: with all of IHDR and its CRC.
  if (view.byteLength < 33 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return null;
  const pixels = view.getUint32(16) * view.getUint32(20);
  return pixels > 0 ? { type: 'image/png', pixels, isUpright: true } : null;
}

/** Goes from segment to segment, each a marker and a length, up to where the picture itself begins. */
function jpegHead(view: DataView): PictureHead | null {
  let pixels = 0;
  let isUpright = true;
  for (let at = 2; at + 2 <= view.byteLength;) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    // Any number of 0xff may stand before a marker.
    if (marker === 0xff) {
      at++;
      continue;
    }
    // The picture itself. Nothing of the EXIF comes after it.
    if (marker === 0xda) return pixels > 0 ? { type: 'image/jpeg', pixels, isUpright } : null;
    // These have no length, and none of them belongs here.
    if (marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd9) || at + 4 > view.byteLength) return null;
    const length = view.getUint16(at + 2);
    const end = at + 2 + length;
    if (length < 2 || end > view.byteLength) return null;
    const data = new DataView(view.buffer, view.byteOffset + at + 4, length - 2);
    // SOF: of each kind of JPEG another one. Three among them are tables.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (pixels > 0 || data.byteLength < 6) return null;
      pixels = data.getUint16(1) * data.getUint16(3);
      if (pixels === 0) return null;
    } else if (marker === 0xe1 && isExif(data)) isUpright &&= saysUpright(data);
    at = end;
  }
  return null;
}

const isExif = (data: DataView): boolean => data.byteLength >= 6 && data.getUint32(0) === 0x45786966 && data.getUint8(4) === 0;

/** After `Exif` and two bytes comes a TIFF: the order of its bytes, 42, and where its list is, seen from its own start. */
function saysUpright(exif: DataView): boolean {
  const tiff = new DataView(exif.buffer, exif.byteOffset + 6, exif.byteLength - 6);
  if (tiff.byteLength < 8) return false;
  const order = tiff.getUint16(0);
  const little = order === 0x4949;
  if ((!little && order !== 0x4d4d) || tiff.getUint16(2, little) !== 42) return false;
  const list = tiff.getUint32(4, little);
  if (list + 2 > tiff.byteLength) return false;
  const count = tiff.getUint16(list, little);
  // Each entry: the tag, the type, how many, the value.
  if (list + 2 + count * 12 > tiff.byteLength) return false;
  for (let at = list + 2; at < list + 2 + count * 12; at += 12) {
    if (tiff.getUint16(at, little) !== ORIENTATION || tiff.getUint16(at + 2, little) !== SHORT) continue;
    // 1 is upright. Browsers do not go by any other number, nor by one of another type: there are files with such.
    const turn = tiff.getUint16(at + 8, little);
    if (turn >= 2 && turn <= 8) return false;
  }
  return true;
}
