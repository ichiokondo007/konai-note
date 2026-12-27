// The keys that do the same as the menu bar. The menu only shows them: the page has them first.
import type { MenuAction } from '../core/api.ts';

/** What goes on as long as the keys are held. */
const REPEATED: MenuAction[] = ['textLarger', 'textSmaller'];

function actionOf(e: KeyboardEvent): MenuAction | null {
  const mod = navigator.platform.startsWith('Mac') ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  switch (e.key.toLowerCase()) {
    case 'l': return e.shiftKey ? 'toggleSide' : null;
    case 'n': return e.shiftKey ? null : 'newNote';
    case 's': return e.shiftKey ? null : 'save';
    case 'f': return e.shiftKey ? null : 'find';
    // Shift or not: on some keyboards the sign needs it.
    case '/': return 'nextView';
    case '+':
    case '=': return 'textLarger';
    case '-': return 'textSmaller';
    case '0': return 'textNormal';
    default: return null;
  }
}

export function listenToKeys(act: (action: MenuAction) => void): void {
  window.addEventListener('keydown', (e) => {
    const action = actionOf(e);
    if (!action) return;
    // Whatever has the focus does not get it as well.
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat || REPEATED.includes(action)) act(action);
  }, { capture: true });
}
