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
