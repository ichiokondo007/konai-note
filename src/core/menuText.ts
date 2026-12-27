/**
 * What the block menu is given for the line that the cursor is at the end of: a full-width `／` counts as `/`, letters and
 * digits of the other width as the ordinary ones, and a word and a number are apart as in the names of the items
 * (「見出し 1」). null when the line does not begin with a slash.
 */
export function menuText(line: string): string | null {
  if (!/^[/／]/.test(line)) return null;
  return `/${line.slice(1).normalize('NFKC').replace(/\s+/g, ' ').replace(/(\p{L})(?=\d)/gu, '$1 ')}`;
}
