// The files in what is pasted or dropped.
import { copiedIn, type CopiedPicture } from './copiedPicture.ts';

/** What can become a picture of a note. */
export type Pasted = File | CopiedPicture;

/** Whether this is dragged from a preview: a picture there comes with a file of it, too, but is not meant as one. */
export function isFromPreview(data: DataTransfer): boolean {
  return data.getData('text/html').includes('data-pm-slice');
}

/**
 * What was pasted to become pictures: one that was copied in this app, or files. None when what was copied is a text of
 * which the program gives a picture as well (a table of a spreadsheet: it has both a formatted and a plain text).
 */
export function pastedIn(data: DataTransfer | null): Pasted[] {
  if (!data) return [];
  // It may be many MB, and is asked for once.
  const html = data.getData('text/html');
  // Before the files: the browser makes one of the picture that was copied, too.
  const copied = copiedIn(html);
  if (copied) return [copied];
  return html && data.getData('text/plain') ? [] : [...data.files];
}
