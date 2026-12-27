// Changes of what is in the opened folder: something new, another name, or into the trash. What is open there is saved
// before, and goes along.
import type { Key } from '../core/i18n.ts';
import { dirname, isWithin } from '../core/paths.ts';
import type { Frame } from './frame.ts';
import type { GoOn } from './goOn.ts';
import type { ProjectFolder } from './projectFolder.ts';
import type { RightSide } from './rightSide.ts';
import type { TreeRequests } from './tree.ts';
import type { Turns } from './turns.ts';

export interface EntryChanges extends Pick<TreeRequests, 'create' | 'rename' | 'trash'> {
  /** Asks for its name in the list: beside the open note, or in the project's folder. */
  newNote(): Promise<void>;
}

export function createEntryChanges(
  frame: Frame, { turns, goOn, right, folder }: { turns: Turns; goOn: GoOn; right: RightSide; folder: ProjectFolder },
): EntryChanges {
  const { content, message, settings } = frame;

  /** Does work in its turn. Gives why it was not done (`failure` when it rejects), or null. */
  function change<T>(failure: Key, work: () => Promise<Key | null | T>): Promise<Key | null | T> {
    const from = folder.tree;
    return turns.enqueue(async () => {
      // The paths are of the folder that was open when it was asked for.
      if (folder.tree !== from) throw new Error('another folder was opened meanwhile');
      message.clear();
      return work();
    }).catch((cause: unknown) => {
      console.error(cause);
      return failure;
    });
  }

  /**
   * Moves or deletes path; false when work is (the person was asked, and said no). What is open there is saved before,
   * and nothing can be typed in it until that is over: it stays as it is when nothing was done, and else is closed, with
   * nothing left to write to the old place, and opened where it is now (movedTo; null: nowhere).
   */
  async function changeEntry(path: string, work: () => Promise<boolean>, movedTo: string | null): Promise<Key | null | false> {
    const file = right.file !== null && isWithin(right.file, path) ? right.file : null;
    const wereCards = right.pictures !== null;
    if (file !== null) {
      const failure = await right.flush();
      if (failure) return failure;
      content.inert = true;
    }
    try {
      if (!await work()) return false;
      if (file !== null) await right.drop();
    } finally {
      content.inert = false;
    }
    // It is not there any more.
    const isGone = (other: string): boolean => isWithin(other, path);
    goOn.forget(isGone);
    right.dropWaiting(isGone);
    if (file === null || movedTo === null) return null;
    const to = movedTo + file.slice(path.length);
    await (wereCards ? right.showPictures(to) : right.show(to));
    return null;
  }

  async function newNote(): Promise<void> {
    const { tree } = folder;
    if (!tree) return folder.pick();
    // The input is in the list.
    if (!settings.now.sidebar) frame.toggleSide();
    await tree.newNote(right.note ? dirname(right.note.path) : '');
  }

  function create(path: string, dir: boolean): Promise<Key | null> {
    return change('createFailed', async () => {
      await window.konaiNote.create(path, dir);
      return null;
    });
  }

  function rename(from: string, to: string): Promise<Key | null | false> {
    return change('renameFailed', () => changeEntry(from, () => window.konaiNote.rename(from, to), to));
  }

  async function trash(path: string): Promise<Key | null> {
    const failure = await change('trashFailed', () => changeEntry(path, () => window.konaiNote.trash(path), null));
    if (!failure) return null;
    // There is no input to say it under.
    message.show(failure);
    return failure;
  }

  return { newNote, create, rename, trash };
}
