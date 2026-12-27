// Puts a picture of the opened folder into the clipboard: for other apps as a PNG, and for this one as HTML that says
// where it is from (core/copiedPicture.ts).
import { clipboard, ClipboardItem, nativeImage } from 'electron';
import { imageType } from '../core/outsideImage.ts';
import { copyOf } from './copiedPicture.ts';

/** One at a time: a large one takes a moment, and what was copied last is to be there in the end. */
let last: Promise<unknown> = Promise.resolve();

/** See KonaiNoteApi. */
export function copyPicture(root: string, rel: string): Promise<'copied' | 'noteOnly'> {
  const done = last.then(() => copy(root, rel));
  last = done.catch(() => undefined);
  return done;
}

async function copy(root: string, rel: string): Promise<'copied' | 'noteOnly'> {
  const { bytes, html } = await copyOf(root, rel);
  const image = nativeImage.createFromBuffer(bytes);
  // It reads PNG and JPEG only, and nothing of what is broken.
  const isReadable = !image.isEmpty();
  // A PNG goes in as it is: making another one of 20 MB would hold this process up for two seconds.
  const png = () => new Blob([new Uint8Array(imageType(bytes, 'image/png') === 'image/png' ? bytes : image.toPNG())], { type: 'image/png' });
  await clipboard.write([new ClipboardItem({ 'text/html': html, ...(isReadable && { 'image/png': png() }) })]);
  return isReadable ? 'copied' : 'noteOnly';
}
