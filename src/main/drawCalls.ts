// What the page asks about konai-draw itself and has done with a drawing: which konai-draw there is, another one, a new
// drawing, and opening one. All that waits for konai-draw can be stopped. calls.ts has checked the types of what comes.
// Node only (no electron), so that the tests run it as it is.
import type { KonaiNoteApi, Opening } from '../core/api.ts';
import { drawingFile, makeDrawing } from './drawingFiles.ts';
import type { DrawingPictures } from './drawingPictures.ts';
import { orAborted, type KonaiDraw } from './konaiDraw.ts';
import { orWhyNot } from './writeFailure.ts';

/** See KonaiNoteApi. */
export interface DrawCalls extends Pick<KonaiNoteApi<never>, 'konaiDraw' | 'newDrawing' | 'openDrawing' | 'chooseKonaiDraw'> {
  stopWaiting(): void;
}

export interface DrawCallsHost {
  draw: Pick<KonaiDraw, 'find' | 'look' | 'open'>;
  /** The opened folder; fails when none is open. */
  root(): string;
  /** Those of the opened folder; null when none is open. */
  pictures(): Pick<DrawingPictures, 'all' | 'lookAtAll' | 'lookSoon'> | null;
  /** The file that the person chooses; null when they cancel. */
  chooseFile(): Promise<string | null>;
  /** Puts the chosen konai-draw into the settings: it holds at once. Rejects when it could not be written; it holds even so. */
  keep(file: string): Promise<void>;
  onLooking(): void;
}

export function createDrawCalls({ draw, root, pictures, chooseFile, keep, onLooking }: DrawCallsHost): DrawCalls {
  /** Aborted by stopWaiting. Each call takes the one that is there when it begins. */
  let waiting = new AbortController();
  /** For the file that was chosen last: aborted when there is another one. */
  let looking = new AbortController();
  /** What openDrawing has not answered yet, by the file. */
  const opening = new Map<string, Promise<Opening>>();

  return {
    konaiDraw: async (again) => {
      const { signal } = waiting;
      return (await orAborted(draw.find({ again, signal }), signal))?.kind ?? 'stopped';
    },
    newDrawing: async (name) => {
      const mine = pictures();
      const made = await orWhyNot(makeDrawing(root(), name));
      // Else its link would say for a moment that there is no such picture. The watcher tells it later.
      if (typeof made !== 'string' && made.drawing !== null && !mine?.all.some(({ drawing }) => drawing === made.drawing)) await mine?.lookSoon();
      return made;
    },
    openDrawing: async (drawing) => {
      const { signal } = waiting;
      const file = await drawingFile(root(), drawing);
      if (signal.aborted) return 'stopped';
      const before = opening.get(file);
      if (before) return before;
      const answer = draw.open(file, signal).finally(() => { if (opening.get(file) === answer) opening.delete(file); });
      opening.set(file, answer);
      return answer;
    },
    chooseKonaiDraw: async () => {
      const stop = waiting.signal;
      const file = await chooseFile();
      if (file === null || stop.aborted) return null;
      // Not before: who cancels the dialog keeps what they have chosen before.
      looking.abort();
      looking = new AbortController();
      const signal = AbortSignal.any([stop, looking.signal]);
      onLooking();
      const found = await draw.look(file, signal);
      if (found.kind === 'stopped' || signal.aborted) return null;
      const { kind } = found;
      const slow = 'slow' in found && found.slow;
      if (kind !== 'ready' && kind !== 'old') return { kind, slow, isKept: false };
      // The file as it was chosen, not where a link leads: another version may take its place. It holds from here on.
      const kept = keep(file).then(() => true, (cause: unknown) => {
        console.error(cause);
        return false;
      });
      void pictures()?.lookAtAll();
      return { kind, slow, isKept: await kept };
    },
    stopWaiting: () => {
      waiting.abort();
      waiting = new AbortController();
      // What comes after this asks anew.
      opening.clear();
    },
  };
}
