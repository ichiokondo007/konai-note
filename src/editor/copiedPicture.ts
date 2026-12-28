// A picture that was copied in this app, as it comes back in what is pasted.
import { MARK, markIn } from '../core/copiedPicture.ts';

/** html has the mark only, for the main process to look at. path is what that says, and not to be believed. */
export interface CopiedPicture { html: string; path: string; type: string; base64: string }

/**
 * What html has, when that is one picture with a mark and nothing else. null: it is to be pasted like anything else, so
 * that no text in it is lost. The document that is made of it shows and loads nothing, and runs no script.
 */
export function copiedIn(html: string): CopiedPicture | null {
  if (!html.includes(MARK)) return null;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const all = body.querySelectorAll('*');
  const img = all[0];
  if (all.length !== 1 || !(img instanceof HTMLImageElement) || !img.hasAttribute(MARK) || body.textContent.trim() !== '') return null;
  const src = img.getAttribute('src') ?? '';
  const [start, type] = /^data:(image\/[\w.+-]+);base64,/.exec(src.slice(0, 100)) ?? [];
  if (start === undefined || type === undefined) return null;
  for (const name of img.getAttributeNames()) if (name !== MARK) img.removeAttribute(name);
  const mark = img.outerHTML;
  return { html: mark, path: markIn(mark)?.path ?? '', type, base64: src.slice(start.length) };
}
