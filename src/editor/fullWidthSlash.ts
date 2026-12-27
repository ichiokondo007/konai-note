// The block menu with Japanese input on: it opens for a full-width `／` as for `/`, finds 「見出し１」 as well, and looks at
// what a conversion has given. It opens for what is typed only, not for a cursor that comes to such a line.
//
// Crepe has no option for these: its menu looks whether the text before the cursor begins with `/`, and what comes after
// that is the filter. So the menu, and nothing else, is shown the line as menuText has it. The note keeps what was typed:
// choosing an item clears the whole line by itself, and Esc only closes the menu.
import type { Ctx } from '@milkdown/kit/ctx';
import { EditorState, type PluginSpec, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import { menuText } from '../core/menuText.ts';

/** Crepe's menu among the parts of the editor (slashFactory('CREPE_MENU')), and what closes it; it exports neither. */
const MENU = 'CREPE_MENU_SLASH_SPEC';
const API = 'menuAPICtx';

/** state, with the line of the cursor as the menu is to have it. No plugin hears of it. */
function forMenu(state: EditorState): EditorState {
  const { selection } = state;
  const { $from } = selection;
  const { textContent, content } = $from.parent;
  // Not at the end, or with a picture or the like in the line: no menu, or none of its items.
  if (!(selection instanceof TextSelection) || !selection.empty || $from.parentOffset !== content.size || textContent.length !== content.size) return state;
  const text = menuText(textContent);
  if (text === null || text === textContent) return state;
  const start = $from.start();
  const { doc } = state.tr.insertText(text, start, $from.pos);
  return EditorState.create({ doc, selection: TextSelection.create(doc, start + text.length) });
}

/** view as the menu sees it: its state is forMenu's as long as that is the same one. onLook: the menu takes it in. */
function seenByMenu(view: EditorView, onLook: () => void): EditorView {
  let of: EditorState | null = null;
  let seen: EditorState;
  return Object.create(view, {
    state: {
      get: () => {
        // During a conversion the menu asks, and leaves it at that.
        if (!view.composing) onLook();
        if (of !== view.state) [of, seen] = [view.state, forMenu(view.state)];
        return seen;
      },
    },
    // It asks for the place of the cursor only, which may be another one in the line it sees.
    coordsAtPos: { value: (_pos: number, side?: number) => view.coordsAtPos(view.state.selection.to, side) },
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
      /** Something has changed that the menu has not looked at yet: it does so a little later, and not during a conversion. */
      let behind = false;
      const seen = seenByMenu(view, () => { behind = false; });
      const isOpen = (): boolean => Boolean(view.dom.parentElement?.querySelector('.milkdown-slash-menu[data-show="true"]'));
      // On the window, and before the menu's own listener, which is put there when the menu opens.
      const onKey = (e: KeyboardEvent): void => {
        if (!KEYS.includes(e.key) || !isOpen()) return;
        if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation();
        // Its items are not those for the line as it is now, and choosing one clears the line. Closed, it does not get the
        // key any more, and the note does.
        else if (e.key === 'Enter' && behind) ctx.get<{ hide(): void }, typeof API>(API).hide();
      };
      window.addEventListener('keydown', onKey, { capture: true });
      const menu = spec.view!(seen);
      // The word that is confirmed is in the note already: nothing changes any more that would have the menu look again.
      // ProseMirror has heard of the end before, as its listener is the older one.
      const onConverted = (): void => { if (behind) menu.update?.(seen, view.state); };
      view.dom.addEventListener('compositionend', onConverted);
      return {
        update: (_view: EditorView, before: EditorState) => {
          if (before.doc.eq(view.state.doc) && !isOpen()) return;
          behind = true;
          menu.update?.(seen, before);
        },
        destroy: () => {
          window.removeEventListener('keydown', onKey, { capture: true });
          view.dom.removeEventListener('compositionend', onConverted);
          menu.destroy?.();
        },
      };
    },
  });
}
