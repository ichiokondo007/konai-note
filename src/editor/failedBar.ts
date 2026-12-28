// The bar over a note that cannot be saved: why, and the ways out. For another name, an input takes the place of the
// buttons.
import type { Key } from '../core/i18n.ts';
import { basename, dirname, join, noteName, uniqueName, validName } from '../core/paths.ts';
import type { FailureReason, Question } from '../core/saving.ts';
import { barView } from './barView.ts';
import { openNameInput, type NameInput } from './nameInput.ts';

/** What is said of each. */
export const WHY: Record<FailureReason, Key> = {
  readOnly: 'whyReadOnly', noPermission: 'whyNoPermission', diskFull: 'whyDiskFull', other: 'whyOther',
};

export interface FailedBarHost {
  say(key: Key, vars?: Record<string, string>): string;
  /** The note's own. */
  path(): string;
  retry(): void;
  copy(): void;
  /** Gives why that was not done, or null. */
  saveAs(path: string): Promise<'taken' | FailureReason | null>;
  discard(): void;
  /** asking is over. */
  asked(): void;
}

export interface FailedBar {
  readonly element: HTMLElement;
  /** A name is asked for: the bar must stay where it is. */
  readonly asking: boolean;
  /** Puts the keyboard on the first button, which tries again. */
  focus(): void;
  /** The person has tried again, and it failed: says so, each time in other words (the time), also beside the input. */
  again(why: FailureReason): void;
  /** While a name is asked for, this has become what is to be said of the note (null: it is saved): says so beside the input. */
  meanwhile(now: Question | null): void;
  /** Gives up asking. */
  close(): void;
}

export function createFailedBar(reason: FailureReason, on: FailedBarHost): FailedBar {
  const { say } = on;
  const element = barView(say('notSaved', { why: say(WHY[reason]) }), [
    { label: say('saveAgain'), run: on.retry },
    { label: say('copyText'), run: on.copy },
    { label: say('saveAs'), run: () => void askName() },
    { label: say('discard'), run: on.discard },
  ]);
  element.classList.add('failed');
  const text = element.querySelector('span')!;
  const [first, , another] = element.querySelectorAll('button');
  let asking = false;
  let input: NameInput | null = null;
  /** Where that is said while the name is typed. */
  let answer: HTMLElement | null = null;
  let said = '';
  function sayBeside(now: string): void {
    said = now;
    if (answer) answer.textContent = said;
  }

  async function askName(): Promise<void> {
    if (asking) return;
    asking = true;
    const pressedAt = document.activeElement;
    const api = window.konaiNote;
    const own = on.path();
    const dir = await api.writableDir(dirname(own)).catch((cause: unknown) => {
      console.error(cause);
      return dirname(own);
    });
    // The folder may be gone; it is made again.
    const names = await api.list(dir).then((entries) => entries.map((e) => e.name), () => []);
    const at = document.activeElement;
    // Not when the person has gone back into the note meanwhile: the rest of what they type would be the name.
    if (!element.isConnected || (at !== pressedAt && !element.contains(at))) {
      asking = false;
      said = '';
      on.asked();
      return;
    }
    const value = uniqueName(basename(own), new Set(dir === dirname(own) ? [...names, basename(own)] : names));
    const before = [...element.childNodes];
    // Not a span: beside the input, not over it.
    const where = document.createElement('div');
    where.textContent = say('saveAsWhere', { folder: dir === '' ? say('topFolder') : dir });
    if (dir !== dirname(own)) {
      const warning = document.createElement('div');
      warning.className = 'warning';
      warning.textContent = say('saveAsLinks');
      where.append(warning);
    }
    answer = document.createElement('div');
    answer.className = 'warning';
    answer.setAttribute('role', 'status');
    // It may have come while the names were read.
    answer.textContent = said;
    where.append(answer);
    const place = document.createElement('div');
    element.replaceChildren(where, place);
    input = openNameInput(place, {
      label: say('saveAs'),
      value,
      suggested: true,
      selected: value.lastIndexOf('.'),
      problem: (typed) => {
        if (!validName(typed)) return say('badName');
        const name = noteName(typed).toLowerCase();
        return names.some((n) => n.toLowerCase() === name) ? say('nameTaken') : null;
      },
      submit: async (typed) => {
        const failure = await on.saveAs(join(dir, noteName(typed)));
        if (failure === null) return null;
        return failure === 'taken' ? say('nameTaken') : say('notSavedThere', { why: say(WHY[failure]) });
      },
      closed: (focused) => {
        input = null;
        answer = null;
        said = '';
        asking = false;
        element.replaceChildren(...before);
        if (focused) another!.focus();
        on.asked();
      },
      done: async () => {},
    });
  }

  return {
    element,
    get asking() { return asking; },
    focus: () => { if (!asking) first!.focus(); },
    again: (why) => {
      const time = new Date().toLocaleTimeString(document.documentElement.lang);
      const failed = `${say('notSaved', { why: say(WHY[why]) })} — ${say('savedNotAgain', { time })}`;
      text.textContent = failed;
      if (asking) sayBeside(failed);
    },
    meanwhile: (now) => {
      if (now === null) sayBeside('');
      else if (now.kind === 'failed') sayBeside(say('notSaved', { why: say(WHY[now.why]) }));
      else sayBeside(say(now.kind === 'changed' ? 'changedWhileNaming' : 'missingWhileNaming'));
    },
    close: () => input?.close(),
  };
}
