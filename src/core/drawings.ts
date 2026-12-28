// Which picture belongs to which drawing of konai-draw, and when the picture is made again.
// `asset/name.png` is made from `asset/konai/name.konai`; any other picture is only a picture.
import type { Drawing } from './api.ts';
import type { Key } from './i18n.ts';
import { whyNotName } from './paths.ts';

export const DRAWINGS = 'asset/konai';

/** The drawing a picture is made from; null when it is not a .png right in asset/. */
export function drawingOf(picture: string): string | null {
  const name = /^asset\/([^/\\]+)\.png$/.exec(picture)?.[1];
  return name === undefined ? null : `${DRAWINGS}/${name}.konai`;
}

/** The picture of a drawing; null when it is not a .konai right in asset/konai/. */
export function pictureOf(drawing: string): string | null {
  const name = /^asset\/konai\/([^/\\]+)\.konai$/.exec(drawing)?.[1];
  return name === undefined ? null : `asset/${name}.png`;
}

const withoutEnding = (typed: string): string => typed.trim().replace(/\.(konai|png)$/i, '');

/** Why what was typed cannot be the name of a drawing, or null. */
export function whyNotDrawing(typed: string): ReturnType<typeof whyNotName> {
  const name = withoutEnding(typed);
  // As Linux counts, on every computer: the folder may be used on another one. `.konai` is the longer of the two endings.
  return whyNotName(name, '') ?? whyNotName(`${name}.konai`, '');
}

/** The name without an extension, from what was typed; null when it cannot be used. */
export function drawingName(typed: string): string | null {
  return whyNotDrawing(typed) === null ? withoutEnding(typed) : null;
}

/** A new drawing, written as konai-draw writes one. */
export const EMPTY_DRAWING = JSON.stringify({
  type: 'konai-draw',
  version: 2,
  elements: [],
  appState: { viewBackgroundColor: '#ffffff', zoom: 1, scrollX: 0, scrollY: 0 },
  files: {},
}, null, 2);

export type DrawingContent = { kind: 'drawn'; content: string } | { kind: 'empty' } | { kind: 'notDrawing' };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Only what of a drawing makes its picture: without the zoom and the scroll, and written anew, so that spaces, line ends
 * and a byte order mark do not show. Its SHA-256, taken in main, is the drawing's hash.
 */
export function drawingContent(text: string): DrawingContent {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return { kind: 'notDrawing' };
  }
  if (!isObject(data) || data['type'] !== 'konai-draw' || !Array.isArray(data['elements'])) return { kind: 'notDrawing' };
  // konai-draw makes no picture of nothing.
  if (data['elements'].length === 0) return { kind: 'empty' };
  const appState = data['appState'];
  if (isObject(appState)) {
    const { zoom: _zoom, scrollX: _x, scrollY: _y, ...seen } = appState;
    data['appState'] = seen;
  }
  try {
    return { kind: 'drawn', content: JSON.stringify(data) };
  } catch {
    // Nested so deep that it can be read but not written.
    return { kind: 'notDrawing' };
  }
}

/**
 * Whether to make the picture. drawing is the hash of the drawing as it is; picture is null when there is no PNG, and
 * else what its mark says. live: while note was running, the drawing changed and the PNG did not.
 */
export function mustMake(drawing: string, picture: { mark: string | null } | null, live: boolean): boolean {
  if (picture === null) return true;
  // A PNG with no mark may be a person's own: only a change to its drawing replaces it.
  return picture.mark === null ? live : picture.mark !== drawing;
}

/** The drawing of a picture. platform is navigator.platform: Windows finds a file by its name in other capitals, too. */
export function drawingWith(all: Drawing[], picture: string, platform: string): Drawing | undefined {
  const nameOf = (path: string): string => (platform.startsWith('Win') ? path.toLowerCase() : path);
  return all.find((one) => nameOf(one.picture) === nameOf(picture));
}

/** What a note says in the place of a picture; null: the picture is shown. isThere: whether its file can be. */
export function saidInstead(drawing: Drawing | undefined, isThere: boolean): Key | null {
  // The picture of what was drawn there once is not that of the drawing any more.
  if (drawing?.state === 'empty') return 'imageNotDrawn';
  if (isThere) return null;
  if (!drawing) return 'imageNotFound';
  if (drawing.state === 'notDrawing') return 'imageNotDrawing';
  return drawing.making ? 'imageMaking' : 'imageNotYet';
}
