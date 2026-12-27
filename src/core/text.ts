// What a Markdown file has round its text: a byte order mark, the kind of line ending, and front matter. The
// editor gets the text without them (LF only), and they are put back when the file is written.

export interface Wrapped {
  bom: boolean;
  eol: '\n' | '\r\n';
  /** From `---` to `---` with the line ending after it, in LF; '' when the file has none. */
  frontMatter: string;
  body: string;
}

const BOM = '\uFEFF';
/** The start of a line of YAML that gives something a name: `title:`, `"a b": 1`. */
const YAML_KEY = /(?:[\p{L}\p{N}_][\p{L}\p{N}_.-]*|"[^"\n]*"|'[^'\n]*')[ \t]*:(?=[ \t\n])/u;
/** Lines before the first key: a comment, then any number of comments and blank lines. */
const YAML_COMMENTS = /(?:[ \t]*#[^\n]*\n(?:[ \t]*(?:#[^\n]*)?\n)*)?/;
/**
 * A text may also begin with a rule. What is taken for front matter is not in the preview, so when in doubt it is a
 * rule: when no key comes first between the two `---`, or a blank line comes right after the first one, as after a rule.
 */
const FRONT_MATTER = new RegExp(`^---[ \\t]*\\n${YAML_COMMENTS.source}${YAML_KEY.source}[^]*?\\n---[ \\t]*(?:\\n|$)`, 'u');

/** Cuts a text (LF, no byte order mark) after its front matter. */
export function splitFrontMatter(text: string): Pick<Wrapped, 'frontMatter' | 'body'> {
  const frontMatter = FRONT_MATTER.exec(text)?.[0] ?? '';
  return { frontMatter, body: text.slice(frontMatter.length) };
}

/** Takes the byte order mark and the front matter off, and makes every line ending LF. */
export function unwrap(fileText: string): Wrapped {
  const bom = fileText.startsWith(BOM);
  const raw = bom ? fileText.slice(BOM.length) : fileText;
  const crlf = raw.split('\r\n').length - 1;
  const lf = raw.split('\n').length - 1 - crlf;
  const text = raw.replaceAll('\r\n', '\n');
  return { bom, eol: crlf > lf ? '\r\n' : '\n', ...splitFrontMatter(text) };
}

/** The reverse of unwrap, with another body: the file's text as it is to be written. */
export function wrap(w: Omit<Wrapped, 'body'>, body: string): string {
  const text = w.frontMatter + body;
  return (w.bom ? BOM : '') + (w.eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text);
}

/**
 * The file's text for an edited text (LF, no byte order mark, front matter in it). fileText is the file before the
 * edit. The lines before the first and after the last one that changed keep the line ending they have there; those in
 * between get the file's main one.
 */
export function rewrap({ bom, eol }: Pick<Wrapped, 'bom' | 'eol'>, fileText: string, text: string): string {
  const raw = fileText.startsWith(BOM) ? fileText.slice(BOM.length) : fileText;
  const mixed = eol === '\n' ? raw.includes('\r\n') : /(?:^|[^\r])\n/.test(raw);
  if (!mixed) return wrap({ bom, eol, frontMatter: '' }, text);
  // The last one of each is what stands after the last line ending.
  const old = raw.split('\n');
  const lines = text.split('\n');
  const crlf = (i: number): boolean => i < old.length - 1 && old[i]!.endsWith('\r');
  const same = (i: number, j: number): boolean => (crlf(i) ? old[i]!.slice(0, -1) : old[i]) === lines[j];
  const shorter = Math.min(old.length, lines.length);
  let before = 0;
  while (before < shorter && same(before, before)) before++;
  const shift = old.length - lines.length;
  let after = 0;
  while (after < shorter - before && same(old.length - 1 - after, lines.length - 1 - after)) after++;
  const parts = lines.map((line, j) => {
    if (j === lines.length - 1) return line;
    const i = j < before ? j : j >= lines.length - after ? j + shift : -1;
    // A line that was the last one had no ending.
    if (i < 0 || i >= old.length - 1) return line + eol;
    return line + (crlf(i) ? '\r\n' : '\n');
  });
  return (bom ? BOM : '') + parts.join('');
}
