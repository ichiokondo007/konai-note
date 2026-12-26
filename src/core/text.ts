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
// A blank line after the opening `---` means it is a rule, not front matter.
const FRONT_MATTER = /^---[ \t]*\n(?![ \t]*\n)(?:[^]*?\n)?---[ \t]*(?:\n|$)/;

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
