// The opened folder on the page: its list, going to another one, and following what is changed in it.
import type { Opened } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { Frame } from './frame.ts';
import type { GoOn } from './goOn.ts';
import { painted } from './painted.ts';
import type { RightSide } from './rightSide.ts';
import { createTree, type Tree, type TreeRequests } from './tree.ts';
import type { Turns } from './turns.ts';

export interface ProjectFolder {
  /** The list: another one for each folder; null as long as none is open. */
  readonly tree: Tree | null;
  /** Shows what the app was started with: a folder, or the welcome. */
  openFirst(): Promise<void>;
  /** Has the person choose another one. */
  pick(): Promise<void>;
  /** Follows the changes in the folder from now on. What was changed before that is looked for: no one tells of it. */
  follow(): Promise<void>;
  /** follow, when what the folder was opened with can be seen: the main process may be busy with it for a second. */
  followSoon(): Promise<void>;
  /** The language is another one. */
  relabel(): void;
}

/** requests are those of the list. */
export function createProjectFolder(
  frame: Frame, say: (key: Key, vars?: Record<string, string>) => string, { turns, goOn, right }: { turns: Turns; goOn: GoOn; right: RightSide },
  requests: Omit<TreeRequests, 'listed'>,
): ProjectFolder {
  const { message } = frame;
  const { inTurn } = turns;
  let tree: Tree | null = null;

  function pick(): Promise<void> {
    return inTurn('folderFailed', async () => {
      message.clear();
      goOn.forget();
      if (await window.konaiNote.pickFolder()) await openPicked();
    });
  }

  async function openPicked(): Promise<void> {
    // Before the main process changes folders: what is written later would go into the new one.
    if (await right.close()) {
      if (right.note?.bar === 'failed') goOn.later(null, () => inTurn('folderFailed', openPicked));
      return;
    }
    await showProject(await window.konaiNote.openPicked());
    followSoon().catch((cause: unknown) => console.error(cause));
  }

  /** What the welcome says. */
  let welcome = (): string => say('welcome');
  function showWelcome(): void {
    frame.showWelcome(welcome());
  }

  /** The right side must be empty by now. */
  async function showProject(opened: Opened): Promise<void> {
    // Files of the old folder that are still waiting are not opened.
    right.dropWaiting();
    frame.showWatchLost(false);
    frame.showUnprotected(!opened.sandboxed);
    const { fullPathNeeded, notFound } = opened;
    welcome = () => (notFound === null ? say(fullPathNeeded ? 'fullPathNeeded' : 'welcome') : say('notFound', { path: notFound }));
    if (opened.root === null) return showWelcome();
    frame.showProject(opened.rootName, opened.root);
    right.listed(true);
    tree = createTree(frame.list, say, { ...requests, listed: right.listed });
    await tree.refresh();
    if (opened.file !== null) await right.show(opened.file);
  }

  async function follow(): Promise<void> {
    const from = tree;
    const now = await window.konaiNote.follow();
    if (!from || tree !== from) return;
    frame.showWatchLost(!now);
    if (!now) return;
    void right.note?.checkFile();
    // What is in the project's folder, and in all that are open.
    void tree.refreshAround(['']);
  }

  async function followSoon(): Promise<void> {
    if (!tree) return;
    await painted();
    await follow();
  }

  return {
    get tree() { return tree; },
    openFirst: () => inTurn('folderFailed', async () => showProject(await window.konaiNote.opened())),
    pick,
    follow,
    followSoon,
    relabel: () => {
      tree?.relabel();
      if (!tree) showWelcome();
    },
  };
}
