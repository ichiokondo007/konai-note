// Paragraphs with nothing in them are not in the file.
//
// Milkdown writes every one of them as a `<br />` line. Here they are only room to type in: they write nothing, and
// what is round them stays as it was. Two kinds are still written: one that the file itself has (a `<br />` line, or
// only `&#x20;`), as leaving it out would change what no one has touched; and the first one of a list item, which
// stands for the item.
import type { Node } from '@milkdown/kit/prose/model';
import { docSchema, paragraphSchema } from '@milkdown/kit/preset/commonmark';
import { extendListItemSchemaForTask } from '@milkdown/kit/preset/gfm';
import { isHistoryTransaction } from '@milkdown/kit/prose/history';
import { Plugin, type Transaction } from '@milkdown/kit/prose/state';
import { ReplaceStep } from '@milkdown/kit/prose/transform';
import type { MarkdownNode } from '@milkdown/kit/transformer';
import { $prose } from '@milkdown/kit/utils';

/** The attribute of a paragraph that came with nothing in it from Markdown. */
const IN_FILE = 'inFile';

/** What Markdown takes for a blank line. A no-break or a full-width space is a letter like any other. */
const BLANK = /^[ \t\r\n]*$/;

function isBlank(node: Node): boolean {
  return node.children.every((child) => child.type.name === 'hardbreak'
    || (child.isText && BLANK.test(child.text!) && !child.marks.some(({ type }) => type.name === 'inlineCode' || type.name === 'link')));
}

/** The same for what was read from Markdown, also when it is bold or a link: all of that stays as it is there. */
function readsBlank(node: MarkdownNode): boolean {
  if (node.children) return node.children.every(readsBlank);
  return node.type === 'break' || (node.type === 'text' && BLANK.test(String(node.value)));
}

/** It writes nothing, unless it is the first one of a list item. */
export function isUnwritten(node: Node): boolean {
  return node.type.name === 'paragraph' && !node.attrs[IN_FILE] && isBlank(node);
}

/** Whether two documents differ at most in paragraphs that are not written. */
export function sameInFile(a: Node, b: Node): boolean {
  if (a === b) return true;
  // A cell writes its paragraph in its own way.
  if (a.isTextblock || a.isLeaf || a.type.spec.tableRole) return a.eq(b);
  if (!a.sameMarkup(b)) return false;
  const written = (node: Node): Node[] => node.children.filter((child, i) => !isUnwritten(child) || (i === 0 && node.type.name === 'list_item'));
  const [left, right] = [written(a), written(b)];
  return left.length === right.length && left.every((child, i) => sameInFile(child, right[i]!));
}

const paragraph = paragraphSchema.extendSchema((prev) => (ctx) => {
  const schema = prev(ctx);
  return {
    ...schema,
    attrs: { ...schema.attrs, [IN_FILE]: { default: false, validate: 'boolean' } },
    parseMarkdown: {
      ...schema.parseMarkdown,
      runner: (state, node, type) => {
        state.openNode(type, { [IN_FILE]: readsBlank(node) });
        if (node.children) state.next(node.children);
        else state.addText(String(node.value ?? ''));
        state.closeNode();
      },
    },
    toMarkdown: {
      ...schema.toMarkdown,
      runner: (state, node) => { if (!isUnwritten(node)) schema.toMarkdown.runner(state, node); },
    },
  };
});

const listItem = extendListItemSchemaForTask.extendSchema((prev) => (ctx) => {
  const schema = prev(ctx);
  return {
    ...schema,
    toMarkdown: {
      ...schema.toMarkdown,
      runner: (state, node) => {
        const first = node.firstChild;
        const item = first && isUnwritten(first)
          ? node.copy(node.content.replaceChild(0, first.type.create({ ...first.attrs, [IN_FILE]: true }, first.content)))
          : node;
        schema.toMarkdown.runner(state, item);
      },
    },
  };
});

/** Milkdown's own leaves out the last paragraph when it is empty, also one that the file has. */
const doc = docSchema.extendSchema((prev) => (ctx) => {
  const schema = prev(ctx);
  return { ...schema, toMarkdown: { ...schema.toMarkdown, runner: (state, node) => { state.injectRoot('root', node.content); } } };
});

/**
 * Cut in two (Enter), a paragraph gives both halves its attributes. The file has the empty one only once: when there
 * was nothing in it, the first half stays that one, and when something has been typed in it, neither is.
 */
const oneMark = $prose(() => new Plugin({
  appendTransaction: (transactions, _before, state) => {
    // What is undone or redone comes back as it was.
    if (transactions.some(isHistoryTransaction)) return null;
    let tr: Transaction | null = null;
    transactions.forEach((transaction, t) => transaction.steps.forEach((step, s) => {
      if (!(step instanceof ReplaceStep)) return;
      const { from, to, slice: { openStart, openEnd, size } } = step;
      // A cut puts in the ends and the starts of what it cuts, and nothing else.
      if (from !== to || openStart === 0 || openStart !== openEnd || size !== 2 * openStart) return;
      const now = (at: number, side: 1 | -1): number => transactions.slice(t + 1).reduce((p, { mapping }) => mapping.map(p, side), transaction.mapping.slice(s + 1).map(at, side));
      const halves = [state.doc.resolve(now(from, -1)), state.doc.resolve(now(from + size, 1))];
      if (!halves.every(({ parent }) => parent.attrs[IN_FILE] === true)) return;
      const wasBlank = halves.every(({ parent }) => isBlank(parent));
      tr ??= state.tr;
      for (const half of wasBlank ? halves.slice(1) : halves) tr.setNodeAttribute(half.before(), IN_FILE, false);
    }));
    return tr;
  },
}));

/** Must come after Crepe's own nodes, which these take the place of. */
export const emptyParagraphs = [doc, paragraph, listItem, oneMark].flat();
