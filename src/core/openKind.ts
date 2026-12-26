// Which files may be opened with the OS's default app. A press on a button must never start a program: what is not
// known to be harmless is only shown in its folder (.html, .svg and .xml too: their default app is mostly a browser,
// and it runs the scripts in them). The main process decides with this, on the file itself (after
// symlinks); the page uses it only to say the right thing on its buttons.
import { fileKind } from './paths.ts';

const OPENED = new Set([
  'pdf',
  // Pictures that are not shown here (fileKind knows the others).
  'ico', 'tif', 'tiff', 'heic',
  'mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'mov', 'webm', 'mkv', 'avi',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp',
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'toml', 'log',
  'zip', 'konai',
]);

/** Whether the default app may open it, by the extension (in any case): 'open', or 'reveal' for in its folder only. */
export function openKind(name: string): 'open' | 'reveal' {
  // Nothing after the last dot (`a.txt.`), or a space there, is no extension of the list.
  const extension = /\.([^.]*)$/.exec(name)?.[1].toLowerCase();
  // A picture to fileKind, but see above.
  if (extension === undefined || extension === 'svg') return 'reveal';
  return OPENED.has(extension) || fileKind(name) === 'image' ? 'open' : 'reveal';
}
