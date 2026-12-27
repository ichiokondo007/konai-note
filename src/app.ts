// The page's entry.
import '@milkdown/crepe/theme/common/style.css';
import './editor/theme.css';
// After Crepe's: it changes some of it.
import './style.css';
import type { KonaiNoteApi } from './core/api.ts';
import { startShell } from './editor/shell.ts';
import { ignoreStillPointer } from './editor/stillPointer.ts';
import { followTheme } from './editor/theme.ts';

declare global {
  interface Window { konaiNote: KonaiNoteApi<File> }
}

// Before anything is shown.
followTheme();
ignoreStillPointer();
await startShell(document.querySelector<HTMLElement>('#app')!);
