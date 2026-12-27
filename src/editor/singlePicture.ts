// A picture that is on the right by itself: the way back from it to the cards of its folder, and following its file.
import { saidInstead } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { dirname, fileKind, isWithin } from '../core/paths.ts';
import type { Drawings } from './drawings.ts';
import type { Turns } from './turns.ts';

export interface SinglePicture {
  /** Shows the way back when path is a picture that has one; '': nothing is there. Also while it is still being loaded. */
  showBack(path: string): void;
  /** Puts the keyboard on the way back. */
  focusBack(): void;
  /** These files, or what is in these folders, may be others now: the picture is shown anew when one of them is about it. */
  changed(paths: string[]): void;
}

export interface SinglePictureHost {
  /** The picture that is there, and what of saidInstead stands in its place; null: something else is there. */
  now(): { path: string; said: Key | null } | null;
  /** In a turn: shows the one that is there anew. What is there stays until then. */
  showAnew(): Promise<void>;
  /** The person wants to go back from path. */
  onBack(path: string): void;
}

export function createSinglePicture(back: HTMLButtonElement, turns: Turns, drawings: Drawings, on: SinglePictureHost): SinglePicture {
  let backFrom: string | null = null;
  back.addEventListener('click', () => { if (backFrom !== null) on.onBack(backFrom); });
  // Held down from the press on the card, it would lead back at once; Space when it is let go, unless that is prevented here.
  back.addEventListener('keydown', (e) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); });

  /** It is to be shown anew, and that waits for its turn. */
  let isWaiting = false;
  function changed(paths: string[]): void {
    const now = on.now();
    // As the cards do.
    if (isWaiting || !now || !paths.some((path) => isWithin(now.path.toLowerCase(), path.toLowerCase()))) return;
    isWaiting = true;
    turns.enqueue(async () => {
      isWaiting = false;
      if (on.now()) await on.showAnew();
    }).catch((cause: unknown) => console.error(cause));
  }
  drawings.onChange(() => {
    const now = on.now();
    if (now && saidInstead(drawings.of(now.path), now.said === null) !== now.said) changed([now.path]);
  });

  return {
    showBack: (path) => {
      // The project's own folder is in no list, and has no cards.
      backFrom = fileKind(path) === 'image' && dirname(path) !== '' ? path : null;
      if (backFrom === null) back.blur();
      back.hidden = backFrom === null;
    },
    focusBack: () => back.focus(),
    changed,
  };
}
