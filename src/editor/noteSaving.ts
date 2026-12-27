// The saving of a note: when it is written, what its state is, and the turns in which its file is read and written.
// What a step means is decided in core/saving.ts.
import {
  outsideChange, saveStep, saveWait, standing, writeStep,
  type FailureReason, type Outside, type Question, type SaveState, type WriteFailure,
} from '../core/saving.ts';
import type { Composition } from './composition.ts';
import type { Images } from './images.ts';
import type { NoteBar } from './noteBar.ts';
import type { NoteFile } from './noteFile.ts';
import { createQueue } from './queue.ts';
import type { Views } from './views.ts';

export interface NoteSaving {
  /** The note is off the screen, or on its way off. */
  readonly closed: boolean;
  /** Whether there is something that is not on the disk. */
  readonly dirty: boolean;
  /** The text as it would be written to the file. */
  text(): string;
  /** The file is read and written by one thing at a time: a change is never compared with a save half done. */
  enqueue(work: () => Promise<void>): Promise<void>;
  /** Puts it on the bar (null: takes the bar away), and says the state. */
  tell(question: Question | null): void;
  /** Says whether all is saved. A note whose file is gone is not, whatever was typed. */
  tellState(): void;
  /** Something was typed. */
  changed(): void;
  /** Saves after the pause, counted from now. */
  soon(): void;
  /** Not after the pause that has begun: there is nothing to save any more. */
  notSoon(): void;
  /** Does the save that a conversion held up. */
  compositionOver(): void;
  /** See Note. */
  save(): Promise<void>;
  pause(): Promise<void>;
  flush(): Promise<void>;
  /**
   * In its turn: saves until nothing is left that was typed meanwhile. false when that cannot be done before a bar is
   * answered; rejects when a save fails.
   */
  saveAll(): Promise<boolean>;
  /**
   * Makes a new file of the text, and is the note of that one from now on: the old file is not touched any more. Gives
   * why that was not done, or null.
   */
  saveAs(to: string): Promise<'taken' | FailureReason | null>;
  /** Nothing that has not begun is done any more. */
  close(): void;
}

export interface NoteSavingHost {
  /** Called at every change of it, and once at the start. */
  onState(state: SaveState): void;
  /** The note was saved under another name, and is that file from now on. Comes before the state of it. */
  onMoved(path: string): void;
}

export interface NoteParts { file: NoteFile; views: Views; images: Images; composition: Composition; bar: NoteBar }

/** seen: the bar on the screen when it was asked for. */
interface SaveRequest { cause: 'pause' | 'key'; seen: Question | null }

/** The main process has said why. */
class NotWritten extends Error {
  readonly why: WriteFailure;
  constructor(why: WriteFailure) {
    super(`not written: ${why}`);
    this.why = why;
  }
}

