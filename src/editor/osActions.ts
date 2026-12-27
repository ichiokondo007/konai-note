// What can be done with an entry outside the app: the one rule for the menu of the list and for the right side.
import type { Key } from '../core/i18n.ts';
import { openKind } from '../core/openKind.ts';
import { basename } from '../core/paths.ts';
import type { MessageLine } from './messageLine.ts';

/** Does it, and tells the person a failure. */
export interface OsRequests {
  openWithOs(path: string): void;
  revealInFolder(path: string): void;
}

export function createOsRequests(message: MessageLine): OsRequests {
  const api = window.konaiNote;
  return {
    openWithOs: (path) => { api.openWithOs(path).catch((cause: unknown) => message.tell('openWithOsFailed', cause)); },
    revealInFolder: (path) => { api.revealInFolder(path).catch((cause: unknown) => message.tell('revealFailed', cause)); },
  };
}

export interface OsAction { label: string; run(): void }

/**
 * The first one is what to offer where there is room for one. Showing it in its folder is always there: it is the
 * way on when no app opens it. The main process decides for itself what is opened; this is what the buttons say.
 */
export function osActions(entry: { path: string; dir: boolean }, say: (key: Key) => string, on: OsRequests): [OsAction, ...OsAction[]] {
  const { path, dir } = entry;
  const reveal = { label: say('revealInFolder'), run: () => on.revealInFolder(path) };
  if (dir || openKind(basename(path)) !== 'open') return [reveal];
  return [{ label: say('openWithOs'), run: () => on.openWithOs(path) }, reveal];
}
