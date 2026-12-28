// What the page asks about konai-draw itself and has done with a drawing: which konai-draw there is, another one, a new
// drawing, and opening one. All that waits for konai-draw can be stopped. calls.ts has checked the types of what comes.
// Node only (no electron), so that the tests run it as it is.
import type { KonaiNoteApi } from '../core/api.ts';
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
  /** Puts the chosen konai-draw into the settings: it holds at once. Rejects when it could not be written. */
  keep(file: string): Promise<void>;
  onLooking(): void;
}

export function createDrawCalls({ draw, root, pictures, chooseFile, keep, onLooking }: DrawCallsHost): DrawCalls {
  /** Aborted by stopWaiting. Each call takes the one that is there when it begins. */
  let waiting = new AbortController();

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
      return signal.aborted ? 'stopped' : draw.open(file, signal);
    },
    chooseKonaiDraw: async () => {
      const { signal } = waiting;
      const file = await chooseFile();
      if (file === null || signal.aborted) return null;
      onLooking();
      const found = await draw.look(file, signal);
      if (found.kind === 'stopped' || signal.aborted) return null;
      const { kind } = found;
      if (kind === 'ready' || kind === 'old') {
        // The file as it was chosen, not where a link leads: another version may take its place.
        const kept = keep(file);
        void pictures()?.lookAtAll();
        await kept;
      }
      return { kind, slow: 'slow' in found && found.slow };
    },
    stopWaiting: () => {
      waiting.abort();
      waiting = new AbortController();
    },
  };
}
