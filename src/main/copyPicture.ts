// Puts a picture of the opened folder into the clipboard: for other apps as a PNG, and for this one as HTML that says
// where it is from (core/copiedPicture.ts).
import { clipboard, ClipboardItem, nativeImage } from 'electron';
import { pictureHead } from '../core/pictureHead.ts';
import { copyOf } from './copiedPicture.ts';

/** One at a time: a large one takes a moment, and what was copied last is to be there in the end. */
let last: Promise<unknown> = Promise.resolve();

/** See KonaiNoteApi. */
export function copyPicture(root: string, rel: string): Promise<'copied' | 'noteOnly'> {
  const done = last.then(() => copy(root, rel));
  last = done.catch(() => undefined);
  return done;
}

/**
 * The most pixels that are decoded: a little more than the 4032 × 3024 that phones and cameras usually make. To make a PNG
 * of a JPEG of that size takes about three seconds, and this process does nothing else meanwhile.
 */
const MAX_PIXELS = 12_500_000;

async function copy(root: string, rel: string): Promise<'copied' | 'noteOnly'> {
  const { bytes, html } = await copyOf(root, rel);
  const png = pngOf(bytes);
  await clipboard.write([new ClipboardItem({ 'text/html': html, ...(png && { 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) }) })]);
  return png ? 'copied' : 'noteOnly';
}

/** The picture as a PNG, for other apps. null: it cannot be made into one, or not at once, or it is broken. */
function pngOf(bytes: Buffer): Buffer | null {
  const head = pictureHead(bytes);
  if (!head) return null;
  const isLarge = head.pixels > MAX_PIXELS;
  // As it is, and only looked at whether it is broken: to make another one takes many times as long.
  if (head.type === 'image/png') return isLarge || !nativeImage.createFromBuffer(bytes).isEmpty() ? bytes : null;
  // nativeImage does not turn it: it would lie on its side.
  if (isLarge || !head.isUpright) return null;
  const image = nativeImage.createFromBuffer(bytes);
  return image.isEmpty() ? null : image.toPNG();
}
