// Undo in an input, or in a question over the note. The browser has one history for the whole page: when nothing is left
// to undo in the input, it goes on with what was typed in the note, which the person is not looking at.

/** The keyboard is in an ordinary input, or in a dialog of the page. */
function isBesideNote(at: Element | null): boolean {
  return at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || Boolean(at?.closest('[role="dialog"]'));
}

/** The keys: the browser asks before it changes anything. */
export function keepInputHistory(): void {
  window.addEventListener('beforeinput', (e) => {
    if ((e.inputType !== 'historyUndo' && e.inputType !== 'historyRedo') || !isBesideNote(document.activeElement)) return;
    if (!(e.target instanceof Node && e.target.contains(document.activeElement))) e.preventDefault();
  }, { capture: true });
}

/** The menu bar: it is not asked then, but leaves alone what cannot be edited. */
export function stepInInput(step: 'undo' | 'redo'): void {
  const editors = [...document.querySelectorAll<HTMLElement>('[contenteditable="true"]')].filter((one) => !one.contains(document.activeElement));
  for (const one of editors) one.contentEditable = 'false';
  document.execCommand(step);
  for (const one of editors) one.contentEditable = 'true';
}
