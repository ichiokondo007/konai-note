// Which view a note is shown in. The preview of a large note is slow (docs/large-files.md has the measurements).
import type { View } from './api.ts';

const MB = 1024 * 1024;
/** A note larger than this opens in the source view, and cannot be shown side by side. */
export const SOURCE_ABOVE_BYTES = 0.3 * MB;
/** A note larger than this has the source view only. */
export const PREVIEW_UP_TO_BYTES = 1 * MB;

/** The view a note opens in, when the person had `wanted` last. bytes is the size of the file. */
export function viewFor(bytes: number, wanted: View): View {
  return bytes > SOURCE_ABOVE_BYTES ? 'source' : wanted;
}

/** Whether a note of this size can be shown in view. Side by side, the preview is made again and again. */
export function canShow(bytes: number, view: View): boolean {
  return view === 'source' || bytes <= (view === 'split' ? SOURCE_ABOVE_BYTES : PREVIEW_UP_TO_BYTES);
}

const NEXT: Record<View, View> = { preview: 'source', source: 'split', split: 'preview' };
/** The one after view, of those the note can be shown in: the source again when there is no other. */
export function nextView(view: View, bytes: number): View {
  let next = NEXT[view];
  while (!canShow(bytes, next)) next = NEXT[next];
  return next;
}

/** Whether making the preview of a text of this many letters takes so long (about 0.3 s) that it is to be said. */
export function slowPreview(letters: number): boolean {
  return letters > 20_000;
}

/** From the last change on the left to the new preview on the right (ms), when making the last one took lastMs. */
export function followWait(lastMs: number): number {
  return lastMs > 300 ? 1000 : 200;
}
