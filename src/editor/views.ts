// The panes of a note, and going from one view to another: the preview, the source, or both side by side. The file
// (noteFile.ts) and the saving (noteSaving.ts) are not known here: what goes in and out is the content, which is the
// file's text without its byte order mark, and with LF.
import type { View } from '../core/api.ts';
import type { Key } from '../core/i18n.ts';
import type { CrepeLabels } from '../core/labels.ts';
import { splitFrontMatter } from '../core/text.ts';
import { renewWait, slowPreview } from '../core/view.ts';
import { isFromPreview } from './files.ts';
import { createFindBar } from './findBar.ts';
import { createFrontMatterLine } from './frontMatterLine.ts';
import type { Images } from './images.ts';
import { createDrawingInsert, type DrawingInsertHost } from './insertDrawing.ts';
import { painted } from './painted.ts';
import { createPane, type EditorPane } from './preview.ts';
import { createSource, scrollRatio, scrollTo, type SourcePane } from './source.ts';
import { noticeView } from './viewers.ts';

export interface Views {
  /** All panes are in it, and nothing else. */
  readonly root: HTMLElement;
  readonly view: View;
  /** The one that is typed in. */
  readonly pane: EditorPane | SourcePane;
  /** What is in that pane: to the letter what was shown last, as long as nothing is edited. */
  content(): string;
  /** How long the page was stopped the last time the content had to be made (ms). */
  readonly cost: number;
  /**
   * Shows content in a view. Making a preview takes time, and the old pane takes what is typed until it is there.
   * Before a pane goes, `still` says whether it is still to be shown. When not, all stays as it was, and false is given.
   */
  show(view: View, content: string, still: () => boolean): Promise<boolean>;
  /** The language is another one: what is there is made again where it has to be, with content in it. As show. */
  relabel(content: string, still: () => boolean): Promise<boolean>;
  /** Opens the search of the view. */
  find(): void;
  destroy(): Promise<void>;
}

export interface ViewsHost extends Pick<DrawingInsertHost, 'drawings' | 'say' | 'path'> {
  /** The texts in the preview. */
  labels(): CrepeLabels;
  /** Something was typed. */
  onChange(): void;
  /** Whether a conversion of Japanese input is going on. */
  composing(): boolean;
  /** Files were dropped on the right side, where nothing is typed. */
  onDropBeside(): void;
  /** The front matter is to be seen, which only the source shows. */
  onFrontMatter(): void;
  /** A preview that takes long is being made, or is there. Not told of the first view. */
  onMaking(making: boolean): void;
}

interface Preview {
  pane: EditorPane;
  /** The content it was made of. */
  content: string;
  /** The Markdown the pane gave for it, before anything was typed. '' side by side, where it is not asked. */
  first: string;
  /** Not in the pane: it stands before its Markdown. */
  frontMatter: string;
  /** Takes it out of `loading`, where it was made out of sight. */
  uncover(): void;
  destroy(): Promise<void>;
}

