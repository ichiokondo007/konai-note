// The small box over a note that asks for the name of a new drawing, near the place where that goes. When the name is
// taken, a question stands in it instead: another name, or what is there already.
import type { Key } from '../core/i18n.ts';
import { button, element } from './dom.ts';
import { openNameInput, type NameInput } from './nameInput.ts';

/**
 * What comes of a name. failure: said under it, and the box stays. question: said in its place; use, when it is there, takes
 * what has the name already. The texts are asked again when the language changes.
 */
export type Answer = 'done' | { failure(): string } | { question(): string; use?(): Promise<unknown> };

export interface NameBoxHost {
  say(key: Key): string;
  /** The line of the place, in the window. */
  at(): { left: number; top: number; bottom: number };
  /** Why this name will not do, or null. */
  problem(name: string): string | null;
  enter(name: string): Promise<Answer>;
  /** The box is gone, for whatever reason. hadKeyboard: and no one else has the keyboard. */
  closed(hadKeyboard: boolean): void;
}

export interface NameBox {
  /** It goes, and nothing more comes of it. */
  close(): void;
  /** The place is in pane: the box moves with what is there. */
  follow(pane: HTMLElement): void;
  relabel(): void;
}

/** From the line to the box, and from the box to the edge of the window (px). */
const GAP = 6;

/** Puts the box over area, and the keyboard into it. */
export function openNameBox(area: HTMLElement, on: NameBoxHost): NameBox {
  const { say } = on;
  const box = element('div', 'name-box');
  box.setAttribute('role', 'dialog');
  let isOpen = true;
  let input: NameInput | null = null;
  /** One step takes the place of the other: the keyboard is in neither for a moment. */
  let isChanging = false;
  /** Puts the texts on what stands in the box. */
  let label = (): void => {};

  /** Under the line, or over it when there is no room; and never out of the window. */
  function place(): void {
    const { left, top, bottom } = on.at();
    const { width, height } = box.getBoundingClientRect();
    const seen = area.getBoundingClientRect();
    const under = Math.max(bottom, seen.top) + GAP;
    const y = under + height <= seen.bottom ? under : Math.min(top, seen.bottom) - GAP - height;
    const within = (at: number, size: number, all: number): number => Math.max(Math.min(at, all - size - GAP), GAP);
    box.style.left = `${within(left, width, window.innerWidth)}px`;
    box.style.top = `${within(Math.max(y, seen.top), height, window.innerHeight)}px`;
  }

  function close(): void {
    if (!isOpen) return;
    isOpen = false;
    // Where the person has gone on to, they stay.
    const hadKeyboard = box.contains(document.activeElement) || document.activeElement === document.body;
    sizes.disconnect();
    area.removeEventListener('scroll', place, { capture: true });
    window.removeEventListener('pointerdown', pressed, { capture: true });
    area.removeEventListener('keydown', typed);
    input?.close();
    box.remove();
    on.closed(hadKeyboard);
  }

  function askName(value: string): void {
    let answer: Answer = 'done';
    let entered = value;
    const hint = element('div', 'name-box-text');
    const row = element('div', '');
    isChanging = true;
    box.replaceChildren(hint, row);
    isChanging = false;
    const mine = openNameInput(row, {
      label: say('drawingName'),
      value,
      suggested: true,
      selected: value.length,
      problem: on.problem,
      submit: async (name) => {
        entered = name;
        answer = await on.enter(name);
        return answer !== 'done' && 'failure' in answer ? answer.failure() : null;
      },
      closed: () => {
        input = null;
        if (isOpen && answer !== 'done' && 'question' in answer) ask(entered, answer);
        else close();
      },
      done: async () => {},
    });
    input = mine;
    label = () => {
      hint.textContent = say('drawingNameHint');
      mine.relabel(say('drawingName'), answer !== 'done' && 'failure' in answer ? answer.failure() : null);
    };
    relabel();
  }

  function ask(name: string, { question, use }: Extract<Answer, { question(): string }>): void {
    const text = element('div', 'name-box-text');
    text.setAttribute('role', 'alert');
    const another = button('', () => askName(name));
    let isUsed = false;
    const its = use && button('', () => {
      if (isUsed) return;
      isUsed = true;
      void use().finally(close);
    });
    box.replaceChildren(text, element('div', 'name-box-buttons', another, ...(its ? [its] : [])));
    label = () => {
      text.textContent = question();
      another.textContent = say('otherName');
      if (its) its.textContent = say('useDrawing');
    };
    relabel();
    // As with a failure in the input: not when the person has gone on.
    if (document.activeElement === document.body) another.focus();
  }

  function relabel(): void {
    box.setAttribute('aria-label', say('drawingName'));
    label();
  }

  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && e.key !== 'Enter') return;
    // Not for the find bar, which hears the keys of the whole note. The input has had it before.
    e.stopPropagation();
    if (e.key !== 'Escape' || e.isComposing || input) return;
    e.preventDefault();
    close();
  });
  // A press between the parts leaves the keyboard where it is.
  box.addEventListener('mousedown', (e) => {
    if (!(e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement)) e.preventDefault();
  });
  /** It stands there without the keyboard, as the person has gone on while the name was looked at. */
  const isLeft = (e: Event): boolean => !input?.busy && !box.contains(document.activeElement) && !(e.target instanceof Node && box.contains(e.target));
  const pressed = (e: Event): void => { if (isLeft(e)) close(); };
  window.addEventListener('pointerdown', pressed, { capture: true });
  const typed = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !e.isComposing && isLeft(e)) close(); };
  area.addEventListener('keydown', typed);
  // As with the input: going elsewhere gives up. When the window loses the keyboard, the button is still the active element.
  box.addEventListener('focusout', (e) => {
    if (isChanging || !(e.target instanceof HTMLButtonElement) || document.activeElement === e.target) return;
    if (!(e.relatedTarget instanceof Node && box.contains(e.relatedTarget))) close();
  });

  const sizes = new ResizeObserver(place);
  let followed: HTMLElement | null = null;
  // Of what scrolls in it.
  area.addEventListener('scroll', place, { capture: true });
  area.append(box);
  askName('');
  place();
  for (const one of [box, area]) sizes.observe(one);

  return {
    close,
    follow: (pane) => {
      if (followed) sizes.unobserve(followed);
      followed = pane;
      sizes.observe(pane);
    },
    relabel,
  };
}
