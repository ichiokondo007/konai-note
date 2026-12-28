// `/konai-draw`: a new drawing is put into the note, and opened. Its place in the text is held from the moment the item is
// chosen until the link is there: konai-draw may take half a minute to say what it is, and one types on meanwhile.
import { drawingName, pictureOf, whyNotDrawing } from '../core/drawings.ts';
import type { Key } from '../core/i18n.ts';
import { basename, relativeLink } from '../core/paths.ts';
import { WHY } from '../core/saving.ts';
import type { Drawings } from './drawings.ts';
import { openNameBox, type Answer, type NameBox } from './nameBox.ts';
import { isAssetFile } from './pictureLinks.ts';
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
/** One who types on has come to a pause when nothing has come for so long. */
const PAUSE_MS = 1000;
/** What tells that something is typed. */
const TYPED = ['keydown', 'paste', 'compositionstart', 'compositionupdate', 'compositionend'];
/** What is open in the note and closed by Esc: the menus of Crepe for `/` and `[^`, and the find bar. */
const CLOSED_BY_ESC = '.milkdown-slash-menu[data-show="true"], .milkdown-footnote-menu[data-show="true"], .find-bar';

/** The box lies over area. */
export function createDrawingInsert(area: HTMLElement, on: DrawingInsertHost): DrawingInsert {
  const { drawings, say } = on;
  /** Only the last one that was begun counts. */
  let now: { held: HeldPlace; box: NameBox | null; isMaking: boolean } | null = null;

  /** When something was typed last: a time stamp of the page, as of its events. */
  let typedAt = 0;
  for (const type of TYPED) area.addEventListener(type, (e) => { typedAt = e.timeStamp; }, { capture: true });
  /**
   * What is typed next would become the name of the drawing: in a conversion, in another input, or in the text, for one who
   * has typed on since then. The key that has chosen the item is older than that.
   */
  const isKeyboardTaken = (since: number): boolean => on.composing() || document.activeElement instanceof HTMLInputElement
    || (typedAt > since && performance.now() - typedAt < PAUSE_MS);

  function drop(): void {
    const last = now;
    now = null;
    last?.held.put([]);
    last?.box?.close();
  }
  function close(): void {
    // What they were told before stays: it goes on when they have helped konai-draw, in the pane that is there by then.
    drawings.app.stopChecking();
    drop();
  }

  /**
   * An Esc in the text that is for nothing else. To be asked before the menus hear of it: one that is closed does not tell
   * that it was open.
   */
  const isPlainEsc = (e: KeyboardEvent): boolean => e.key === 'Escape' && !e.isComposing && e.keyCode !== 229 && !on.composing()
    && e.target instanceof HTMLElement && e.target.isContentEditable && area.contains(e.target) && !area.querySelector(CLOSED_BY_ESC);

  async function begin(): Promise<void> {
    const pane = on.pane();
    // A drawing that is being made is there in a moment, and must get its link.
    if (!pane || now?.isMaking) return;
    close();
    const since = performance.now();
    const mine: NonNullable<typeof now> = { held: pane.hold(), box: null, isMaking: false };
    now = mine;
    // Nothing tells that the box is about to come: with Esc they do not want it any more.
    let isComing = false;
    const keys = new AbortController();
    window.addEventListener('keydown', (e) => {
      if (!isComing || now !== mine || !isPlainEsc(e)) return;
      e.preventDefault();
      e.stopPropagation();
      drop();
    }, { capture: true, signal: keys.signal });
    isComing = await drawings.app.ready(() => void begin(), () => on.pane() !== null);
    while (isComing && now === mine && isKeyboardTaken(since)) await new Promise((resolve) => { setTimeout(resolve, LOOK_MS); });
    keys.abort();
    if (now !== mine) return;
    if (!isComing) return drop();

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
        if (await isAssetFile()) return { failure: () => say('assetIsFile') };
        console.error(cause);
        return { failure: () => say('drawingNotMade', { why: say('whyOther') }) };
      } finally {
        mine.isMaking = false;
      }
    }

    mine.box = openNameBox(area, {
      say,
      at: () => mine.held.rect(),
      problem: (typed) => {
        const why = whyNotDrawing(typed);
        return why && say(why);
      },
      enter: (typed) => on.whileComing(() => make(typed)),
      closed: (hadKeyboard) => {
        if (now === mine) drop();
        if (hadKeyboard) on.pane()?.focus();
      },
    });
    // Another one than at the start, when the language was changed meanwhile.
    mine.box.follow(on.pane()!.root);
  }

  return {
    begin: () => void begin(),
    close,
    moveTo: (next) => {
      if (!now) return;
      now.held = next.takeOver(now.held);
      now.box?.follow(next.root);
    },
    relabel: () => now?.box?.relabel(),
  };
}
