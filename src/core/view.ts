// Which view a note is shown in. The preview of a large note is slow (docs/large-files.md has the measurements).
import type { View } from './api.ts';

const MB = 1024 * 1024;
/** A note larger than this opens in the source view. */
export const SOURCE_ABOVE_BYTES = 0.3 * MB;
/** A note larger than this has the source view only. */
export const PREVIEW_UP_TO_BYTES = 1 * MB;

/** The view a note opens in, when the person had `wanted` last. bytes is the size of the file. */
export function viewFor(bytes: number, wanted: View): View {
  return bytes > SOURCE_ABOVE_BYTES ? 'source' : wanted;
}

/** Whether the views with a preview (also side by side) can be had. */
export function canPreview(bytes: number): boolean {
  return bytes <= PREVIEW_UP_TO_BYTES;
}

const NEXT: Record<View, View> = { preview: 'source', source: 'split', split: 'preview' };
export function nextView(view: View): View {
  return NEXT[view];
}

/** From the last change on the left to the new preview on the right (ms), when making the last one took lastMs. */
export function followWait(lastMs: number): number {
  return lastMs > 300 ? 1000 : 200;
}
