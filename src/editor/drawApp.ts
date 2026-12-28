// konai-draw as the page has to do with it: makes sure that it is there, has it open a drawing, and has the person choose
// another one. What does not work is told in the bottom bar, with what can be done about it. It may take half a minute until
// konai-draw has said what it is: one types on meanwhile, and can stop the wait.
import type { ChosenKind, DrawKind, Opening } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { MessageLine } from './messageLine.ts';
import type { WaitingLine } from './waitingLine.ts';

export interface DrawApp {
  /**
   * Whether konai-draw is there and opens drawings. When it is not, the person is told, and false: nothing is to be made or
   * written then. false as well, and nothing is told, when they have stopped the wait or left what is on the right.
   * goOn: they were told, and have then made it ready with the button that was there (another try, another konai-draw);
   * they are still where they were. What they wanted is to begin anew.
   */
  ready(goOn?: () => void): Promise<boolean>;
  /**
   * Opens a drawing (its path, as in Drawing) in konai-draw. Gives whether that was started; else as ready, and goes on
   * by itself when the person has helped it. While it is waited for, the same drawing is not opened twice.
   */
  open(drawing: string): Promise<boolean>;
  /** Asks the person where konai-draw is. goOn: as in ready. */
  choose(goOn?: () => void): Promise<void>;
  /** What was on the right goes: what is waited for there is not wanted any more. */
  left(): void;
}

export interface DrawAppHost {
  message: MessageLine;
  waiting: WaitingLine;
  /** What is on the right now: the same as long as that stays. */
  showing(): unknown;
}

/** All that is told here: only one of them holds at a time. */
const MESSAGES: Key[] = [
  'drawNotFound', 'drawOld', 'drawNoAnswer', 'drawNotStarted', 'drawNotOpened', 'drawInstaller', 'notKonaiDraw', 'drawInFolder', 'drawSlow',
];

/** What is said of a file that was chosen and cannot be taken. */
const NOT_TAKEN: Record<Exclude<ChosenKind, 'ready' | 'old'>, Key> = {
  // It begins with the right name, but does not say that it is konai-draw.
  none: 'notKonaiDraw', otherApp: 'notKonaiDraw', installer: 'drawInstaller', inFolder: 'drawInFolder', noAnswer: 'drawNoAnswer',
};

export function createDrawApp({ message, waiting, showing }: DrawAppHost): DrawApp {
  const api = window.konaiNote;
  /** The one thing that is waited for; null: nothing is. isOfNote: it is over when what is on the right goes. */
  let now: { what: 'checkingDraw' | 'openingDraw'; isOfNote: boolean } | null = null;
  /** What open is waiting for. */
  let opening: { drawing: string; over: Promise<boolean> } | null = null;

  api.onNotOpened(() => message.show('drawNotOpened'));
  api.onLooking(() => { if (now?.what === 'checkingDraw' && !now.isOfNote) sayWaiting(); });

  function sayWaiting(): void {
    if (now) waiting.show(now.what, stop);
  }

  function stop(): void {
    if (!now) return;
    now = null;
    opening = null;
    waiting.hide();
    api.stopWaiting().catch((cause: unknown) => console.error(cause));
  }

  /**
   * Gives what work gives; null when that is not wanted any more: the person has stopped it, gone on, or wanted something
   * else of konai-draw since. Then nothing is told of it.
   */
  async function wait<T>(what: 'checkingDraw' | 'openingDraw', isOfNote: boolean, work: () => Promise<T>): Promise<T | null> {
    stop();
    message.clear(MESSAGES);
    const mine = { what, isOfNote };
    now = mine;
    // The rest is waited for from when the person has chosen: see onLooking.
    if (isOfNote) sayWaiting();
    try {
      const got = await work();
      return now === mine ? got : null;
    } catch (cause) {
      if (now === mine) throw cause;
      console.error(cause);
      return null;
    } finally {
      if (now === mine) {
        now = null;
        waiting.hide();
      }
    }
  }

  /** goOn, unless the person has gone on to something else by then. */
  function whileHere(goOn?: () => void): () => void {
    const here = showing();
    return () => { if (showing() === here) goOn?.(); };
  }

  /** What konai-draw is, or that it could not be started, with what can be done about it. */
  function tell(how: Exclude<DrawKind, 'ready'> | 'failed', goOn: () => void): void {
    if (how === 'none') message.show('drawNotFound', undefined, { key: 'chooseDraw', run: () => void choose(goOn) });
    else if (how === 'old') message.show('drawOld');
    // That it gave no answer is remembered: it has to be asked anew.
    else if (how === 'noAnswer') message.show('drawNoAnswer', undefined, { key: 'drawAgain', run: () => void check(goOn, true).then((isReady) => { if (isReady) goOn(); }) });
    else message.show('drawNotStarted', undefined, { key: 'drawAgain', run: goOn });
  }

  async function check(goOn: () => void, isAnew: boolean): Promise<boolean> {
    const kind = await wait('checkingDraw', true, () => api.konaiDraw(isAnew)).catch((cause: unknown) => {
      console.error(cause);
      return 'noAnswer' as const;
    });
    if (kind === null || kind === 'stopped') return false;
    if (kind !== 'ready') tell(kind, goOn);
    return kind === 'ready';
  }

  async function openOnce(drawing: string): Promise<boolean> {
    const goOn = whileHere(() => void open(drawing));
    const how = await wait('openingDraw', true, () => api.openDrawing(drawing)).catch((cause: unknown): Opening => {
      console.error(cause);
      return 'failed';
    });
    if (how === null || how === 'stopped') return false;
    // ready is no answer to this.
    if (how !== 'opened' && how !== 'ready') tell(how, goOn);
    return how === 'opened';
  }

  function open(drawing: string): Promise<boolean> {
    if (opening?.drawing === drawing) return opening.over;
    const over = openOnce(drawing);
    const mine = { drawing, over };
    opening = mine;
    void over.finally(() => { if (opening === mine) opening = null; });
    return over;
  }

  async function choose(goOn: () => void = () => {}): Promise<void> {
    // Its dialog is open, or it is looked at.
    if (now?.what === 'checkingDraw' && !now.isOfNote) return;
    // It is of the whole app: who goes on to another note meanwhile has chosen it even so.
    const chosen = await wait('checkingDraw', false, () => api.chooseKonaiDraw()).catch((cause: unknown) => {
      message.tell('settingsFailed', cause);
      return null;
    });
    if (chosen === null) return;
    const { kind, slow } = chosen;
    if (kind === 'old') message.show('drawOld');
    else if (kind !== 'ready') message.show(NOT_TAKEN[kind], undefined, { key: 'chooseDraw', run: () => void choose(goOn) });
    else {
      goOn();
      // After it, as that takes away what was said.
      if (slow) message.show('drawSlow');
    }
  }

  return {
    ready: (goOn) => check(whileHere(goOn), false),
    open,
    choose: (goOn) => choose(whileHere(goOn)),
    left: () => {
      if (now?.isOfNote) stop();
      // Their buttons go on with what was wanted there.
      message.clear(['drawNoAnswer', 'drawNotStarted']);
    },
  };
}