/** root is an empty element for the panes; the pictures shown there are those of images. */
export async function createViews(
  host: HTMLElement, root: HTMLElement, first: { view: View; content: string }, images: Images, on: ViewsHost,
): Promise<Views> {
  root.className = 'note-views';
  const scroller = document.createElement('div');
  scroller.className = 'note-scroll';
  root.append(scroller);
  // The find bar lies over the panes, but is not in root: a conversion in it is none in the note.
  const body = document.createElement('div');
  body.className = 'note-body';
  body.append(root);
  const frontMatterLine = createFrontMatterLine(on.say, on.onFrontMatter);
  host.append(frontMatterLine.element, body);
  const findBar = createFindBar(host, body, scroller, () => preview?.pane ?? null, on.say);
  const newDrawing = createDrawingInsert(body, {
    drawings: on.drawings,
    say: on.say,
    pane: () => (view === 'preview' && !gone ? preview?.pane ?? null : null),
    composing: on.composing,
    path: on.path,
    whileComing: images.whileComing,
  });

  let view = first.view;
  /** null when the view has none; side by side, until the first one is made. */
  let preview: Preview | null = null;
  let source: SourcePane | null = null;
  /** The content, until something is typed. */
  let made: string | null = null;
  let cost = 0;
  let gone = false;
  /** The first view is there. */
  let opened = false;
  let making = 0;

  async function makePreview(content: string): Promise<Preview> {
    const { frontMatter, body } = splitFrontMatter(content);
    images.forget();
    const loading = document.createElement('div');
    loading.className = 'loading';
    scroller.append(loading);
    try {
      const pane = await createPane(loading, body, { labels: on.labels(), domUrl: images.domUrl, pressPicture: images.press, addPictures: images.add, onNewDrawing: newDrawing.begin });
      return {
        pane, content, frontMatter, first: '',
        uncover: () => { loading.className = ''; },
        // An editor that cannot be taken down must not keep what comes next from being shown.
        destroy: async () => {
          loading.className = 'loading';
          await pane.destroy().catch((cause: unknown) => console.error(cause));
          loading.remove();
        },
      };
    } catch (cause) {
      loading.remove();
      throw cause;
    }
  }

  /**
   * makePreview, saying first that it is at work when it will take long: the page stands still then. null when it is
   * not to be made any more by the time that is on the screen: what was typed meanwhile must be saved before.
   */
  async function makeSaying(content: string, still: () => boolean): Promise<Preview | null> {
    if (!opened || !slowPreview(content.length)) return makePreview(content);
    making++;
    on.onMaking(true);
    try {
      await painted();
      return still() ? await makePreview(content) : null;
    } finally {
      if (--making === 0) on.onMaking(false);
    }
  }

  function changed(): void {
    made = null;
    on.onChange();
  }

  /** Makes what `make` gives, and notes how long the page was stopped by it. */
  function timed(make: () => string): string {
    const start = performance.now();
    const text = make();
    cost = performance.now() - start;
    return text;
  }

  function content(): string {
    made ??= timed(() => {
      if (source) return source.getText();
      const { pane, frontMatter, first, content: loaded } = preview!;
      const now = pane.getMarkdown();
      return now === first ? loaded : frontMatter + now;
    });
    return made;
  }

  /** Puts it on the screen in the place of the one that is there. */
  function place(next: Preview): void {
    const old = preview;
    preview = next;
    next.uncover();
    showFrontMatterLine();
    void old?.destroy();
  }

  function showFrontMatterLine(): void {
    // Side by side, it is seen on the left.
    frontMatterLine.show(view === 'preview' && preview !== null && preview.frontMatter !== '');
  }

  function dropPreview(): void {
    void preview?.destroy();
    preview = null;
  }

  // --- Side by side: the right is made anew from the left ---
  let timer = 0;
  let renewing = false;
  /** What is on the right has another language. */
  let outdated = false;
  /** Over the right side: it could not be made, and what is under it, if anything, is an older one. */
  let failure: HTMLElement | null = null;
  /** How long the last preview took to make. */
  let took = 0;

  function showFailure(failed: boolean): void {
    failure?.remove();
    failure = failed ? noticeView(on.say('viewFailed')) : null;
    if (failure) scroller.prepend(failure);
  }

  function renewSoon(): void {
    clearTimeout(timer);
    timer = window.setTimeout(() => void renewRight(), renewWait(took));
  }

  async function renewRight(): Promise<void> {
    // One at a time: when it is there, it is seen whether there is something newer.
    if (renewing || view !== 'split') return;
    // What is being converted is not the text yet, and must not wait for the preview.
    if (on.composing()) return renewSoon();
    const shown = content();
    renewing = true;
    outdated = false;
    try {
      const start = performance.now();
      const next = await (preview ? makePreview(shown) : makeSaying(shown, () => !gone && view === 'split'));
      if (!next) return;
      took = performance.now() - start;
      if (gone || view !== 'split') return void next.destroy();
      next.pane.setReadonly(true);
      images.named(next.pane.root);
      const { scrollTop } = scroller;
      showFailure(false);
      place(next);
      scroller.scrollTop = scrollTop;
      scrollAlong();
    } catch (cause) {
      console.error(cause);
      if (!gone && view === 'split') showFailure(true);
    } finally {
      renewing = false;
    }
    if (!gone && view === 'split' && (outdated || content() !== shown)) renewSoon();
  }

  // Side by side, the right side takes no files; it says so. Without the first, there would be no drop at all.
  scroller.addEventListener('dragover', (e) => { if (view === 'split' && e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  scroller.addEventListener('drop', (e) => {
    if (view !== 'split' || !e.dataTransfer?.files.length) return;
    e.preventDefault();
    if (!isFromPreview(e.dataTransfer)) on.onDropBeside();
  });

  function scrollAlong(): void {
    const ratio = source && scrollRatio(source.scroller);
    if (view === 'split' && ratio !== null) scrollTo(scroller, ratio);
  }

  // --- Going to a view ---
  function makeSource(text: string): SourcePane {
    const pane = createSource(root, text, { say: on.say, addPictures: images.add });
    // The left one.
    root.prepend(pane.root);
    pane.onChange(() => {
      changed();
      if (view === 'split') renewSoon();
    });
    pane.onScroll(scrollAlong);
    return pane;
  }

  function dropSource(): void {
    source?.destroy();
    source = null;
  }

  /** isSame: only the language is another one. */
  async function show(next: View, text: string, still: () => boolean, isSame = false): Promise<boolean> {
    if (next === 'preview') {
      const coming = await makeSaying(text, still);
      if (!coming) return false;
      if (!still()) {
        await coming.destroy();
        return false;
      }
      const { pane } = coming;
      coming.first = timed(() => pane.getMarkdown());
      pane.onChange(() => { if (preview?.pane === pane) changed(); });
      if (!isSame) newDrawing.close();
      if (view === 'preview' && preview) {
        // Another text in the same view: as near to the old place as can be.
        const { scrollTop } = scroller;
        const hadFocus = preview.pane.root.contains(document.activeElement);
        if (isSame) pane.setCursorAsIn(preview.pane);
        else pane.setCursor(preview.pane.cursor());
        newDrawing.moveTo(pane);
        place(coming);
        if (hadFocus) pane.focus();
        scroller.scrollTop = scrollTop;
      } else {
        const ratio = source && scrollRatio(source.scroller);
        place(coming);
        dropSource();
        setView('preview');
        if (ratio !== null) scrollTo(scroller, ratio);
        // What is typed next goes in where the person looks.
        if (scroller.scrollTop > 0) pane.setCursorAtHeight(scroller.getBoundingClientRect().top + 40);
      }
      made = text;
      return true;
    }
    // A picture that is on its way would go with the preview.
    if (!still()) return false;
    newDrawing.close();
    const ratio = source ? null : scrollRatio(scroller);
    if (!source || next === 'source') dropPreview();
    setView(next);
    if (source) source.setText(text);
    else {
      findBar.close();
      cost = 0;
      source = makeSource(text);
      if (ratio) source.goTo(ratio);
    }
    made = text;
    if (next === 'split') void renewRight();
    return true;
  }

  function setView(next: View): void {
    view = next;
    showFailure(false);
    // Which panes are seen is in the CSS.
    root.dataset.view = next;
    showFrontMatterLine();
  }

  async function relabel(text: string, still: () => boolean): Promise<boolean> {
    findBar.relabel();
    frontMatterLine.relabel();
    newDrawing.relabel();
    if (view === 'preview') return show('preview', text, still, true);
    source!.relabel();
    if (view === 'split') {
      outdated = true;
      void renewRight();
    }
    return true;
  }

  setView(first.view);
  await show(first.view, first.content, () => true);
  opened = true;

  return {
    root,
    get view() { return view; },
    get pane() { return source ?? preview!.pane; },
    content,
    get cost() { return cost; },
    show: (next, text, still) => show(next, text, still),
    relabel,
    find: () => {
      if (source) source.openSearch();
      else findBar.open();
    },
    destroy: async () => {
      gone = true;
      clearTimeout(timer);
      findBar.close();
      newDrawing.close();
      dropSource();
      await preview?.destroy();
    },
  };
}
