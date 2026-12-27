import { basename } from './paths.ts';
import { shownName } from './shownName.ts';

/** What the OS shows for the window: 「ノート名 - フォルダ名」. folder: its name; null when none is open. */
export function windowTitle(app: string, folder: string | null, file: string | null): string {
  if (folder === null) return app;
  // A name on the disk may have line breaks and the like in it.
  return [...(file === null ? [] : [basename(file)]), folder].map(shownName).join(' - ');
}
