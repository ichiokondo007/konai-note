// konai-draw as the page has to do with it: makes sure that it is there, has it open a drawing, and has the person choose
// another one. What does not work is told in the bottom bar, with what can be done about it. It may take half a minute until
// konai-draw has said what it is: one types on meanwhile, and can stop the wait.
import type { ChosenKind, DrawKind, Opening } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { Language } from './language.ts';
import type { MessageLine } from './messageLine.ts';
import type { WaitingLine } from './waitingLine.ts';

export interface DrawApp {
  /**
   * Whether konai-draw is there and opens drawings. When it is not, the person is told, and false: nothing is to be made or
   * written then. false as well, and nothing is told, when they have stopped the wait, left what is on the right, or wanted
   * something else of konai-draw since. While they choose a konai-draw, it is waited for which one that will be.
   * goOn: they were told, and have then made it ready (another try, another konai-draw, by the button that was there or by
   * the menu); they are still where they were. What they wanted is to begin anew.
   * canGoOn: whether that would do anything now. Another try is not offered while it would not.
   */
  ready(goOn?: () => void, canGoOn?: () => boolean): Promise<boolean>;
  /** Ends the wait of ready, without a word. What was told before stays, and so does what goes on after it. */
  stopChecking(): void;
  /**
   * Opens a drawing (its path, as in Drawing) in konai-draw. Gives whether that was started; else as ready, and goes on
   * by itself when the person has helped it. While it is waited for, the same drawing is not opened twice.
   */
  open(drawing: string): Promise<boolean>;
  /**
   * Asks the person where konai-draw is. goOn: as in ready; not called when something else is waiting for konai-draw by
   * then, which goes on instead. Without it, what goes on is what they are told of now, if anything. While a file is looked
   * at they may choose another one, which then counts.
   */
  choose(goOn?: () => void): Promise<void>;
  /** What was on the right goes: what is waited for there is not wanted any more. A choice is of the whole app, and stays. */
  left(): void;
}

export interface DrawAppHost {
  message: MessageLine;
  waiting: WaitingLine;
  say: Language['say'];
  /** What is on the right now: the same as long as that stays. */
  showing(): unknown;
}

/** All that is told here: only one of them holds at a time. */
const MESSAGES: Key[] = [
  'drawNotFound', 'drawOld', 'drawNoAnswer', 'drawNotStarted', 'drawNotOpened', 'drawInstaller', 'notKonaiDraw', 'drawInFolder',
  'drawNotExecutable', 'drawNotChosen', 'drawSlow', 'drawBoth',
];

/** What is said of a file that was chosen and cannot be taken. */
const NOT_TAKEN: Record<Exclude<ChosenKind, 'ready' | 'old'>, Key> = {
  // It begins with the right name, but does not say that it is konai-draw.
  none: 'notKonaiDraw', otherApp: 'notKonaiDraw', installer: 'drawInstaller', inFolder: 'drawInFolder', noAnswer: 'drawNoAnswer',
  notExecutable: 'drawNotExecutable',
};

/** What is wanted of konai-draw on the right side. */
interface Wish {
  what: 'checkingDraw' | 'openingDraw';
  /** The main process is at it; else it waits for the konai-draw that the person is choosing. */
  isAsking: boolean;
  /** Has it look again whether it still has to wait. */
  wake(): void;
}

/** A konai-draw that the person chooses. */
interface Choice { goOn: (() => void) | undefined }

