// How wide the file list is, in px.

export const SIDE_WIDTH = 250;
export const LEAST = 160;
const GREATEST = 600;
/** What the text keeps beside it: enough for a line, and for the buttons over it. */
const TEXT = 380;
/** What a press of an arrow key does. */
export const STEP = 16;

/** The most it can have in a window of this width. */
export function greatest(windowWidth: number): number {
  return Math.max(LEAST, Math.min(GREATEST, windowWidth - TEXT));
}

export function sideWidth(wanted: number, windowWidth = Infinity): number {
  return Math.round(Math.max(LEAST, Math.min(wanted, greatest(windowWidth))));
}
