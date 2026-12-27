// The edge between the file list and the note: dragged, or moved by the arrow keys, it makes the list wider or narrower.
import { greatest, LEAST, SIDE_WIDTH, sideWidth, STEP } from '../core/sideWidth.ts';
import type { Language } from './language.ts';

export interface SideEdgeHost {
  /** What the person has chosen; in a narrow window the list may be narrower. */
  wanted(): number;
  /** To be kept: not called while the edge is being dragged. */
  onChosen(width: number): void;
}

/** side gets its width here. It stands right after side. */
export function createSideEdge(side: HTMLElement, { say, label }: Language, on: SideEdgeHost): HTMLElement {
  const edge = document.createElement('div');
  edge.className = 'side-edge';
  edge.tabIndex = 0;
  edge.setAttribute('role', 'separator');
  edge.setAttribute('aria-orientation', 'vertical');
  side.id = 'side';
  edge.setAttribute('aria-controls', side.id);
  label(() => {
    edge.setAttribute('aria-label', say('sideWidth'));
    edge.title = say('sideWidthHint');
  });

  /** Where the edge was taken hold of, while it is dragged. */
  let drag: { x: number; width: number } | null = null;
  let shown = 0;

  function show(wanted: number): void {
    shown = sideWidth(wanted, window.innerWidth);
    side.style.width = `${shown}px`;
    edge.setAttribute('aria-valuemin', String(LEAST));
    edge.setAttribute('aria-valuemax', String(greatest(window.innerWidth)));
    edge.setAttribute('aria-valuenow', String(shown));
  }

  /** from: what it was. A narrow window that leaves it so does not change what is wanted; the usual width is that in any. */
  function choose(width: number, from = shown): void {
    show(width);
    if (width === SIDE_WIDTH) on.onChosen(width);
    else if (shown !== from) on.onChosen(shown);
  }

  // A press leaves the keyboard in the note.
  edge.addEventListener('mousedown', (e) => e.preventDefault());
  edge.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    // Everything of the mouse comes here until the release: nothing in the note opens or lights up under it.
    edge.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, width: shown };
  });
  edge.addEventListener('pointermove', (e) => { if (drag) show(drag.width + e.clientX - drag.x); });
  // It comes after every end of a drag, also one that the OS breaks off.
  edge.addEventListener('lostpointercapture', () => {
    const from = drag?.width;
    drag = null;
    if (from !== shown) choose(shown, from);
  });
  edge.addEventListener('dblclick', () => choose(SIDE_WIDTH));
  edge.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    switch (e.key) {
      case 'ArrowLeft': choose(shown - STEP); break;
      case 'ArrowRight': choose(shown + STEP); break;
      case 'Home': choose(LEAST); break;
      case 'End': choose(greatest(window.innerWidth)); break;
      case 'Enter': choose(SIDE_WIDTH); break;
      default: return;
    }
    e.preventDefault();
  });
  window.addEventListener('resize', () => show(drag ? shown : on.wanted()));

  show(on.wanted());
  return edge;
}
