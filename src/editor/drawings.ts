// The drawings of the opened folder on the page: which picture is one, and having it made again. What the main process
// says of pictures that could not be made is told here, too.
import type { Drawing } from '../core/api.ts';
import type { MessageLine } from './messageLine.ts';

export interface Drawings {
  /** The drawing of this picture. It answers at once: the list is here. */
  of(picture: string): Drawing | undefined;
  /** Has its picture made again; how that went is told, unless what is on the right is another one by then. */
  redraw(drawing: Drawing): void;
  /** Something of the drawings is another. Gives what ends the calls. */
  onChange(cb: () => void): () => void;
}

/** showing gives what is on the right now: the same as long as that stays. */
export function createDrawings(message: MessageLine, showing: () => unknown): Drawings {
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
  api.onDrawFailed((why) => { message.show(why === 'none' ? 'drawNone' : 'drawFailed'); });

  // Windows finds a file by its name in other capitals, too: a link may have it so.
  const nameOf = navigator.platform.startsWith('Win') ? (path: string) => path.toLowerCase() : (path: string) => path;

  async function redraw({ drawing }: Drawing): Promise<void> {
    message.clear(['drawNone', 'drawFailed', 'imageNotDrawing']);
    const asked = showing();
    const how = await api.redraw(drawing).catch((cause: unknown) => {
      console.error(cause);
      return 'failed' as const;
    });
    // The person may be at another note, or in another folder, by now.
    if (showing() !== asked) return;
    if (how === 'none') message.show('drawNone');
    else if (how === 'failed') message.show('drawFailed');
    // Its old picture may still be there, and nothing else would say why that stays.
    else if (how === 'notDrawing') message.show('imageNotDrawing');
  }

  return {
    of: (picture) => all.find((one) => nameOf(one.picture) === nameOf(picture)),
    redraw: (drawing) => void redraw(drawing),
    onChange: (cb) => {
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
  };
}
