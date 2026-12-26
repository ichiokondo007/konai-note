// One open note: the file's text, and the pane it is edited in.
import { crepeLabelsJa } from '../core/labels.ts';
import { unwrap, wrap } from '../core/text.ts';
import { createPane } from './preview.ts';

export interface Note {
  readonly path: string;
  /** Whether there is something not saved yet. */
  readonly dirty: boolean;
  /** The text as it would be written to the file: as long as nothing is edited, the file's own, to the byte. */
  text(): string;
  // TODO(Task 6): saves. Nothing is written yet.
  flush(): Promise<void>;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Flushes, then takes the note off the screen. Rejects only when flush does; the note then stays as it is. */
  close(): Promise<void>;
}

/** fileText is the file as it is on the disk. */
export async function openNote(host: HTMLElement, path: string, fileText: string): Promise<Note> {
  const wrapped = unwrap(fileText);
  const pane = await createPane(host, wrapped.body, { labels: crepeLabelsJa });
  const note: Note = {
    path,
    get dirty() { return note.text() !== fileText; },
    text: () => {
      const body = pane.getMarkdown();
      // wrap makes all line endings of a file the same.
      return body === wrapped.body ? fileText : wrap(wrapped, body);
    },
    undo: () => pane.undo(),
    redo: () => pane.redo(),
    focus: () => pane.focus(),
    flush: async () => {},
    close: async () => {
      await note.flush();
      // Everything is saved by now: an editor that cannot be taken down must not keep the next file from opening.
      await pane.destroy().catch((cause: unknown) => console.error(cause));
    },
  };
  return note;
}
