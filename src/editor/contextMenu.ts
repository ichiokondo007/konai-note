// The menu of the right button. Not the OS's own: the smoke test can press this one.

export interface MenuItem {
  label: string;
  /** The key that does the same, only shown. */
  key?: string;
  run(): void;
}

/**
 * Shows items at a place of the window. closed is called when the menu goes, before what was chosen is run;
 * focusLeft says that something else has taken the focus from the menu, and should keep it.
 */
export function showContextMenu(at: { x: number; y: number }, items: MenuItem[], closed: (focusLeft: boolean) => void): void {
  const menu = document.createElement('div');
  menu.className = 'menu context-menu';
  menu.setAttribute('role', 'menu');
  menu.tabIndex = -1;
  // Not `auto`: where the menu comes on the press (Linux), letting the button go would close it.
  menu.popover = 'manual';

  let open = true;
  function close(focusLeft = false): void {
    if (!open) return;
    open = false;
    window.removeEventListener('pointerdown', pressed, { capture: true });
    menu.remove();
    closed(focusLeft);
  }
  function pressed(e: Event): void {
    if (!(e.target instanceof Node && menu.contains(e.target))) close();
  }

  const buttons = items.map(({ label, key, run }) => {
    const button = document.createElement('button');
    button.setAttribute('role', 'menuitem');
    const name = document.createElement('span');
    name.className = 'label';
    name.textContent = label;
    button.append(name);
    if (key !== undefined) {
      const hint = document.createElement('span');
      hint.className = 'key';
      hint.textContent = key;
      button.append(hint);
      button.setAttribute('aria-keyshortcuts', key);
    }
    button.addEventListener('click', () => {
      close();
      run();
    });
    return button;
  });
  menu.append(...buttons);

  menu.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key !== 'Escape' && step === undefined) return;
    e.preventDefault();
    if (step === undefined) return close();
    const now = buttons.findIndex((button) => button === document.activeElement);
    // From the menu itself, down goes to the first item and up to the last.
    buttons.at(now < 0 && step < 0 ? -1 : (now + step) % buttons.length)?.focus();
  });
  // The focus went elsewhere, or the window lost it.
  menu.addEventListener('focusout', (e) => {
    const to = e.relatedTarget;
    if (!(to instanceof Node && menu.contains(to))) close(to !== null);
  });
  window.addEventListener('pointerdown', pressed, { capture: true });

  document.body.append(menu);
  menu.showPopover();
  const { width, height } = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(Math.min(at.x, window.innerWidth - width), 0)}px`;
  menu.style.top = `${Math.max(Math.min(at.y, window.innerHeight - height), 0)}px`;
  menu.focus();
}