export function createDrawApp({ message, waiting, say, showing }: DrawAppHost): DrawApp {
  const api = window.konaiNote;
  /** Only the last one counts. */
  let now: Wish | null = null;
  /** What open is waiting for. */
  let opening: { drawing: string; over: Promise<boolean> } | null = null;
  /** The person is in the dialog. */
  let choosing: Choice | null = null;
  /** The file that they chose is looked at. Both at once: they are choosing another one meanwhile. */
  let looking: Choice | null = null;
  /** Says again why the file that was chosen last was not taken: that is more use than that there is no konai-draw. */
  let refusal: ((goOn: () => void) => void) | null = null;
  /** What goes on when they help it, as long as one of MESSAGES is there. */
  let toldFor: (() => void) | undefined;
  /** What the line says. */
  let waitingFor: Wish['what'] | null = null;

  api.onNotOpened(() => message.show('drawNotOpened'));
  api.onLooking(() => {
    if (!choosing) return;
    // The first file is not looked at any more. What was to go on with it goes on with this one.
    choosing.goOn ??= looking?.goOn;
    looking = choosing;
    choosing = null;
    clear();
    sayWaiting();
  });

  function clear(): void {
    refusal = null;
    toldFor = undefined;
    message.clear(MESSAGES);
  }

  /** How long the person takes in the dialog is no waiting. */
  function sayWaiting(): void {
    const next = looking ? 'checkingDraw' : choosing ? null : now?.what ?? null;
    // Else it would be a moment again until it is said.
    if (next === waitingFor) return;
    waitingFor = next;
    if (next) waiting.show(next, stop);
    else waiting.hide();
  }

  function stopAsking(): void {
    api.stopWaiting().catch((cause: unknown) => console.error(cause));
  }

  /** What is wanted now is not wanted any more. A choice goes on: it is never there while the main process is at a wish. */
  function drop(): void {
    const last = now;
    now = null;
    opening = null;
    if (last?.isAsking) stopAsking();
    last?.wake();
    sayWaiting();
  }

  /** The person does not want to wait: for nothing at all. */
  function stop(): void {
    choosing = null;
    looking = null;
    if (now) now.isAsking = false;
    drop();
    stopAsking();
  }

  /**
   * Gives what work gives; null when that is not wanted any more: the person has stopped it, gone on, or wanted something
   * else of konai-draw since. Then nothing is told of it. While they choose a konai-draw it waits, and is done with that one.
   */
  async function wait<T>(what: Wish['what'], work: () => Promise<T | 'stopped'>): Promise<T | null> {
    drop();
    clear();
    const mine: Wish = { what, isAsking: false, wake: () => {} };
    now = mine;
    sayWaiting();
    try {
      for (;;) {
        while (now === mine && (choosing || looking)) await new Promise<void>((resolve) => { mine.wake = resolve; });
        if (now !== mine) return null;
        mine.isAsking = true;
        const got = await work();
        if (now !== mine) return null;
        if (got !== 'stopped') return got;
        // Not stopped by choose: then nobody is waiting for it.
        if (mine.isAsking) return null;
      }
    } catch (cause) {
      if (now === mine) throw cause;
      console.error(cause);
      return null;
    } finally {
      if (now === mine) {
        now = null;
        sayWaiting();
      }
    }
  }

  /** goOn, unless the person has gone on to something else by then. */
  function whileHere(goOn?: () => void): () => void {
    const here = showing();
    return () => { if (showing() === here) goOn?.(); };
  }

  /** What konai-draw is, or that it could not be started, with what can be done about it. */
  function tell(how: Exclude<DrawKind, 'ready'> | 'failed', goOn: () => void, canGoOn?: () => boolean): void {
    toldFor = goOn;
    if (how === 'none' && refusal) refusal(goOn);
    else if (how === 'none') message.show('drawNotFound', undefined, { key: 'chooseDraw', run: () => void choose(goOn) });
    else if (how === 'old') message.show('drawOld');
    // That it gave no answer is remembered: it has to be asked anew.
    else if (how === 'noAnswer') message.show('drawNoAnswer', undefined, {
      key: 'drawAgain', isOfUse: canGoOn, run: () => void check(goOn, true, canGoOn).then((isReady) => { if (isReady) goOn(); }),
    });
    else message.show('drawNotStarted', undefined, { key: 'drawAgain', run: goOn });
  }

  async function check(goOn: () => void, isAnew: boolean, canGoOn?: () => boolean): Promise<boolean> {
    const kind = await wait<DrawKind>('checkingDraw', () => api.konaiDraw(isAnew)).catch((cause: unknown) => {
      console.error(cause);
      return 'noAnswer' as const;
    });
    if (kind === null) return false;
    if (kind !== 'ready') tell(kind, goOn, canGoOn);
    return kind === 'ready';
  }

  async function openOnce(drawing: string): Promise<boolean> {
    const goOn = whileHere(() => void open(drawing));
    const how = await wait<Exclude<Opening, 'stopped'>>('openingDraw', () => api.openDrawing(drawing)).catch((cause: unknown) => {
      console.error(cause);
      return 'failed' as const;
    });
    if (how === null) return false;
    if (how !== 'opened') tell(how, goOn);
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

  async function choose(goOn?: () => void): Promise<void> {
    // The dialog is there already.
    if (choosing) return;
    const mine: Choice = { goOn: goOn ?? (message.says(MESSAGES) ? toldFor : undefined) };
    choosing = mine;
    // It would go on with a konai-draw that the person is about to replace. It begins again after the choice: see wait.
    if (now?.isAsking) {
      now.isAsking = false;
      stopAsking();
    }
    clear();
    sayWaiting();
    let chosen: Awaited<ReturnType<typeof api.chooseKonaiDraw>> = null;
    let hasFailed = false;
    try {
      chosen = await api.chooseKonaiDraw();
    } catch (cause) {
      console.error(cause);
      hasFailed = true;
    }
    // The person has stopped it, or chosen another file since.
    if (choosing !== mine && looking !== mine) return;
    if (choosing === mine) choosing = null;
    else looking = null;
    // Another one is being chosen already: what was to go on with this one goes on with that.
    if (choosing && (hasFailed || !chosen || (chosen.kind !== 'ready' && chosen.kind !== 'old'))) choosing.goOn ??= mine.goOn;
    if (hasFailed) refuse('drawNotChosen', mine.goOn);
    else if (chosen) take(chosen, mine.goOn);
    now?.wake();
    sayWaiting();
  }

  function refuse(key: Key, goOn?: () => void): void {
    toldFor = goOn;
    message.show(key, undefined, { key: 'chooseDraw', run: () => void choose(goOn) });
  }

  /** What comes of the file that was chosen. */
  function take({ kind, slow, isKept }: { kind: ChosenKind; slow: boolean; isKept: boolean }, goOn?: () => void): void {
    if (kind !== 'ready' && kind !== 'old') {
      refusal = (next) => refuse(NOT_TAKEN[kind], next);
      refuse(NOT_TAKEN[kind], goOn);
      return;
    }
    // What was wanted since goes on by itself.
    if (kind === 'ready' && !now) goOn?.();
    else if (kind === 'old') toldFor = goOn;
    // After it, as that takes away what was said.
    const isAbout: Key | null = kind === 'old' ? 'drawOld' : slow ? 'drawSlow' : null;
    if (isKept) message.clear(['settingsFailed']);
    if (isAbout && !isKept) message.show('drawBoth', () => ({ first: say('settingsFailed'), second: say(isAbout) }));
    else if (isAbout) message.show(isAbout);
    // It holds even so, until the app ends.
    else if (!isKept) message.show('settingsFailed');
  }

  return {
    ready: (goOn, canGoOn) => check(whileHere(goOn), false, canGoOn),
    stopChecking: () => { if (now?.what === 'checkingDraw') drop(); },
    open,
    choose: (goOn) => choose(goOn && whileHere(goOn)),
    left: () => {
      drop();
      // Their buttons go on with what was wanted there.
      message.clear(['drawNoAnswer', 'drawNotStarted']);
    },
  };
}
