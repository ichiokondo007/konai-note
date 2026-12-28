// `/konai-draw`: a new drawing is put into the note, and opened. Its place in the text is held from the moment the item is
// chosen until the link is there: konai-draw may take half a minute to say what it is, and one types on meanwhile.
import { drawingName, pictureOf } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { basename, relativeLink } from '../core/paths.ts';
import { WHY } from './failedBar.ts';
import type { Drawings } from './drawings.ts';
import { openNameBox, type Answer, type NameBox } from './nameBox.ts';
import type { EditorPane } from './preview.ts';
import type { HeldPlace } from './previewFiles.ts';

export interface DrawingInsert {
  /** Puts one in where the cursor is. */
  begin(): void;
  /** The pane goes: what is not in the text yet will not be, and nothing is made for it. */
  close(): void;
  /** The pane goes, and next comes in its place, with the same text: all goes on there. */
  moveTo(next: EditorPane): void;
  /** The language is another one. */
  relabel(): void;
}

export interface DrawingInsertHost {
  readonly drawings: Drawings;
  say(key: Key, vars?: Record<string, string>): string;
  /** The preview, when it is typed in. */
  pane(): EditorPane | null;
  /** Whether a conversion of Japanese input is going on in the note. */
  composing(): boolean;
  /** The path of the note, when no change of it is on its way. */
  path(): Promise<string>;
  /** What work does is waited for, before the note is left or its pane goes. */
  whileComing<T>(work: () => Promise<T>): Promise<T>;
}

/** How often it is looked whether the keyboard is free. */
const LOOK_MS = 50;

/** The box lies over area. */
export function createDrawingInsert(area: HTMLElement, on: DrawingInsertHost): DrawingInsert {
  const { drawings, say } = on;
  /** Only the last one that was begun counts. */
  let now: { held: HeldPlace; box: NameBox | null; isMaking: boolean } | null = null;

  /** In the middle of a conversion, or of another name, what is typed next would become that of the drawing. */
  const isKeyboardTaken = (): boolean => on.composing() || document.activeElement instanceof HTMLInputElement;

  function close(): void {
    const last = now;
    now = null;
    last?.held.put([]);
    last?.box?.close();
  }

  async function begin(): Promise<void> {
    const pane = on.pane();
    // A drawing that is being made is there in a moment, and must get its link.
    if (!pane || now?.isMaking) return;
    close();
    const mine: NonNullable<typeof now> = { held: pane.hold(), box: null, isMaking: false };
    now = mine;
    const isReady = await drawings.app.ready(() => void begin());
    while (isReady && now === mine && isKeyboardTaken()) await new Promise((resolve) => { setTimeout(resolve, LOOK_MS); });
    if (now !== mine) return;
    if (!isReady) return close();

    /** Writes the link to picture, of the drawing name. Gives whether it is in the note. */
    async function link(name: string, picture: string): Promise<boolean> {
      const from = await on.path();
      if (now !== mine) return false;
      mine.held.put([{ name, link: relativeLink(from, picture) }]);
      return true;
    }

    async function make(typed: string): Promise<Answer> {
      const name = drawingName(typed)!;
      mine.isMaking = true;
      try {
        const made = await drawings.make(name);
        if (typeof made === 'string') return { failure: () => say('drawingNotMade', { why: say(WHY[made]) }) };
        const { kind, drawing } = made;
        if (kind === 'made') {
          if (await link(name, pictureOf(drawing!)!)) void drawings.app.open(drawing!);
          return 'done';
        }
        if (drawing === null) return { question: () => say('nameUsed', { name }) };
        // As the disk has it, which may be in other capitals.
        const picture = pictureOf(drawing)!;
        const its = basename(picture).replace(/\.png$/, '');
        return { question: () => say('drawingThere', { name: its }), use: () => on.whileComing(() => link(its, picture)) };
      } catch (cause) {
        console.error(cause);
        return { failure: () => say('drawingNotMade', { why: say('whyOther') }) };
      } finally {
        mine.isMaking = false;
      }
    }

    mine.box = openNameBox(area, {
      say,
      at: () => mine.held.rect(),
      problem: (typed) => (drawingName(typed) === null ? say('badName') : null),
      enter: (typed) => on.whileComing(() => make(typed)),
      closed: (hadKeyboard) => {
        if (now === mine) close();
        if (hadKeyboard) on.pane()?.focus();
      },
    });
    mine.box.follow(pane.root);
  }

  return {
    begin: () => void begin(),
    close,
    moveTo: (next) => {
      if (!now) return;
      now.held = next.hold(now.held);
      now.box?.follow(next.root);
    },
    relabel: () => now?.box?.relabel(),
  };
}
