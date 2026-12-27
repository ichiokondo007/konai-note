// What is done when the file of an open note may have been changed by something else: the note is shown anew, or the
// person is asked. What a change means is decided in core/saving.ts.
import { outsideChange, staysFailed } from '../core/saving.ts';
import { canShow } from '../core/view.ts';
import { byteLength, splitFile } from './noteFile.ts';
import type { NoteParts, NoteSaving } from './noteSaving.ts';

export interface OutsideChanges {
  /** The file, or a folder it is in, may have been changed. Never rejects. */
  check(): Promise<void>;
  /** The person has answered the bar with "the file's": what was typed goes. Never rejects. */
  reload(): Promise<void>;
  /** Does the check that a conversion held up. */
  compositionOver(): void;
}

export interface OutsideChangesHost {
  /** The file could not be read, or not shown: the note stays as it was. A failed save is in the state. */
  onOutsideFailed(cause: unknown): void;
  /** The file is to be shown as it is now, and is no text any more. */
  onUnreadable(): void;
}

/** toSource is called when the file has become too large for the view the note was in: it is in the source view now. */
export function createOutsideChanges(
  { file, views, images, composition, bar }: NoteParts, saving: NoteSaving, toSource: () => void, on: OutsideChangesHost,
): OutsideChanges {
  /** To be looked at when the conversion is over. */
  let checkAfter = false;

  const inTurn = (work: () => Promise<void>): Promise<void> => saving.enqueue(work).catch((cause: unknown) => {
    // The person may be at another note by now.
    if (saving.closed) console.error(cause);
    else on.onOutsideFailed(cause);
  });
  const check = (): Promise<void> => inTurn(checkFile);

  async function checkFile(): Promise<void> {
    // Nor before a picture that is being saved is in it.
    await images.settled();
    // The editor must not be replaced under a conversion.
    if (composition.isOn) {
      checkAfter = true;
      return;
    }
    const now = await file.read(saving.text());
    const content = views.content();
    const mine = file.textOf(content);
    const change = outsideChange(now, file.disk, mine);
    // It is still so, and has been said.
    if (staysFailed(bar.now, change)) return;
    switch (change) {
      case 'same':
        file.holds(content, mine);
        return saving.tell(null);
      case 'nothing':
        // Our own save, or the other one has taken its change back.
        if (bar.now) {
          saving.tell(null);
          if (saving.dirty) saving.soon();
        }
        return;
      case 'reload': return reload(false);
      case 'ask': return saving.tell({ kind: 'changed' });
      case 'missing': return saving.tell({ kind: 'missing' });
    }
  }

  /** Shows the file as it is now. What was typed goes only when the person said so (discarding). */
  async function reload(discarding: boolean): Promise<void> {
    const now = await file.readAnew();
    // Also when a picture was pasted meanwhile: it is waited for there.
    if (!discarding && (composition.isOn || images.busy || saving.dirty)) return checkFile();
    if (now.kind === 'missing') return saving.tell({ kind: 'missing' });
    if (now.kind !== 'text') {
      // Nothing more can be typed that would go with it.
      views.root.inert = true;
      return on.onUnreadable();
    }
    const next = splitFile(now.text);
    // It may have become too large for the view it is in.
    const view = canShow(byteLength(now.text), views.view) ? views.view : 'source';
    const moved = view !== views.view;
    const typedIn = views.pane;
    if (!await views.show(view, next.content, () => discarding || !(composition.isOn || images.busy || saving.dirty))) return checkFile();
    if (views.pane !== typedIn) composition.paneGone();
    if (moved) toSource();
    saving.notSoon();
    file.shows(next);
    saving.tell(null);
  }

  return {
    check,
    reload: () => {
      const asked = bar.now;
      // Not when the question has gone meanwhile: what was typed is no longer to be thrown away.
      return inTurn(async () => { if (asked && bar.now === asked) await reload(true); });
    },
    compositionOver: () => {
      const toCheck = checkAfter;
      checkAfter = false;
      if (toCheck) void check();
    },
  };
}
