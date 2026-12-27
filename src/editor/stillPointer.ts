// The `/` menu takes the item the mouse is on. When the menu opens or scrolls under a mouse that lies still, the browser
// tells it that the mouse has come to an item as well: Enter would then put in something else than what the keys chose.

const MENU = '.milkdown-slash-menu';

/** Has the `/` menu hear only of a mouse that has moved. For the whole page, once. */
export function ignoreStillPointer(): void {
  /** Where the mouse was seen last; not known at first, and then it has not moved. */
  let last: { x: number; y: number } | null = null;
  let moved = false;
  /** The item that came under the mouse while it lay still. It hears of the mouse when that moves on it. */
  let unheard: HTMLElement | null = null;

  function see({ clientX, clientY, target }: PointerEvent): void {
    moved = last !== null && (last.x !== clientX || last.y !== clientY);
    last = { x: clientX, y: clientY };
    if (!moved || !unheard) return;
    const item = unheard;
    unheard = null;
    if (target instanceof Node && item.contains(target)) item.dispatchEvent(new PointerEvent('pointerenter', { clientX, clientY }));
  }

  // For one move: pointerover, pointerenter, pointermove. The first two only when it comes to another element.
  window.addEventListener('pointerover', see, { capture: true });
  window.addEventListener('pointerenter', (e) => {
    if (moved || !(e.target instanceof HTMLElement) || !e.target.closest(MENU)) return;
    e.stopPropagation();
    if (e.target instanceof HTMLLIElement) unheard = e.target;
  }, { capture: true });
  window.addEventListener('pointermove', see, { capture: true });
}
