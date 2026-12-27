// One open note: the file's text, its saving, and what happens when the file is changed outside. The decisions are in
// core/saving.ts; the panes the text is edited in are in views.ts.
import type { FileContent, View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { CrepeLabels } from '../core/labels.ts';
import {
  outsideChange, sameBar, saveStep, saveWait, standing, staysFailed, writeStep,
  type Bar, type FailureReason, type Outside, type Question, type SaveState, type WriteFailure,
} from '../core/saving.ts';
import { rewrap, unwrap } from '../core/text.ts';
import { canShow, viewFor } from '../core/view.ts';
import { barView } from './barView.ts';
import { createFailedBar, type FailedBar } from './failedBar.ts';
import { createImages, type ImagesHost } from './images.ts';
import type { EditorPane } from './preview.ts';
import type { SourcePane } from './source.ts';
import { createViews } from './views.ts';

/** The editor takes the last of a conversion in a moment after its end (ProseMirror: 20 ms). */
const SETTLE_MS = 50;
/** How long leaving a note waits for a conversion to end. */
const COMPOSITION_LIMIT_MS = 500;

export type BarAction = 'reload' | 'keep' | 'save';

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

/** seen: the bar on the screen when it was asked for. */
interface SaveRequest { cause: 'pause' | 'key'; seen: Question | null }

/** onRefused of ImagesHost: a file that was to be a picture of the note. */
export interface NoteHost extends ImagesHost {
  say(key: Key, vars?: Record<string, string>): string;
  labels(): CrepeLabels;
  /** Called at every change of it, and once at the start. */
  onState(state: SaveState): void;
  /** The same, for the view. */
  onView(state: ViewState): void;
  /** The person wants to see the front matter. */
  onFrontMatter(): void;
  /** The note was saved under another name, and is that file from now on. Comes before the state of it. */
  onMoved(path: string): void;
  /** The person tries again: see save. */
  onRetry(): void;
  /** The person wants the text in the clipboard. */
  onCopy(): void;
  /** The person wants to give up what cannot be saved: see giveUp. */
  onDiscard(): void;
  /** The file could not be read, or not shown: the note stays as it was. A failed save is in the state. */
  onOutsideFailed(cause: unknown): void;
  /** The file is to be shown as it is now, and is no text any more. */
  onUnreadable(): void;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The main process has said why. */
class NotWritten extends Error {
  readonly why: WriteFailure;
  constructor(why: WriteFailure) {
    super(`not written: ${why}`);
    this.why = why;
  }
}

/** fileText is the file as it is on the disk; wanted, the view when the note is not large. */
export async function openNote(host: HTMLElement, file: string, fileText: string, wanted: View, on: NoteHost): Promise<Note> {
  const api = window.konaiNote;
  let path = file;
  /** A new file is being made for the note: a link that is written meanwhile must be right in that one. */
  let moving: Promise<unknown> | null = null;
  host.classList.add('note');

  /** The text last read from the file or written to it. */
  let disk = fileText;
  /** What the views show of a file's text, and what the rest of it is. */
  function takeApart(fileText: string) {
    const { bom, eol, frontMatter, body } = unwrap(fileText);
    return { wrapped: { bom, eol }, content: frontMatter + body };
  }
  const { content, ...opened } = takeApart(fileText);
  let { wrapped } = opened;
  /** A content, and the text of the file for it. */
  let known = { content, text: fileText };
  let bar: Question | null = null;
  let barElement: HTMLElement | null = null;
  /** The bar, when it is that of a failed save. */
  let failedBar: FailedBar | null = null;
  /** What barElement asks. */
  let asked: Question | null = null;
  /** Goes up with everything that is typed. */
  let edits = 0;
  let composing = false;
  /** What is to be done when the conversion is over. */
  let afterComposition: { save: SaveRequest | null; check: boolean } = { save: null, check: false };
  let timer = 0;
  let closed = false;
  let bytes = byteLength(fileText);
  const firstView = viewFor(bytes, wanted);
  let forced = firstView !== wanted;
  let making = false;
  const root = document.createElement('div');
  const images = createImages(root, {
    now: () => path,
    settled: async () => {
      await moving;
      return path;
    },
  }, on);
  const views = await createViews(host, root, { view: firstView, content }, images, {
    say: on.say,
    labels: on.labels,
    onChange: changed,
    composing: () => composing,
    onDropBeside: () => on.onRefused('dropOnSource'),
    onFrontMatter: on.onFrontMatter,
    onMaking: (value) => {
      making = value;
      showView();
    },
  });

  /** The last one made: the same text is asked for several times in a row. */
  let last = known;
  function textOf(content: string): string {
    if (content === known.content) return known.text;
    if (content !== last.content) last = { content, text: rewrap(wrapped, known.text, content) };
    return last.text;
  }
  const text = (): string => textOf(views.content());
  const isDirty = (): boolean => text() !== disk;
  const saving = (seen: Question | null) => ({ dirty: isDirty(), composing, bar, seen });
  /** The file as it is now, also when it has grown past what is opened: the note has no more than 3 bytes a letter. */
  const readFile = (mine: string): Promise<FileContent> => api.read(path, 3 * Math.max(disk.length, mine.length));

  // The file is read and written by one thing at a time: a change is never compared with a save half done.
  let queue: Promise<void> = Promise.resolve();
  function enqueue(work: () => Promise<void>): Promise<void> {
    const done = queue.then(() => (closed ? undefined : work()));
    queue = done.catch(() => undefined);
    return done;
  }
  /** For what no one waits for: a failed save has been said in the state by then. */
  const inTurn = (work: () => Promise<void>): Promise<void> => enqueue(work).catch((cause: unknown) => console.error(cause));

  const checkInTurn = (): Promise<void> => enqueue(checkFile).catch(on.onOutsideFailed);

  /** Says whether all is saved. A note whose file is gone is not, whatever was typed. */
  function showState(): void {
    if (bar?.kind === 'failed') on.onState('failed');
    else on.onState(bar?.kind !== 'missing' && !isDirty() ? 'saved' : 'unsaved');
  }

  function changed(): void {
    edits++;
    // Not compared with the disk here: that makes the Markdown of the whole note, at every key.
    on.onState('unsaved');
    schedule();
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => void inTurn(() => saveFor({ cause: 'pause', seen: null })), saveWait(views.cost));
  }

  async function saveFor(request: SaveRequest): Promise<void> {
    const step = saveStep(request.cause, saving(request.seen));
    if (step === 'wait') {
      // What the person asked for counts more than a pause.
      if (request.cause === 'key' || !afterComposition.save) afterComposition.save = request;
    }
    else if (step === 'overwrite') await write(bar!.kind as Outside);
    else if (step === 'write') {
      const before = bar;
      try {
        await write(standing(bar));
      } catch (cause) {
        // The same bar as before would leave the person wondering, and under the name input another one is not seen.
        if (request.cause === 'key' && bar?.kind === 'failed' && (bar === before || failedBar?.asking)) failedBar?.again(bar.why);
        throw cause;
      }
    }
    // Changed and changed back.
    else if (bar?.kind === 'failed') showBar(null);
    else showState();
  }

  /**
   * Writes the note's text. What something else has written meanwhile is not lost: the file is read before, and a
   * change there that the person was not asked about brings the bar instead. answered is the bar they answered with
   * "mine". When it fails, the bar says so, and this rejects.
   */
  async function write(answered: Outside | null): Promise<void> {
    let gone = answered === 'missing';
    try {
      const content = views.content();
      const mine = textOf(content);
      const now = await readFile(mine);
      const step = writeStep(outsideChange(now, disk, mine), answered);
      if (step !== 'write') return showBar({ kind: step });
      gone = now.kind === 'missing';
      // The person has decided. When the write fails, it is tried again as any other.
      if (answered === 'changed' && now.kind === 'text') {
        disk = now.text;
        showBar(null);
      }
      if (now.kind !== 'text' || now.text !== mine) {
        on.onState('saving');
        // Its folder may be gone as well, and writeBytes makes it.
        const failure = await (gone ? api.writeBytes(path, new TextEncoder().encode(mine)) : api.write(path, mine));
        if (failure) throw new NotWritten(failure);
      }
      onDisk(content, mine);
      showBar(null);
    } catch (cause) {
      showBar({ kind: 'failed', why: cause instanceof NotWritten ? cause.why : 'other', gone });
      throw cause;
    }
  }

  /** The file has this text now, and it is that of this content. */
  function onDisk(content: string, fileText: string): void {
    disk = fileText;
    known = last = { content, text: fileText };
    bytes = byteLength(fileText);
    showView();
  }

  function showView(): void {
    // The buttons may be those of another note by now.
    if (closed) return;
    on.onView({ view: views.view, bytes, making, forced });
  }

  function showBar(next: Question | null): void {
    if (!sameBar(bar, next)) {
      bar = next;
      putBar();
    }
    showState();
  }

  function putBar(): void {
    if (closed) return;
    // Not while a name is typed in it: this is called again after that.
    if (failedBar?.asking) return failedBar.meanwhile(bar);
    const hadFocus = barElement?.contains(document.activeElement) ?? false;
    barElement?.remove();
    asked = bar;
    failedBar = bar?.kind === 'failed' ? createFailedBar(bar.why, {
      say: on.say,
      path: () => path,
      retry: on.onRetry,
      copy: on.onCopy,
      saveAs: async (to) => {
        let failure: 'taken' | FailureReason | null = null;
        await enqueue(async () => { failure = await saveAs(to); });
        return failure;
      },
      discard: on.onDiscard,
      asked: () => { if (asked !== bar) putBar(); },
    }) : null;
    const button = (key: Key, action: BarAction) => ({ label: on.say(key), run: () => void note.answer(action) });
    barElement = bar === null ? null
      : failedBar ? failedBar.element
      : bar.kind === 'changed' ? barView(on.say('changedOutside'), [button('reload', 'reload'), button('keepMine', 'keep')])
      : barView(on.say('missingOutside'), [button('saveAnyway', 'save')]);
    if (barElement) host.prepend(barElement);
    // Where the button was that has done its work. Not onto one of another question: a key held down would answer it.
    if (hadFocus) (failedBar ?? views.pane).focus();
  }

  /**
   * Makes a new file of the text, and is the note of that one from now on: the old file is not touched any more. Gives
   * why that was not done, or null.
   */
  async function saveAs(to: string): Promise<'taken' | FailureReason | null> {
    // A picture that is being saved belongs to the text.
    await images.settled();
    const content = views.content();
    const mine = textOf(content);
    const making = api.createFile(to, new TextEncoder().encode(mine)).catch((cause: unknown) => {
      console.error(cause);
      return 'other' as const;
    }).then((made) => {
      if (made === true) path = to;
      return made;
    });
    moving = making;
    const made = await making;
    moving = null;
    if (made !== true) return made === false ? 'taken' : made;
    images.moved();
    on.onMoved(to);
    // What was typed meanwhile is saved there as well: its pause comes, or has come and waits for its turn.
    onDisk(content, mine);
    showBar(null);
    return null;
  }

  async function checkFile(): Promise<void> {
    // Nor before a picture that is being saved is in it.
    await images.settled();
    // The editor must not be replaced under a conversion.
    if (composing) {
      afterComposition.check = true;
      return;
    }
    const now = await readFile(text());
    const content = views.content();
    const mine = textOf(content);
    const change = outsideChange(now, disk, mine);
    // It is still so, and has been said.
    if (staysFailed(bar, change)) return;
    switch (change) {
      case 'same':
        onDisk(content, mine);
        return showBar(null);
      case 'nothing':
        // Our own save, or the other one has taken its change back.
        if (bar) {
          showBar(null);
          if (isDirty()) schedule();
        }
        return;
      case 'reload': return reload(false);
      case 'ask': return showBar({ kind: 'changed' });
      case 'missing': return showBar({ kind: 'missing' });
    }
  }

  /** Shows the file as it is now. What was typed goes only when the person said so (discarding). */
  async function reload(discarding: boolean): Promise<void> {
    // Read as any file that is opened: too large is too large.
    const now = await api.read(path);
    if (!discarding && (composing || isDirty())) return checkFile();
    if (now.kind === 'missing') return showBar({ kind: 'missing' });
    if (now.kind !== 'text') {
      // Nothing more can be typed that would go with it.
      views.root.inert = true;
      return on.onUnreadable();
    }
    const next = takeApart(now.text);
    // It may have become too large for the view it is in.
    const view = canShow(byteLength(now.text), views.view) ? views.view : 'source';
    const moved = view !== views.view;
    const typedIn = views.pane;
    if (!await views.show(view, next.content, () => discarding || !(composing || images.busy || isDirty()))) return checkFile();
    if (views.pane !== typedIn) conversionGone();
    forced ||= moved;
    wrapped = next.wrapped;
    clearTimeout(timer);
    onDisk(next.content, now.text);
    showBar(null);
  }

  /**
   * Saves until nothing is left that was typed meanwhile. false when that cannot be done before a bar is answered;
   * rejects when a save fails.
   */
  async function saveAll(): Promise<boolean> {
    for (;;) {
      const step = saveStep('leave', saving(null));
      if (step === 'nothing') return true;
      if (step === 'refuse') return false;
      await write(standing(bar));
    }
  }

  /** The content, when the panes can be made anew. */
  async function readyContent(): Promise<string> {
    await endComposition();
    await images.settled();
    // Making a preview may stop the page for seconds, and the window may be closed meanwhile. What cannot be saved
    // stays in the note, and that has been said.
    await saveAll().catch((cause: unknown) => console.error(cause));
    return views.content();
  }

  /** Has show make the panes anew with content. false when something was typed meanwhile: it is to be done again. */
  async function remake(content: string, show: (still: () => boolean) => Promise<boolean>): Promise<boolean> {
    const typedIn = views.pane;
    if (!await show(() => !closed && !images.busy && views.content() === content)) return false;
    if (views.pane !== typedIn) conversionGone();
    return true;
  }

  /** false when the note is too large for the view. */
  async function setView(next: View): Promise<boolean> {
    while (!closed && next !== views.view) {
      const content = await readyContent();
      // By what is typed by now, which may not be in the file.
      if (!canShow(byteLength(textOf(content)), next)) return false;
      if (await remake(content, (still) => views.show(next, content, still))) {
        forced = false;
        showView();
      }
    }
    return true;
  }

  async function relabel(): Promise<void> {
    putBar();
    images.relabel();
    for (let done = false; !closed && !done;) {
      const content = await readyContent();
      done = await remake(content, (still) => views.relabel(content, still));
    }
  }

  // --- Conversion of Japanese input ---
  let settling = 0;
  views.root.addEventListener('compositionstart', () => {
    clearTimeout(settling);
    composing = true;
  });
  function compositionOver(): void {
    clearTimeout(settling);
    composing = false;
    const { save, check: toCheck } = afterComposition;
    afterComposition = { save: null, check: false };
    if (toCheck) void checkInTurn();
    if (save) void inTurn(() => saveFor(save));
  }
  /** The pane that was typed in is gone, and a conversion in it as well; it may not have told its end. */
  function conversionGone(): void {
    if (composing) compositionOver();
  }
  function compositionEnds(): void {
    clearTimeout(settling);
    settling = window.setTimeout(compositionOver, SETTLE_MS);
  }
  views.root.addEventListener('compositionend', compositionEnds);
  // An input that is taken away in a conversion never tells its end; the next ordinary key does.
  views.root.addEventListener('keydown', (e) => { if (composing && !e.isComposing && e.keyCode !== 229) compositionEnds(); }, { capture: true });

  async function endComposition(): Promise<void> {
    if (!composing) return;
    // The browser ends the conversion with what is there.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    for (let waited = 0; composing && waited < COMPOSITION_LIMIT_MS; waited += SETTLE_MS) await sleep(SETTLE_MS);
  }

  async function takeAway(): Promise<void> {
    closed = true;
    clearTimeout(timer);
    failedBar?.close();
    await views.destroy();
    images.destroy();
  }

  const note: Note = {
    get path() { return path; },
    get dirty() { return isDirty(); },
    get bar() { return bar?.kind ?? null; },
    get pane() { return views.pane; },
    get view() { return views.view; },
    setView: async (view) => {
      let shown = true;
      await enqueue(async () => { shown = await setView(view); });
      return shown;
    },
    relabel: () => enqueue(relabel),
    find: views.find,
    text,
    save: () => {
      // Not bar: while a name is typed, that may be a question the person has not been asked yet.
      const seen = asked;
      return inTurn(() => saveFor({ cause: 'key', seen }));
    },
    pause: () => inTurn(() => saveFor({ cause: 'pause', seen: null })),
    flush: async () => {
      await endComposition();
      await images.settled();
      const before = edits;
      try {
        await enqueue(async () => {
          if (!await saveAll()) throw new Error('the note was changed outside, and the person has not answered yet');
        });
      } catch (cause) {
        if (edits === before && !composing) failedBar?.focus();
        throw cause;
      }
    },
    checkFile: checkInTurn,
    answer: async (action) => {
      if (action !== 'reload') return note.save();
      const seen = bar;
      // Not when the question has gone meanwhile: what was typed is no longer to be thrown away.
      await enqueue(async () => { if (seen && bar === seen) await reload(true); }).catch(on.onOutsideFailed);
    },
    undo: () => views.pane.undo(),
    redo: () => views.pane.redo(),
    focus: () => views.pane.focus(),
    close: async () => {
      await note.flush();
      await takeAway();
    },
    discard: takeAway,
    giveUp: async (ask) => {
      let given = false;
      await enqueue(async () => {
        // It may have been saved by now.
        if (bar?.kind !== 'failed' || !await ask(bar.gone)) return;
        given = true;
        await takeAway();
      });
      return given;
    },
  };
  showState();
  showView();
  return note;
}
