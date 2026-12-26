// One open note: the file's text, and the pane it is edited in.
import { crepeLabelsJa } from '../core/labels.ts';
import { unwrap, wrap } from '../core/text.ts';
import { createPane } from './preview.ts';

export interface Note {
  readonly path: string;
  /** Whether there is something not saved yet. */
  readonly dirty: boolean;
  /** The text as it would be written to the file. */
  text(): string;
  // TODO(Task 6): saves. Nothing is written yet.
  flush(): Promise<void>;
  /** Flushes, then takes the note off the screen. */
  close(): Promise<void>;
}

/** fileText is the file as it is on the disk. */
export async function openNote(host: HTMLElement, path: string, fileText: string): Promise<Note> {
  const wrapped = unwrap(fileText);
  const pane = await createPane(host, wrapped.body, { labels: crepeLabelsJa });
  const note: Note = {
    path,
    get dirty() { return note.text() !== fileText; },
    text: () => wrap(wrapped, pane.getMarkdown()),
    flush: async () => {},
    close: async () => {
      await note.flush();
      await pane.destroy();
    },
  };
  return note;
}
