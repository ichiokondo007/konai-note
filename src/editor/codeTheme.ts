// The colours of CodeMirror, in the source view and in the code blocks of the preview. They are variables of
// theme.css, so nothing is to be done here when the theme changes: for CodeMirror it is always the same, light one.
import { syntaxHighlighting } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';

const panel = { color: 'inherit', backgroundColor: 'var(--side)' };
const field = { color: 'inherit', background: 'var(--panel)', border: '1px solid var(--line)' };

export const codeTheme = [
  // The classes tok-… are coloured in style.css.
  syntaxHighlighting(classHighlighter),
  EditorView.theme({
    '&': { color: 'inherit', backgroundColor: 'transparent' },
    '.cm-content': { caretColor: 'var(--ink)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ink)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--selection)' },
    '.cm-gutters': { color: 'var(--muted)', backgroundColor: 'transparent', border: 'none' },
    '&.cm-focused .cm-activeLine, &.cm-focused .cm-activeLineGutter': { backgroundColor: 'var(--code-line)' },
    '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
    '.cm-selectionMatch': { backgroundColor: 'var(--code-match)' },
    '.cm-searchMatch': { color: 'var(--on-find)', backgroundColor: 'var(--find)' },
    '.cm-searchMatch *': { color: 'inherit' },
    '.cm-searchMatch-selected': { backgroundColor: 'var(--find-current)' },
    '.cm-foldPlaceholder': { color: 'var(--muted)', backgroundColor: 'transparent', borderColor: 'var(--line)' },
    '.cm-panels': panel,
    '.cm-panels-top': { borderColor: 'var(--line)' },
    '.cm-panels-bottom': { borderColor: 'var(--line)' },
    '.cm-textfield': field,
    '.cm-button': field,
    '.cm-tooltip': { ...field, backgroundColor: 'var(--panel)' },
    '.cm-tooltip-autocomplete ul li[aria-selected]': { color: 'inherit', background: 'var(--accent-soft)' },
  }),
];
