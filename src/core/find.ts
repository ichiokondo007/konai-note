// Finding a text in a note.

/** Where each match starts. Upper and lower case are the same; full and half width are not. Matches do not overlap. */
export function findAll(text: string, query: string): number[] {
  if (query === '') return [];
  // Not by making both lower case: a few letters get longer by that, and the places would be off.
  const pattern = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu');
  return Array.from(text.matchAll(pattern), (match) => match.index);
}
