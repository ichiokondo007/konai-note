// The window's frame: the place of the file list on the left, that of what is opened on the right with its name and the
// buttons over it, and the bar under both. What goes into the places is not known here.
import type { View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import { basename } from '../core/paths.ts';
import type { SaveState } from '../core/saving.ts';
import type { Settings } from '../core/settings.ts';
import { element } from './dom.ts';
import type { Language } from './language.ts';
import { createLastingLine } from './lastingLine.ts';
import { createMessageLine, type MessageLine } from './messageLine.ts';
import type { ViewState } from './note.ts';
import { createSettingsBar, type SettingsBar } from './settingsBar.ts';
import { createSideEdge } from './sideEdge.ts';
import { createViewButtons } from './viewButtons.ts';
import { noticeView } from './viewers.ts';
import { createWaitingLine, type WaitingLine } from './waitingLine.ts';

export interface Frame {
  /** The place on the right. */
  readonly content: HTMLElement;
  /** The button before the name, from a picture to the cards of its folder. Hidden, unless there is something to go back to. */
  readonly back: HTMLButtonElement;
  /** The place on the left: another one for each folder. */
  readonly list: HTMLElement;
  readonly message: MessageLine;
  readonly waiting: WaitingLine;
  readonly settings: SettingsBar;
  /** Says what is on the right, also in the title of the window; '': nothing. */
  showPath(path: string): void;
  /** Of the note that is open; null: none is. */
  showSaveState(state: SaveState | null): void;
  /** null: no note is open. */
  showViews(state: ViewState | null): void;
  toggleSide(): void;
  /** Shows both sides, for another folder: with an empty list. */
  showProject(name: string, root: string): void;
  /** The changes in the folder are not followed any more. */
  showWatchLost(isSo: boolean): void;
  showUnprotected(isSo: boolean): void;
  /** Shows text and the button that opens a folder, in the place of both sides. */
  showWelcome(text: string): void;
}

export interface FrameHost {
  onPickFolder(): void;
  onView(view: View): void;
  /** The language is another one, and the frame has it already. */
  onLanguage(): void;
  /** The person wants the changes in the folder followed again. */
  onWatchAgain(): void;
  /** The button in the bottom bar that the keyboard was on is gone. */
  onKeyboardFree(): void;
}

/** What the bottom bar says of a note. */
const STATE_TEXTS: Record<SaveState, Key> = { saved: 'saved', saving: 'saving', unsaved: 'unsaved', failed: 'saveFailed' };

/** Empty at first: see showProject and showWelcome. */
export function createFrame(app: HTMLElement, first: Settings, language: Language, on: FrameHost): Frame {
  const { say, label } = language;
  const project = element('button', 'project');
  const pick = element('button', '');
  label(() => { pick.textContent = say('openFolderMenu'); });
  // A popover closes by itself on Esc and on a press outside.
  const menu = element('div', 'menu', pick);
  menu.popover = 'auto';
  // Not a click handler: the press would close the menu and the click open it again.
  project.popoverTargetElement = menu;
  pick.addEventListener('click', () => {
    menu.hidePopover();
    on.onPickFolder();
  });

  let list = element('div', 'tree');
  const side = element('nav', 'side', element('div', 'side-top', project, menu), list);
  const fileName = element('span', 'file-name');
  const toggle = element('button', 'toggle-side');
  label(() => {
    toggle.title = say('toggleSide');
    toggle.setAttribute('aria-label', say('toggleSide'));
  });
  toggle.addEventListener('click', toggleSide);
  const back = element('button', 'back');
  back.hidden = true;
  label(() => { back.textContent = say('backToPictures'); });
  const views = createViewButtons(language, on.onView);
  const content = element('div', 'content');
  const main = element('main', 'main', element('div', 'main-top', back, fileName, views.notice, views.element, toggle), content);
  let saveState: SaveState | null = null;
  const stateText = element('span', 'save-state');
  label(() => {
    putSaveState();
    // The width it always has: see style.css.
    stateText.dataset.texts = Object.values(STATE_TEXTS).map((key) => say(key)).join('\n');
  });
  const pathText = element('span', 'path');
  const message = createMessageLine(language, on.onKeyboardFree);
  const waiting = createWaitingLine(language, on.onKeyboardFree);
  const watchLine = createLastingLine(language, 'watch-lost', 'watchLost', { key: 'watchAgain', run: on.onWatchAgain });
  const unprotectedLine = createLastingLine(language, 'unprotected', 'unprotected');
  const settings = createSettingsBar(first, language, {
    onLanguage: on.onLanguage,
    onFailed: (cause) => message.tell('settingsFailed', cause),
    onSaved: () => message.clear(['settingsFailed']),
  });
  const status = element('footer', 'status', stateText, pathText, message.element, waiting.element, unprotectedLine.element, watchLine.element, settings.element);
  const edge = createSideEdge(side, language, { wanted: () => settings.now.sideWidth, onChosen: (width) => settings.change({ sideWidth: width }) });
  const panes = element('div', 'panes', side, edge, main);
  const frame = element('div', 'frame', status);
  app.replaceChildren(frame);

  function toggleSide(): void {
    // The welcome has no list.
    if (!panes.isConnected) return;
    settings.change({ sidebar: !settings.now.sidebar });
    showSide();
  }
  function showSide(): void {
    side.classList.toggle('closed', !settings.now.sidebar);
    edge.hidden = !settings.now.sidebar;
    toggle.setAttribute('aria-expanded', String(settings.now.sidebar));
  }
  showSide();

  function putSaveState(): void {
    stateText.textContent = saveState ? say(STATE_TEXTS[saveState]) : '';
    stateText.classList.toggle('failed', saveState === 'failed');
  }

  function showPath(path: string): void {
    fileName.textContent = basename(path);
    pathText.textContent = path;
    // The first thing in the bar to be cut.
    pathText.title = path;
    window.konaiNote.showing(path || null).catch((cause: unknown) => console.error(cause));
  }

  return {
    content,
    back,
    get list() { return list; },
    message,
    waiting,
    settings,
    showPath,
    showSaveState: (state) => {
      saveState = state;
      putSaveState();
    },
    showViews: views.show,
    toggleSide,
    showProject: (name, root) => {
      project.textContent = name;
      project.title = root;
      // A new element: the old list may still be waiting for a folder it was reading.
      const old = list;
      list = element('div', 'tree');
      old.replaceWith(list);
      frame.replaceChildren(panes, status);
    },
    showWatchLost: watchLine.show,
    showUnprotected: unprotectedLine.show,
    showWelcome: (text) => frame.replaceChildren(noticeView(text, { label: say('openFolder'), run: on.onPickFolder }), status),
  };
}
