// The preview that is edited in place: makes and destroys the editor part (Milkdown Crepe).
import { Crepe } from '@milkdown/crepe';
import { commandsCtx, editorViewCtx } from '@milkdown/kit/core';
import { clearTextInCurrentBlockCommand } from '@milkdown/kit/preset/commonmark';
import { redo, undo } from '@milkdown/kit/prose/history';
import { NodeSelection, TextSelection } from '@milkdown/kit/prose/state';
import type { EditorView } from '@milkdown/kit/prose/view';
import type { CrepeLabels } from '../core/labels.ts';
import { codeTheme } from './codeTheme.ts';
import { emptyParagraphs, isUnwritten, sameInFile, samePlace } from './emptyParagraphs.ts';
import { fullWidthSlash } from './fullWidthSlash.ts';
import { keepDefinitions } from './keepDefinitions.ts';
import { outsideKeys } from './outsideKeys.ts';
import { addPicturesWith, holdPlace, type AddPictures, type HeldPlace } from './previewFiles.ts';
import { tableTab } from './tableTab.ts';
import { undoCursor } from './undoCursor.ts';

export interface EditorPane {
  getMarkdown(): string;
  setReadonly(value: boolean): void;
  /** Called at once at every change of what is written, also one the editor makes itself: compare getMarkdown(). */
  onChange(cb: () => void): void;
  undo(): void;
  redo(): void;
  focus(): void;
  /** Where the cursor is in the document. */
  cursor(): number;
  /** Puts it there, or at the nearest place that can have it. */
  setCursor(at: number): void;
  /** Puts it in the text that is at this height of the window; leaves it where it is when nothing is there. */
  setCursorAtHeight(y: number): void;
  /** Puts the cursor where it is in other, which has the same text but for the empty paragraphs that are not in the file. */
  setCursorAsIn(other: EditorPane): void;
  /** See holdPlace. Only with addPictures. */
  hold(): HeldPlace;
  /** The place that was held in another pane with the same text, in this one. */
  takeOver(held: HeldPlace): HeldPlace;
  readonly root: HTMLElement;
  destroy(): Promise<void>;
}

export interface PaneOptions {
  labels: CrepeLabels;
  /** The URL that shows a picture, for what the Markdown has. */
  domUrl?: (src: string) => string;
  /** Enter was pressed on this picture: when it is one to load, loads it, and gives whether it is there then. */
  pressPicture?: (src: string) => Promise<boolean> | null;
  /** Files were pasted, dropped or chosen: gives the pictures to put in for them. */
  addPictures?: AddPictures;
  /** A new drawing is wanted where the cursor is. Without this, the menu does not have it. */
  onNewDrawing?: () => void;
}

/** Two boxes with a line from one to the other. */
const DRAWING_ICON = `
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
    <path d="M3 4H12V10H8.5V16H12V14H21V20H12V18H6.5V10H3V4ZM5 6V8H10V6H5ZM14 16V18H19V16H14Z" />
  </svg>
`;

/**
 * The `/` menu leaves a new rule selected, and the next letter would take its place: the cursor goes on in an empty
 * paragraph after it.
 */
function goOnAfterRule(view: EditorView): void {
  const { selection, doc, schema, tr } = view.state;
  if (!(selection instanceof NodeSelection)) return;
  const next = doc.nodeAt(selection.to);
  if (!next || !isUnwritten(next)) tr.insert(selection.to, schema.nodes.paragraph!.create());
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, selection.to + 1)).scrollIntoView());
}

const views = new WeakMap<EditorPane, EditorView>();

/** The ProseMirror view inside a pane, for what the pane itself does not offer (the smoke test types with it). */
export function viewOf(pane: EditorPane): EditorView {
  const view = views.get(pane);
  if (!view) throw new Error('not a pane of createPane');
  return view;
}

/**
 * Makes a new Crepe inside host. markdown is the body that unwrap gives. To show other content, destroy the pane
 * and make a new one: the text a block was loaded with is kept from here.
 */
