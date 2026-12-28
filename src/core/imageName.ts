// The names of pictures that are put into a note, and the Markdown for them.
import { fileKind, validName } from './paths.ts';

/** A picture for a note: name is what it is called in the text, link the address written there. */
export interface NoteImage { name: string; link: string }

/** `image-YYYYMMDD-HHmmss`, in the person's own time. */
function timeName(now: Date): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}`;
  return `image-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

/**
 * The name to keep a pasted or dropped file under; null when it is not a picture. What cannot be in a name becomes
 * `-`, and a file with no name to use is called by the time.
 */
export function imageName(file: { name: string; type: string }, now: Date): string | null {
  if (file.name === '') return file.type.startsWith('image/') ? `${timeName(now)}.png` : null;
  if (fileKind(file.name) !== 'image') return null;
  const name = file.name.replace(/[/\\<>:"|?*\x00-\x1f]/g, '-');
  // `.png` alone would be a hidden file.
  return validName(name) && !/^\.[^.]*$/.test(name) ? name : timeName(now) + name.slice(name.lastIndexOf('.'));
}

/** link is one of relativeLink, which has no character that means something here. */
export function imageMarkdown({ name, link }: NoteImage): string {
  // An empty line would end it.
  const text = name.replace(/[\r\n]+/g, ' ').replace(/[\\[\]`<]|&(?=#?[a-z\d]+;)/gi, '\\$&');
  return `![${text}](${link})`;
}
