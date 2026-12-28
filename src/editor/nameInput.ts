// The input that stands in a row of the list while a name is typed: Enter decides, Esc or going elsewhere gives up.

export interface NameInputOptions {
  /** What the input is for, for screen readers. */
  label: string;
  /** The name there is now; '' for something new. Entered without a change, it only closes the input. */
  value: string;
  /** value is no name there is, but one to take: entered as it is, it counts as typed. */
  suggested?: boolean;
  /** How much of value is selected, from its start. */
  selected: number;
  /** Why this name will not do, or null. Shown while it is typed as well. */
  problem(name: string): string | null;
  /** Makes it so. Gives why that failed, or null; false when the person was asked, and said no: the input stays. */
  submit(name: string): Promise<string | null | false>;
  /** The input is gone, and place is as it was. focused: it had the focus until then. */
  closed(focused: boolean): void;
  /** After submit has worked and the input is gone. */
  done(name: string): Promise<void>;
}

export interface NameInput {
  /** The change is on its way: the input stays until that is over. */
  readonly busy: boolean;
  /** Types name in the place of what is there and enters it. Gives the reason shown, or null. */
  enter(name: string): Promise<string | null>;
  /** The language is another one; failure is what submit gave last, in that. */
  relabel(label: string, failure: string | null): void;
  close(): void;
}

/** Puts the input into place, instead of what is in it, and the focus into the input. */
export function openNameInput(place: HTMLElement, options: NameInputOptions): NameInput {
  const before = [...place.childNodes];
  const box = document.createElement('span');
  box.className = 'edit-box';
  const element = document.createElement('input');
  element.value = options.value;
  element.spellcheck = false;
  element.setAttribute('aria-label', options.label);
  const reason = document.createElement('div');
  reason.className = 'reason';
  reason.setAttribute('role', 'alert');
  box.append(element, reason);
  place.classList.add('edit');
  place.replaceChildren(box);

  let open = true;
  let busy = false;
  /** A button of the mouse is down. */
  let pressing = false;

  /** A space at an end is a slip, unless the name has had it all along. */
  const typed = (): string => (element.value === options.value ? options.value : element.value.trim());

  function say(text: string | null): string | null {
    reason.textContent = text;
    element.setAttribute('aria-invalid', String(text !== null));
    if (text !== null) reason.scrollIntoView({ block: 'nearest' });
    return text;
  }

  function close(): void {
    if (!open || busy) return;
    open = false;
    window.removeEventListener('pointerdown', pressed, { capture: true });
    for (const type of ['pointerup', 'pointercancel']) window.removeEventListener(type, released, { capture: true });
    const focused = document.activeElement === element;
    place.classList.remove('edit');
    place.replaceChildren(...before);
    options.closed(focused);
  }

  async function enter(): Promise<string | null> {
    if (!open || busy) return null;
    const name = typed();
    if (!options.suggested && name !== '' && name === options.value) {
      close();
      return null;
    }
    const wrong = options.problem(name);
    if (wrong !== null) return say(wrong);
    busy = true;
    element.readOnly = true;
    const failure = await options.submit(name);
    busy = false;
    element.readOnly = false;
    if (failure !== null) {
      // Not from where the person has gone on to meanwhile: what they type there is no name.
      if (document.activeElement === document.body) element.focus();
      return say(failure || null);
    }
    close();
    await options.done(name);
    return null;
  }

  /** The input lost the focus. When the window did, the input is still the active element, and stays. */
  function left(): void {
    if (document.activeElement !== element) close();
  }
  function pressed(): void {
    pressing = true;
  }
  // The rows move when the input goes. That waits for the click or the menu of this press, which come right after the
  // release: they are for the row that was pointed at.
  function released(): void {
    setTimeout(() => {
      pressing = false;
      left();
    });
  }
  window.addEventListener('pointerdown', pressed, { capture: true });
  for (const type of ['pointerup', 'pointercancel']) window.addEventListener(type, released, { capture: true });

  element.addEventListener('input', () => say(element.value === '' ? null : options.problem(typed())));
  element.addEventListener('keydown', (e) => {
    // These keys are the conversion's while Japanese is typed.
    if (e.isComposing) return;
    if (e.key === 'Enter') void enter();
    else if (e.key === 'Escape') close();
    else return;
    e.preventDefault();
  });
  element.addEventListener('blur', () => { if (!pressing) left(); });

  element.focus();
  element.setSelectionRange(0, options.selected);
  return {
    get busy() { return busy; },
    enter: (name) => {
      element.value = name;
      return enter();
    },
    relabel: (label, failure) => {
      element.setAttribute('aria-label', label);
      if (reason.textContent !== '') say(options.problem(typed()) ?? failure);
    },
    close,
  };
}
