// The files in what is pasted or dropped.

/** Whether this is dragged from a preview: a picture there comes with a file of it, too, but is not meant as one. */
export function isFromPreview(data: DataTransfer): boolean {
  return data.getData('text/html').includes('data-pm-slice');
}

/**
 * The files to be taken as such; none when what was copied is a text of which the program gives a picture as well
 * (a table of a spreadsheet: it has both a formatted and a plain text).
 */
export function filesOf(data: DataTransfer | null): File[] {
  if (!data || (data.getData('text/html') && data.getData('text/plain'))) return [];
  return [...data.files];
}
