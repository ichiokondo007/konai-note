// One open note: the file's text, the pane it is edited in, its saving, and what happens when the file is changed
// outside. The decisions are in core/saving.ts.
import type { FileContent } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import { crepeLabelsJa } from '../core/labels.ts';
import { outsideChange, saveStep, type Bar, type SaveState } from '../core/saving.ts';
import { unwrap, wrap } from '../core/text.ts';
import { createPane, type EditorPane } from './preview.ts';

/** From the last change to the save. */
const PAUSE_MS = 800;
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
  /** The one on the screen now. For the smoke test, which types in it. */
  readonly pane: EditorPane;
  /** The text as it would be written to the file: as long as nothing is edited, the file's own, to the byte. */
  text(): string;
  /** Saves now, as the person asked (Ctrl+S); under a bar, over what is on the disk. A failure is in the state. */
  save(): Promise<void>;
  /** Saves what is not saved yet. Rejects when that cannot be done: it failed, or a bar is not answered yet. */
  flush(): Promise<void>;
  /** The file, or a folder it is in, may have been changed by something else. */
  follow(): Promise<void>;
  /** What the buttons of the bar do. */
  answer(action: BarAction): Promise<void>;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Flushes, then takes the note off the screen. Rejects only when flush does; the note then stays as it is. */
  close(): Promise<void>;
  /** Takes the note off the screen without saving. */
  discard(): Promise<void>;
}

export interface NoteHost {
  say(key: Key): string;
  /** Called at every change of it, and once at the start. */
  onState(state: SaveState): void;
  /** The file is to be shown as it is now, and is no text any more. */
  onUnreadable(): void;
}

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

