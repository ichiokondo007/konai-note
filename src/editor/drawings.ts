// The drawings of the opened folder on the page: which picture is one, making a new one, and having its picture made
// again. What the main process says of pictures that could not be made is told here, too.
import type { Drawing, NewDrawing } from '../core/api.ts';
import { drawingWith } from '../core/drawings.ts';
import type { WriteFailure } from '../core/saving.ts';
import { createDrawApp, type DrawApp } from './drawApp.ts';
import type { Frame } from './frame.ts';
import type { Language } from './language.ts';

export interface Drawings {
  /** As they were told last. */
  readonly all: Drawing[];
  /** The drawing of this picture. It answers at once: the list is here. */
  of(picture: string): Drawing | undefined;
  /** The konai-draw that they are drawn with. */
  readonly app: DrawApp;
  /**
   * A new, empty drawing: newDrawing of KonaiNoteApi. It is in the list here when this resolves, and so is one that was
   * there already. No failure is told.
   */
  make(name: string): Promise<NewDrawing | WriteFailure>;
  /** Has its picture made again; how that went is told, unless what is on the right is another one by then. */
  redraw(drawing: Drawing): void;
  /** Something of the drawings is another. Gives what ends the calls. */
  onChange(cb: () => void): () => void;
}

/** showing gives what is on the right now: the same as long as that stays. */
export function createDrawings({ message, waiting }: Pick<Frame, 'message' | 'waiting'>, say: Language['say'], showing: () => unknown): Drawings {
  const api = window.konaiNote;
  let all: Drawing[] = [];
  const listeners = new Set<() => void>();
  function take(next: Drawing[]): void {
    all = next;
    for (const cb of [...listeners]) cb();
  }
  let isTold = false;
  api.onDrawings((next) => {
    isTold = true;
    take(next);
  });
  // What is told is never older than this answer.
  api.drawings().then((first) => { if (!isTold) take(first); }, (cause: unknown) => console.error(cause));
  api.onDrawFailed((why) => {
    if (why === null) message.clear(['drawNone', 'drawFailed']);
    else message.show(why === 'none' ? 'drawNone' : 'drawFailed');
  });

  async function redraw({ drawing }: Drawing): Promise<void> {
    message.clear(['drawNone', 'drawFailed', 'imageNotDrawing', 'imageNotDrawn']);
    const asked = showing();
    const how = await api.redraw(drawing).catch((cause: unknown) => {
      console.error(cause);
      return 'failed' as const;
    });
    // The person may be at another note, or in another folder, by now; and the drawing may be gone.
    if (showing() !== asked || !all.some((one) => one.drawing === drawing)) return;
    if (how === 'none') message.show('drawNone');
    else if (how === 'failed') message.show('drawFailed');
    // Its old picture may still be there, and nothing else would say why that stays.
    else if (how === 'notDrawing') message.show('imageNotDrawing');
    else if (how === 'empty') message.show('imageNotDrawn');
  }

  async function make(name: string): Promise<NewDrawing | WriteFailure> {
    const made = await api.newDrawing(name);
    // What is told by onDrawings was sent before this answer, but nothing says that it comes before it.
    if (typeof made !== 'string' && !all.some(({ drawing }) => drawing === made.drawing)) take(await api.drawings());
    return made;
  }

  return {
    get all() { return all; },
    app: createDrawApp({ message, waiting, say, showing }),
    make,
    of: (picture) => drawingWith(all, picture, navigator.platform),
    redraw: (drawing) => void redraw(drawing),
    onChange: (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}
