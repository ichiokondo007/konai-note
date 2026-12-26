// The page's entry.
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';
// After Crepe's: it changes some of it.
import './style.css';
import type { KonaiNoteApi } from './core/api.ts';
import { startShell } from './editor/shell.ts';

declare global {
  interface Window { konaiNote: KonaiNoteApi }
}

await startShell(document.querySelector<HTMLElement>('#app')!);
