// One open note: the file's text, its saving, and what happens when the file is changed outside. The decisions are in
// core/saving.ts; the panes the text is edited in are in views.ts.
import type { FileContent, View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { CrepeLabels } from '../core/labels.ts';
import { outsideChange, saveStep, saveWait, writeStep, type Bar, type Question, type SaveState } from '../core/saving.ts';
import { rewrap, unwrap } from '../core/text.ts';
import { canShow, viewFor } from '../core/view.ts';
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
  /** Saves what is not saved yet. Rejects when that cannot be done: it failed, or a bar is not answered yet. */
  flush(): Promise<void>;
  /** The file, or a folder it is in, may have been changed by something else. */
  follow(): Promise<void>;
  /** What the buttons of the bar do: the save of keep and save is that of Ctrl+S. */
  answer(action: BarAction): Promise<void>;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Flushes, then takes the note off the screen. Rejects only when flush does; the note then stays as it is. */
  close(): Promise<void>;
  /** Takes the note off the screen without saving. */
  discard(): Promise<void>;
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
  labels(): CrepeLabels;
  /** Called at every change of it, and once at the start. */
  onState(state: SaveState): void;
  /** The same, for the view. */
  onView(state: ViewState): void;
  /** The person wants to see the front matter. */
  onFrontMatter(): void;
  /** The file could not be read, or not shown: the note stays as it was. A failed save is in the state. */
  onOutsideFailed(cause: unknown): void;
  /** The file is to be shown as it is now, and is no text any more. */
  onUnreadable(): void;
}

const byteLength = (text: string): number => new TextEncoder().encode(text).length;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

function barView(text: string, buttons: { label: string; run(): void }[]): HTMLElement {
  const view = document.createElement('div');
  view.className = 'bar';
  view.setAttribute('role', 'alert');
  const span = document.createElement('span');
  span.textContent = text;
  view.append(span, ...buttons.map(({ label, run }) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.addEventListener('click', run);
    return button;
  }));
  return view;
}

/** fileText is the file as it is on the disk; wanted, the view when the note is not large. */
export async function openNote(host: HTMLElement, path: string, fileText: string, wanted: View, on: NoteHost): Promise<Note> {
  const api = window.konaiNote;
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
  let composing = false;
  /** What is to be done when the conversion is over. */
  let afterComposition: { save: SaveRequest | null; follow: boolean } = { save: null, follow: false };
  let timer = 0;
  let closed = false;
  let bytes = byteLength(fileText);
  const firstView = viewFor(bytes, wanted);
  let forced = firstView !== wanted;
  let making = false;
  const root = document.createElement('div');
  const images = createImages(root, path, on);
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

  const followInTurn = (): Promise<void> => enqueue(follow).catch(on.onOutsideFailed);

  /** Says whether all is saved. A note whose file is gone is not, whatever was typed. */
  function showState(): void {
    on.onState(bar?.kind !== 'missing' && !isDirty() ? 'saved' : 'unsaved');
  }

  function changed(): void {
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
    else if (step === 'write' || step === 'overwrite') await write(step === 'overwrite' ? bar!.kind : null);
    // Changed and changed back.
    else showState();
  }

  /**
   * Writes the note's text. What something else has written meanwhile is not lost: the file is read before, and a
   * change there that the person was not asked about brings the bar instead. answered is the bar they answered with
   * "mine". Rejects when it fails.
   */
  async function write(answered: Bar | null): Promise<void> {
    try {
      const content = views.content();
      const mine = textOf(content);
      const now = await readFile(mine);
      const step = writeStep(outsideChange(now, disk, mine), answered);
      if (step !== 'write') return showBar(step);
      // The person has decided. When the write fails, it is tried again as any other.
      if (answered === 'changed' && now.kind === 'text') {
        disk = now.text;
        showBar(null);
      }
      if (now.kind !== 'text' || now.text !== mine) {
        on.onState('saving');
        // Its folder may be gone as well, and writeBytes makes it.
        if (now.kind === 'missing') await api.writeBytes(path, new TextEncoder().encode(mine));
        else await api.write(path, mine);
      }
      onDisk(content, mine);
      showBar(null);
    } catch (cause) {
      on.onState('failed');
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

  function showBar(kind: Bar | null): void {
    if (kind !== (bar?.kind ?? null)) {
      bar = kind && { kind };
      putBar();
    }
    showState();
  }

  function putBar(): void {
    barElement?.remove();
    const button = (key: Key, action: BarAction) => ({ label: on.say(key), run: () => void note.answer(action) });
    barElement = bar === null ? null
      : bar.kind === 'changed' ? barView(on.say('changedOutside'), [button('reload', 'reload'), button('keepMine', 'keep')])
      : barView(on.say('missingOutside'), [button('saveAnyway', 'save')]);
    if (barElement) host.prepend(barElement);
  }

  async function follow(): Promise<void> {
    // Nor before a picture that is being saved is in it.
    await images.settled();
    // The editor must not be replaced under a conversion.
    if (composing) {
      afterComposition.follow = true;
      return;
    }
    const now = await readFile(text());
    const content = views.content();
    const mine = textOf(content);
    switch (outsideChange(now, disk, mine)) {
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
      case 'ask': return showBar('changed');
      case 'missing': return showBar('missing');
    }
  }

  /** Shows the file as it is now. What was typed goes only when the person said so (discarding). */
  async function reload(discarding: boolean): Promise<void> {
    // Read as any file that is opened: too large is too large.
    const now = await api.read(path);
    if (!discarding && (composing || isDirty())) return follow();
    if (now.kind === 'missing') return showBar('missing');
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
    if (!await views.show(view, next.content, () => discarding || !(composing || images.busy || isDirty()))) return follow();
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
      await write(null);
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
    const { save, follow: toFollow } = afterComposition;
    afterComposition = { save: null, follow: false };
    if (toFollow) void followInTurn();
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
    await views.destroy();
    images.destroy();
  }

  const note: Note = {
    path,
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
      const seen = bar;
      return inTurn(() => saveFor({ cause: 'key', seen }));
    },
    pause: () => inTurn(() => saveFor({ cause: 'pause', seen: null })),
    flush: async () => {
      await endComposition();
      await images.settled();
      await enqueue(async () => {
        if (!await saveAll()) throw new Error('the note was changed outside, and the person has not answered yet');
      });
    },
    follow: followInTurn,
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
  };
  showState();
  showView();
  return note;
}
