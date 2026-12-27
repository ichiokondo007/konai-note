// One open note: the file's text, its saving, and what happens when the file is changed outside. The decisions are in
// core/saving.ts; the panes the text is edited in are in views.ts.
import type { View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { CrepeLabels } from '../core/labels.ts';
import { outsideChange, staysFailed, type Bar } from '../core/saving.ts';
import { canShow, viewFor } from '../core/view.ts';
import { createComposition } from './composition.ts';
import { createImages, type ImagesHost } from './images.ts';
import { createNoteBar, type BarAction, type NoteBarHost } from './noteBar.ts';
import { byteLength, createNoteFile, splitFile } from './noteFile.ts';
import { createNoteSaving, type NoteSavingHost } from './noteSaving.ts';
import type { EditorPane } from './preview.ts';
import type { SourcePane } from './source.ts';
import { createViews } from './views.ts';

export interface Note {
  /** Another one after a save under another name. */
  readonly path: string;
  /** Whether there is something not saved yet. */
  readonly dirty: boolean;
  readonly bar: Bar | null;
  /** The one that is typed in now. For the smoke test. */
  readonly pane: EditorPane | SourcePane;
  readonly view: View;
  /** Shows the note in another view, and saves it before. false when the note is too large for that view. */
  setView(view: View): Promise<boolean>;
  /** The language is another one: puts it on what is there. What was typed stays, saved or not. */
  relabel(): Promise<void>;
  /** Opens the search. */
  find(): void;
  /** The text as it would be written to the file: as long as nothing is edited, the file's own, to the byte. */
  text(): string;
  /** Saves now, as the person asked (Ctrl+S); under a bar, over what is on the disk. A failure is in the state. */
  save(): Promise<void>;
  /** The person has turned to another window: saves without waiting for the pause, but asks and answers nothing. */
  pause(): Promise<void>;
  /**
   * Saves what is not saved yet. Rejects when that cannot be done: it failed (the keyboard is on the bar that says so
   * then, unless the person types on), or a bar is not answered yet.
   */
  flush(): Promise<void>;
  /** The file, or a folder it is in, may have been changed by something else. */
  checkFile(): Promise<void>;
  /** What the buttons of the bar do: the save of keep and save is that of Ctrl+S. */
  answer(action: BarAction): Promise<void>;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Flushes, then takes the note off the screen. Rejects only when flush does; the note then stays as it is. */
  close(): Promise<void>;
  /** Takes the note off the screen without saving. */
  discard(): Promise<void>;
  /**
   * discard for a note that cannot be saved, when ask says so; nothing is written while it is asked. gone: there is no
   * file. Gives whether it was done.
   */
  giveUp(ask: (gone: boolean) => Promise<boolean>): Promise<boolean>;
}

/** What the buttons for the views show. */
export interface ViewState {
  view: View;
  /** The size of the file: some views are only for smaller ones. */
  bytes: number;
  /** The preview for the view that was asked for is being made, and that takes long. */
  making: boolean;
  /** It is in the source view because it is large, not because the person wanted that. */
  forced: boolean;
}

/** onRefused of ImagesHost: a file that was to be a picture of the note. */
export interface NoteHost extends ImagesHost, NoteSavingHost, Pick<NoteBarHost, 'say' | 'onRetry' | 'onCopy' | 'onDiscard'> {
  say: NoteBarHost['say'];
  labels(): CrepeLabels;
  /** Called at every change of it, and once at the start. */
  onView(state: ViewState): void;
  /** The person wants to see the front matter. */
  onFrontMatter(): void;
  /** The file could not be read, or not shown: the note stays as it was. A failed save is in the state. */
  onOutsideFailed(cause: unknown): void;
  /** The file is to be shown as it is now, and is no text any more. */
  onUnreadable(): void;
}

/** fileText is the file as it is on the disk; wanted, the view when the note is not large. */
export async function openNote(host: HTMLElement, path: string, fileText: string, wanted: View, on: NoteHost): Promise<Note> {
  host.classList.add('note');

  const first = splitFile(fileText);
  const file = createNoteFile(path, first, showView);
  const firstView = viewFor(file.bytes, wanted);
  let forced = firstView !== wanted;
  let making = false;
  const root = document.createElement('div');
  const images = createImages(root, file, on);
  const composition = createComposition(root, compositionOver);
  const views = await createViews(host, root, { view: firstView, content: first.content }, images, {
    say: on.say,
    labels: on.labels,
    onChange: () => saving.changed(),
    composing: () => composition.isOn,
    onDropBeside: () => on.onRefused('dropOnSource'),
    onFrontMatter: on.onFrontMatter,
    onMaking: (value) => {
      making = value;
      showView();
    },
  });

  const bar = createNoteBar(host, {
    say: on.say, onRetry: on.onRetry, onCopy: on.onCopy, onDiscard: on.onDiscard,
    path: file.now,
    answer: (action) => void note.answer(action),
    saveAs: (to) => saving.saveAs(to),
    focusNote: () => views.pane.focus(),
  });

  const saving = createNoteSaving({ file, views, images, composition, bar }, on);
  /** To be looked at when the conversion is over. */
  let checkAfter = false;

  function showView(): void {
    // The buttons may be those of another note by now.
    if (saving.closed) return;
    on.onView({ view: views.view, bytes: file.bytes, making, forced });
  }

  const checkInTurn = (): Promise<void> => saving.enqueue(checkFile).catch(on.onOutsideFailed);

  async function checkFile(): Promise<void> {
    // Nor before a picture that is being saved is in it.
    await images.settled();
    // The editor must not be replaced under a conversion.
    if (composition.isOn) {
      checkAfter = true;
      return;
    }
    const now = await file.read(saving.text());
    const content = views.content();
    const mine = file.textOf(content);
    const change = outsideChange(now, file.disk, mine);
    // It is still so, and has been said.
    if (staysFailed(bar.now, change)) return;
    switch (change) {
      case 'same':
        file.holds(content, mine);
        return saving.tell(null);
      case 'nothing':
        // Our own save, or the other one has taken its change back.
        if (bar.now) {
          saving.tell(null);
          if (saving.dirty) saving.soon();
        }
        return;
      case 'reload': return reload(false);
      case 'ask': return saving.tell({ kind: 'changed' });
      case 'missing': return saving.tell({ kind: 'missing' });
    }
  }

  /** Shows the file as it is now. What was typed goes only when the person said so (discarding). */
  async function reload(discarding: boolean): Promise<void> {
    const now = await file.readAnew();
    if (!discarding && (composition.isOn || saving.dirty)) return checkFile();
    if (now.kind === 'missing') return saving.tell({ kind: 'missing' });
    if (now.kind !== 'text') {
      // Nothing more can be typed that would go with it.
      views.root.inert = true;
      return on.onUnreadable();
    }
    const next = splitFile(now.text);
    // It may have become too large for the view it is in.
    const view = canShow(byteLength(now.text), views.view) ? views.view : 'source';
    const moved = view !== views.view;
    const typedIn = views.pane;
    if (!await views.show(view, next.content, () => discarding || !(composition.isOn || images.busy || saving.dirty))) return checkFile();
    if (views.pane !== typedIn) composition.paneGone();
    forced ||= moved;
    saving.notSoon();
    file.shows(next);
    saving.tell(null);
  }

  /** The content, when the panes can be made anew. */
  async function readyContent(): Promise<string> {
    await composition.end();
    await images.settled();
    // Making a preview may stop the page for seconds, and the window may be closed meanwhile. What cannot be saved
    // stays in the note, and that has been said.
    await saving.saveAll().catch((cause: unknown) => console.error(cause));
    return views.content();
  }

  /** Has show make the panes anew with content. false when something was typed meanwhile: it is to be done again. */
  async function remake(content: string, show: (still: () => boolean) => Promise<boolean>): Promise<boolean> {
    const typedIn = views.pane;
    if (!await show(() => !saving.closed && !images.busy && views.content() === content)) return false;
    if (views.pane !== typedIn) composition.paneGone();
    return true;
  }

  /** false when the note is too large for the view. */
  async function setView(next: View): Promise<boolean> {
    while (!saving.closed && next !== views.view) {
      const content = await readyContent();
      // By what is typed by now, which may not be in the file.
      if (!canShow(byteLength(file.textOf(content)), next)) return false;
      if (await remake(content, (still) => views.show(next, content, still))) {
        forced = false;
        showView();
      }
    }
    return true;
  }

  async function relabel(): Promise<void> {
    bar.relabel();
    images.relabel();
    for (let done = false; !saving.closed && !done;) {
      const content = await readyContent();
      done = await remake(content, (still) => views.relabel(content, still));
    }
  }

  function compositionOver(): void {
    const toCheck = checkAfter;
    checkAfter = false;
    if (toCheck) void checkInTurn();
    saving.compositionOver();
  }

  async function destroy(): Promise<void> {
    saving.close();
    bar.close();
    await views.destroy();
    images.destroy();
  }

  const note: Note = {
    get path() { return file.now(); },
    get dirty() { return saving.dirty; },
    get bar() { return bar.now?.kind ?? null; },
    get pane() { return views.pane; },
    get view() { return views.view; },
    setView: async (view) => {
      let shown = true;
      await saving.enqueue(async () => { shown = await setView(view); });
      return shown;
    },
    relabel: () => saving.enqueue(relabel),
    find: views.find,
    text: saving.text,
    save: saving.save,
    pause: saving.pause,
    flush: saving.flush,
    checkFile: checkInTurn,
    answer: async (action) => {
      if (action !== 'reload') return note.save();
      const asked = bar.now;
      // Not when the question has gone meanwhile: what was typed is no longer to be thrown away.
      await saving.enqueue(async () => { if (asked && bar.now === asked) await reload(true); }).catch(on.onOutsideFailed);
    },
    undo: () => views.pane.undo(),
    redo: () => views.pane.redo(),
    focus: () => views.pane.focus(),
    close: async () => {
      await note.flush();
      await destroy();
    },
    discard: destroy,
    giveUp: async (ask) => {
      let given = false;
      await saving.enqueue(async () => {
        // It may have been saved by now.
        if (bar.now?.kind !== 'failed' || !await ask(bar.now.gone)) return;
        given = true;
        await destroy();
      });
      return given;
    },
  };
  saving.tellState();
  showView();
  return note;
}
