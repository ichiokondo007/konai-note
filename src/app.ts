// The page's entry.
import '@milkdown/crepe/theme/common/style.css';
import '@milkdown/crepe/theme/frame.css';
import { crepeLabelsJa } from './core/labels.ts';
import { installDebug } from './editor/debug.ts';
import { createPane } from './editor/preview.ts';

installDebug();
await createPane(document.querySelector<HTMLElement>('#app')!, '# konai-note\n', { labels: crepeLabelsJa });