/** fileText is the file as it is on the disk. */
export async function openNote(host: HTMLElement, path: string, fileText: string, on: NoteHost): Promise<Note> {
  const api = window.konaiNote;
  const scroller = document.createElement('div');
  scroller.className = 'note-scroll';
  host.classList.add('note');
  host.append(scroller);

  /** The text last read from the file or written to it. */
  let disk = fileText;
  /** What stands round the body in the file. */
  let wrapped = unwrap(fileText);
  /** A body, and the text of the whole file for it: wrap would make its mixed line endings the same. */
  let known = { body: wrapped.body, text: fileText };
  let bar: Bar | null = null;
  let barElement: HTMLElement | null = null;
  let composing = false;
  /** What is to be done when the conversion is over. */
  let afterComposition: { save: 'pause' | 'key' | null; follow: boolean } = { save: null, follow: false };
  let timer = 0;
  let closed = false;
  let pane = await makePane(scroller, wrapped.body);

  async function makePane(into: HTMLElement, body: string): Promise<EditorPane> {
    const made = await createPane(into, body, { labels: crepeLabelsJa });
    made.onChange(() => { if (made === pane) changed(); });
    return made;
  }

  function textOf(body: string): string {
    return body === known.body ? known.text : wrap(wrapped, body);
  }
  const text = (): string => textOf(pane.getMarkdown());
  const isDirty = (): boolean => text() !== disk;
  const saving = () => ({ dirty: isDirty(), composing, bar });

  // The file is read and written by one thing at a time: a change is never compared with a save half done.
  let queue: Promise<void> = Promise.resolve();
  function enqueue(work: () => Promise<void>): Promise<void> {
    const done = queue.then(() => (closed ? undefined : work()));
    queue = done.catch(() => undefined);
    return done;
  }
  /** For what no one waits for: a failed save has been said in the state by then. */
  const inTurn = (work: () => Promise<void>): Promise<void> => enqueue(work).catch((cause: unknown) => console.error(cause));

  /** Says whether all is saved. A note whose file is gone is not, whatever was typed. */
  function showState(): void {
    on.onState(bar !== 'missing' && !isDirty() ? 'saved' : 'unsaved');
  }

  function changed(): void {
    // Not compared with the disk here: that makes the Markdown of the whole note, at every key.
    on.onState('unsaved');
    schedule();
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => void inTurn(() => saveFor('pause')), PAUSE_MS);
  }

  async function saveFor(cause: 'pause' | 'key'): Promise<void> {
    const step = saveStep(cause, saving());
    if (step === 'wait') afterComposition.save = afterComposition.save === 'key' ? 'key' : cause;
    else if (step === 'write' || step === 'overwrite') await write(step === 'overwrite');
    // Changed and changed back.
    else showState();
  }

  /**
   * Writes the note's text. What something else has written meanwhile is not lost: the file is read before, and
   * unless it is to be overwritten, a change there brings the bar instead. Rejects when it fails.
   */
  async function write(overwrite: boolean): Promise<void> {
    try {
      const body = pane.getMarkdown();
      const mine = textOf(body);
      const now = await api.read(path);
      const change = outsideChange(now, disk, mine);
      if (!overwrite && (change === 'ask' || change === 'missing')) return showBar(change === 'ask' ? 'changed' : 'missing');
      // The person has decided. When the write fails, it is tried again as any other.
      if (bar === 'changed' && now.kind === 'text') {
        disk = now.text;
        showBar(null);
      }
      if (now.kind !== 'text' || now.text !== mine) {
        on.onState('saving');
        // Its folder may be gone as well, and writeBytes makes it.
        if (now.kind === 'missing') await api.writeBytes(path, new TextEncoder().encode(mine));
        else await api.write(path, mine);
      }
      disk = mine;
      known = { body, text: mine };
      showBar(null);
    } catch (cause) {
      on.onState('failed');
      throw cause;
    }
  }

  function showBar(kind: Bar | null): void {
    if (kind !== bar) {
      bar = kind;
      barElement?.remove();
      const button = (key: Key, action: BarAction) => ({ label: on.say(key), run: () => void note.answer(action) });
      barElement = kind === null ? null
        : kind === 'changed' ? barView(on.say('changedOutside'), [button('reload', 'reload'), button('keepMine', 'keep')])
        : barView(on.say('missingOutside'), [button('saveAnyway', 'save')]);
      if (barElement) host.prepend(barElement);
    }
    showState();
  }

  async function follow(): Promise<void> {
    // The editor must not be replaced under a conversion.
    if (composing) {
      afterComposition.follow = true;
      return;
    }
    const now = await api.read(path);
    const body = pane.getMarkdown();
    const mine = textOf(body);
    switch (outsideChange(now, disk, mine)) {
      case 'same':
        disk = mine;
        known = { body, text: mine };
        return showBar(null);
      case 'nothing':
        // Our own save, or the other one has taken its change back.
        if (bar) {
          showBar(null);
          if (isDirty()) schedule();
        }
        return;
      case 'reload': return reload(now, false);
      case 'ask': return showBar('changed');
      case 'missing': return showBar('missing');
    }
  }

  /** Shows the file as it is now. What was typed goes only when the person said so (discarding). */
  async function reload(now: FileContent, discarding: boolean): Promise<void> {
    if (now.kind === 'missing') return showBar('missing');
    if (now.kind !== 'text') {
      // Nothing more can be typed that would go with it.
      pane.setReadonly(true);
      return on.onUnreadable();
    }
    const next = unwrap(now.text);
    // Made out of sight: until it is there, the old one is on the screen and takes what is typed.
    const loading = document.createElement('div');
    loading.className = 'loading';
    scroller.append(loading);
    let made: EditorPane;
    try {
      made = await makePane(loading, next.body);
    } catch (cause) {
      loading.remove();
      throw cause;
    }
    if (!discarding && (composing || isDirty())) {
      await made.destroy();
      loading.remove();
      return follow();
    }
    const old = pane;
    const { scrollTop } = scroller;
    const hadFocus = old.root.contains(document.activeElement);
    made.setCursor(old.cursor());
    pane = made;
    wrapped = next;
    disk = now.text;
    known = { body: next.body, text: now.text };
    clearTimeout(timer);
    loading.className = '';
    old.root.style.display = 'none';
    if (hadFocus) made.focus();
    scroller.scrollTop = scrollTop;
    showBar(null);
    await takeDown(old);
  }

  /** An editor that cannot be taken down must not keep what comes next from being shown. */
  async function takeDown(old: EditorPane): Promise<void> {
    await old.destroy().catch((cause: unknown) => console.error(cause));
    old.root.remove();
  }

  // --- Conversion of Japanese input ---
  let settling = 0;
  scroller.addEventListener('compositionstart', () => {
    clearTimeout(settling);
    composing = true;
  });
  function compositionEnds(): void {
    clearTimeout(settling);
    settling = window.setTimeout(() => {
      composing = false;
      const { save, follow: toFollow } = afterComposition;
      afterComposition = { save: null, follow: false };
      if (toFollow) void inTurn(follow);
      if (save) void inTurn(() => saveFor(save));
    }, SETTLE_MS);
  }
  scroller.addEventListener('compositionend', compositionEnds);
  // An input that is taken away in a conversion never tells its end; the next ordinary key does.
  scroller.addEventListener('keydown', (e) => { if (composing && !e.isComposing && e.keyCode !== 229) compositionEnds(); }, { capture: true });

  async function endComposition(): Promise<void> {
    if (!composing) return;
    // The browser ends the conversion with what is there.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    for (let waited = 0; composing && waited < COMPOSITION_LIMIT_MS; waited += SETTLE_MS) await sleep(SETTLE_MS);
  }

  async function takeAway(): Promise<void> {
    closed = true;
    clearTimeout(timer);
    await takeDown(pane);
  }

  const note: Note = {
    path,
    get dirty() { return isDirty(); },
    get bar() { return bar; },
    get pane() { return pane; },
    text,
    save: () => inTurn(() => saveFor('key')),
    flush: async () => {
      await endComposition();
      await enqueue(async () => {
        // Again for what was typed while it was being written.
        for (;;) {
          const step = saveStep('leave', saving());
          if (step === 'nothing') return;
          if (step === 'refuse') throw new Error('the note was changed outside, and the person has not answered yet');
          await write(false);
        }
      });
    },
    follow: () => inTurn(follow),
    answer: (action) => inTurn(async () => (action === 'reload' ? reload(await api.read(path), true) : write(true))),
    undo: () => pane.undo(),
    redo: () => pane.redo(),
    focus: () => pane.focus(),
    close: async () => {
      await note.flush();
      await takeAway();
    },
    discard: takeAway,
  };
  showState();
  return note;
}
