// Whether a conversion of Japanese input is going on in a note. Nothing is saved and no pane is made anew under it.

/** The editor takes the last of a conversion in a moment after its end (ProseMirror: 20 ms). */
const SETTLE_MS = 50;
/** How long leaving a note waits for a conversion to end. */
const LIMIT_MS = 500;

export interface Composition {
  readonly isOn: boolean;
  /** Ends the one that is going on, and waits for it, but not for ever. */
  end(): Promise<void>;
  /** The pane that was typed in is gone, and a conversion in it as well; it may not have told its end. */
  paneGone(): void;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Of what is typed under root. onOver is called when one is over, and what it has written is in the pane. */
export function createComposition(root: HTMLElement, onOver: () => void): Composition {
  let isOn = false;
  let settling = 0;
  root.addEventListener('compositionstart', () => {
    clearTimeout(settling);
    isOn = true;
  });
  function over(): void {
    clearTimeout(settling);
    isOn = false;
    onOver();
  }
  function ends(): void {
    clearTimeout(settling);
    settling = window.setTimeout(over, SETTLE_MS);
  }
  root.addEventListener('compositionend', ends);
  // An input that is taken away in a conversion never tells its end; the next ordinary key does.
  root.addEventListener('keydown', (e) => { if (isOn && !e.isComposing && e.keyCode !== 229) ends(); }, { capture: true });

  return {
    get isOn() { return isOn; },
    end: async () => {
      if (!isOn) return;
      // The browser ends the conversion with what is there.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      for (let waited = 0; isOn && waited < LIMIT_MS; waited += SETTLE_MS) await sleep(SETTLE_MS);
    },
    paneGone: () => { if (isOn) over(); },
  };
}
