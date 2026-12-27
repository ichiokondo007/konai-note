// The block menu opens for a full-width `／` as for `/`: with Japanese input on, that is what the key gives.
//
// Crepe has no option for it: its menu looks whether the text before the cursor begins with `/`, and what comes after
// that is the filter. So the menu, and nothing else, is shown the text with a `/` there. The note keeps what was typed:
// choosing an item clears the whole line by itself, and Esc only closes the menu.
import type { Ctx } from '@milkdown/kit/ctx';
import { EditorState, type PluginSpec, Selection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';

const FULL = '／';
/** Crepe's menu among the parts of the editor (slashFactory('CREPE_MENU')); it does not export it. */
const MENU = 'CREPE_MENU_SLASH_SPEC';

/** state, with a `/` in the place of a `／` that begins the line of the cursor. No plugin hears of it. */
function withHalf(state: EditorState): EditorState {
  const { $from } = state.selection;
  if (!$from.parent.firstChild?.text?.startsWith(FULL)) return state;
  // As long as the one it stands for: every place stays the same.
  const start = $from.start();
  const { doc } = state.tr.insertText('/', start, start + 1);
  return EditorState.create({ doc, selection: Selection.fromJSON(doc, state.selection.toJSON()) });
}

/** view, but for its state: that is withHalf's as long as the state is the same one. */
function seenByMenu(view: EditorView): EditorView {
  let of: EditorState | null = null;
  let seen: EditorState;
  return Object.create(view, {
    state: {
      get: () => {
        if (of !== view.state) [of, seen] = [view.state, withHalf(view.state)];
        return seen;
      },
    },
  }) as EditorView;
}

/** The keys of the menu. In a conversion they are for that: Enter takes the word, Esc gives it up. */
const KEYS = ['Enter', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

/** For editor.config, after Crepe's own. */
export function fullWidthSlash(ctx: Ctx): void {
  const spec = ctx.get<PluginSpec<unknown>, typeof MENU>(MENU);
  ctx.set(MENU, {
    ...spec,
    view: (view: EditorView) => {
      const seen = seenByMenu(view);
      // On the window, and before the menu's own listener, which is put there when the menu opens.
      const keep = (e: KeyboardEvent): void => {
        const open = view.dom.parentElement?.querySelector('.milkdown-slash-menu[data-show="true"]');
        if (open && (e.isComposing || e.keyCode === 229) && KEYS.includes(e.key)) e.stopImmediatePropagation();
      };
      window.addEventListener('keydown', keep, { capture: true });
      const menu = spec.view!(seen);
      return {
        update: () => menu.update?.(seen, view.state),
        destroy: () => {
          window.removeEventListener('keydown', keep, { capture: true });
          menu.destroy?.();
        },
      };
    },
  });
}