export function createNoteSaving({ file, views, images, composition, bar }: NoteParts, on: NoteSavingHost): NoteSaving {
  /** Goes up with everything that is typed. */
  let edits = 0;
  /** What is to be done when the conversion is over. */
  let waiting: SaveRequest | null = null;
  let timer = 0;
  let closed = false;

  const text = (): string => file.textOf(views.content());
  const isDirty = (): boolean => text() !== file.disk;
  const state = (seen: Question | null) => ({ dirty: isDirty(), composing: composition.isOn, bar: bar.now, seen });

  const queue = createQueue();
  const enqueue = (work: () => Promise<void>): Promise<void> => queue(() => (closed ? undefined : work()));
  /** For what no one waits for: a failed save has been said in the state by then. */
  const inTurn = (work: () => Promise<void>): Promise<void> => enqueue(work).catch((cause: unknown) => console.error(cause));

  function tellState(): void {
    // The bar at the bottom may be that of another note by now.
    if (closed) return;
    if (bar.now?.kind === 'failed') on.onState('failed');
    else on.onState(bar.now?.kind !== 'missing' && !isDirty() ? 'saved' : 'unsaved');
  }

  function tell(question: Question | null): void {
    bar.put(question);
    tellState();
  }

  function soon(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => void pause(), saveWait(views.cost));
  }

  const pause = (): Promise<void> => inTurn(() => saveFor({ cause: 'pause', seen: null }));

  async function saveFor(request: SaveRequest): Promise<void> {
    const step = saveStep(request.cause, state(request.seen));
    if (step === 'wait') {
      // What the person asked for counts more than a pause.
      if (request.cause === 'key' || !waiting) waiting = request;
    }
    else if (step === 'overwrite') await write(bar.now!.kind as Outside);
    else if (step === 'write') {
      const before = bar.now;
      try {
        await write(standing(bar.now));
      } catch (cause) {
        if (request.cause === 'key') bar.failedAgain(before);
        throw cause;
      }
    }
    // Changed and changed back.
    else if (bar.now?.kind === 'failed') tell(null);
    else tellState();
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
      const mine = file.textOf(content);
      const now = await file.read(mine);
      const step = writeStep(outsideChange(now, file.disk, mine), answered);
      if (step !== 'write') return tell({ kind: step });
      gone = now.kind === 'missing';
      // The person has decided. When the write fails, it is tried again as any other.
      if (answered === 'changed' && now.kind === 'text') {
        file.found(now.text);
        tell(null);
      }
      if (now.kind !== 'text' || now.text !== mine) {
        if (!closed) on.onState('saving');
        const failure = await file.write(mine, gone);
        if (failure) throw new NotWritten(failure);
      }
      file.holds(content, mine);
      tell(null);
    } catch (cause) {
      tell({ kind: 'failed', why: cause instanceof NotWritten ? cause.why : 'other', gone });
      throw cause;
    }
  }

  async function saveAll(): Promise<boolean> {
    for (;;) {
      const step = saveStep('leave', state(null));
      if (step === 'nothing') return true;
      if (step === 'refuse') return false;
      await write(standing(bar.now));
    }
  }

  return {
    get closed() { return closed; },
    get dirty() { return isDirty(); },
    text,
    enqueue,
    tell,
    tellState,
    changed: () => {
      edits++;
      // Not compared with the disk here: that makes the Markdown of the whole note, at every key.
      on.onState('unsaved');
      soon();
    },
    soon,
    notSoon: () => clearTimeout(timer),
    compositionOver: () => {
      const request = waiting;
      waiting = null;
      if (request) void inTurn(() => saveFor(request));
    },
    save: () => {
      // Not now: while a name is typed, that may be a question the person has not been asked yet.
      const { seen } = bar;
      return inTurn(() => saveFor({ cause: 'key', seen }));
    },
    pause,
    flush: async () => {
      // Again when a picture was pasted while the rest was written: nothing is to be on its way when the note goes.
      do {
        await composition.end();
        await images.settled();
        const before = edits;
        try {
          await enqueue(async () => {
            if (!await saveAll()) throw new Error('the note was changed outside, and the person has not answered yet');
          });
        } catch (cause) {
          if (edits === before && !composition.isOn) bar.focusFailed();
          throw cause;
        }
      } while (images.busy);
    },
    saveAll,
    saveAs: async (to) => {
      let failure: 'taken' | FailureReason | null = null;
      await enqueue(async () => {
        // A picture that is being saved belongs to the text.
        await images.settled();
        const content = views.content();
        const mine = file.textOf(content);
        const made = await file.makeNew(to, mine);
        if (made !== true) {
          failure = made === false ? 'taken' : made;
          return;
        }
        images.moved();
        if (!closed) on.onMoved(to);
        // What was typed meanwhile is saved there as well: its pause comes, or has come and waits for its turn.
        file.holds(content, mine);
        tell(null);
      });
      return failure;
    },
    close: () => {
      closed = true;
      clearTimeout(timer);
    },
  };
}