export async function createPane(host: HTMLElement, markdown: string, options: PaneOptions): Promise<EditorPane> {
  const root = document.createElement('div');
  root.className = 'pane';
  host.append(root);
  const crepe = new Crepe({
    root,
    defaultValue: markdown,
    preserveSource: true,
    locale: options.labels,
    features: {
      [Crepe.Feature.Latex]: false,
      [Crepe.Feature.TopBar]: false,
      [Crepe.Feature.AI]: false,
      [Crepe.Feature.Mdx]: false,
      // unwrap has taken the front matter off: a `---` that is left is a rule, and a second one must not be made.
      [Crepe.Feature.Frontmatter]: false,
    },
    featureConfigs: {
      [Crepe.Feature.CodeMirror]: { theme: codeTheme },
      [Crepe.Feature.BlockEdit]: {
        buildMenu: (menu) => {
          const rule = menu.getGroup('text').group.items.find(({ key }) => key === 'divider');
          const insert = rule?.onRun;
          if (insert) rule.onRun = (ctx) => {
            insert(ctx);
            goOnAfterRule(ctx.get(editorViewCtx));
          };
          if (options.onNewDrawing) menu.getGroup('advanced').addItem('drawing', {
            label: options.labels['slashMenu.drawing'],
            icon: DRAWING_ICON,
            onRun: (ctx) => {
              ctx.get(commandsCtx).call(clearTextInCurrentBlockCommand.key);
              options.onNewDrawing!();
            },
          });
        },
      },
      // A press puts the cursor in the cell. By itself Crepe selects the cell first, and what is typed takes its place.
      [Crepe.Feature.Table]: { selectCellOnClick: false },
      [Crepe.Feature.ImageBlock]: {
        proxyDomURL: options.domUrl,
        // The button of an empty picture. '' leaves it empty.
        onUpload: options.addPictures && (async (file) => (await options.addPictures!([file]))[0]?.link ?? ''),
      },
    },
  });
  if (options.addPictures) addPicturesWith(crepe, options.addPictures);
  if (options.pressPicture) crepe.editor.use(outsideKeys(options.pressPicture));
  crepe.editor.config(fullWidthSlash);
  crepe.editor.use(keepDefinitions).use(emptyParagraphs).use(undoCursor).use(tableTab);
  try {
    await crepe.create();
  } catch (error) {
    root.remove();
    throw error;
  }
  const view = crepe.editor.action((ctx) => ctx.get(editorViewCtx));
  const pane: EditorPane = {
    root,
    getMarkdown: () => crepe.getMarkdown(),
    setReadonly: (value) => { crepe.setReadonly(value); },
    onChange: (cb) => {
      crepe.on((listener) => listener.stateUpdated((_ctx, state, before) => { if (!sameInFile(state.doc, before.doc)) cb(); }));
    },
    undo: () => { undo(view.state, view.dispatch); },
    redo: () => { redo(view.state, view.dispatch); },
    focus: () => view.focus(),
    cursor: () => view.state.selection.head,
    setCursor: (at) => {
      const { doc, tr } = view.state;
      view.dispatch(tr.setSelection(TextSelection.near(doc.resolve(Math.min(at, doc.content.size)))));
    },
    setCursorAtHeight: (y) => {
      const left = view.dom.getBoundingClientRect().left + parseFloat(getComputedStyle(view.dom).paddingLeft) + 1;
      const found = view.posAtCoords({ left, top: y });
      if (found) pane.setCursor(found.pos);
    },
    setCursorAsIn: (other) => { pane.setCursor(samePlace(views.get(other)!.state.doc, other.cursor(), view.state.doc)); },
    hold: () => holdPlace(view),
    takeOver: (held) => held.moveTo(view),
    destroy: async () => {
      await crepe.destroy();
      root.remove();
    },
  };
  views.set(pane, view);
  return pane;
}
