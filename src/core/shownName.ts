// A name as a question shows it. A name on the disk may be anything, and one that breaks the line, turns the direction of
// the writing or pushes its ending out of sight would have the person say yes to something else.

/** The most letters that are shown, unless the ending alone is longer. */
const MOST = 80;

/**
 * What stays though a part of it cannot be seen: the emoji that are joined to one, the flags with letters in them, and the
 * form that is chosen for the one letter before (also of a kanji).
 */
const MEANT = String.raw`\p{RGI_Emoji}|[\p{L}\p{N}\p{P}\p{S}]\p{Variation_Selector}`;
/** Those after the fourth of one letter: many of them are drawn over the text beside it. */
const MARKS = String.raw`(?<=\p{M}{4})\p{M}+`;
const SPACES = String.raw`[\p{Zs}\u2800]{2,}`;
/** What has no look of its own (Cs: half a pair). */
const UNSEEN = String.raw`[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]`;
const PARTS = new RegExp(`(?<meant>${MEANT})|(?<marks>${MARKS})|(?<spaces>${SPACES})|${UNSEEN}`, 'gv');

const letters = new Intl.Segmenter('ja', { granularity: 'grapheme' });

/**
 * name (or a path) in one line: what cannot be seen as `<U+202E>`, spaces in a row as `<␣×3>`, the marks after the fourth
 * on one letter as `<◌×116>`, and the middle of a long one as `…`. Its ending always stays. No new name has a `<`
 * (validName).
 */
export function shownName(name: string): string {
  const seen = name.replace(PARTS, (part, ...rest) => {
    const { meant, marks, spaces } = rest.at(-1) as Record<string, string | undefined>;
    if (meant !== undefined) return part;
    if (marks !== undefined) return `<◌×${[...marks].length}>`;
    if (spaces !== undefined) return `<␣×${part.length}>`;
    return `<U+${part.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}>`;
  });
  const all = [...letters.segment(seen)].map(({ segment }) => segment);
  if (all.length <= MOST) return seen;
  const dot = all.lastIndexOf('.');
  const ending = dot > all.lastIndexOf('/') ? all.length - dot : 0;
  const end = Math.max(MOST / 2, ending);
  const start = Math.min(MOST / 2 - 1, all.length - end);
  return `${all.slice(0, start).join('')}${start + end < all.length ? '…' : ''}${all.slice(-end).join('')}`;
}
