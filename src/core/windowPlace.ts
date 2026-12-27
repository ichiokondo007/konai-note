// Where the window is, from one start to the next. Only the decision: main/window.ts asks the screens and the window.

/** In the pixels Electron counts in. The corner may be negative: a screen left of the first one, or above it. */
export interface Rect { x: number; y: number; width: number; height: number }

/** The window as it was left. x and y are null where the OS does not tell them. When maximized, the rest is what it goes back to. */
export interface WindowPlace { x: number | null; y: number | null; width: number; height: number; maximized: boolean }

export const SMALLEST = { width: 640, height: 480 };
/** As it is before the person has chosen anything. */
const USUAL = { width: 1280, height: 800 };
/** The top of the window, by which it is taken hold of. */
const HANDLE = 32;

/** Whatever comes from the settings; null when it is no place. */
export function checkPlace(value: unknown): WindowPlace | null {
  if (typeof value !== 'object' || value === null) return null;
  const { x, y, width, height, maximized } = value as { [K in keyof WindowPlace]?: unknown };
  // What no screen has would be an error in Electron.
  const isNumber = (v: unknown): v is number => typeof v === 'number' && Math.abs(v) <= 1e6;
  if (!isNumber(width) || !isNumber(height) || width <= 0 || height <= 0) return null;
  const corner = isNumber(x) && isNumber(y) ? { x: Math.round(x), y: Math.round(y) } : { x: null, y: null };
  return { ...corner, width: Math.round(width), height: Math.round(height), maximized: maximized === true };
}

/** How much of a is in b, in square pixels. */
function shared(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/** How far the middles are from each other (squared). */
function distance(a: Rect, b: Rect): number {
  return (a.x + a.width / 2 - b.x - b.width / 2) ** 2 + (a.y + a.height / 2 - b.y - b.height / 2) ** 2;
}

/** At least half of rect is on the screens, which do not overlap. */
const halfSeen = (rect: Rect, areas: readonly Rect[]): boolean => areas.reduce((sum, area) => sum + shared(rect, area), 0) * 2 >= rect.width * rect.height;

/**
 * Where to open the window. areas are the screens there are now, without their task bars, the main one first. Without x
 * and y, the OS chooses the place. It is never larger than its screen, unless that is smaller than the window can be.
 */
export function openingPlace(saved: WindowPlace | null, areas: readonly Rect[]): Partial<Rect> & { width: number; height: number } {
  const { x, y, width, height } = saved ?? { x: null, y: null, ...USUAL };
  const fitting = (area: Rect | undefined) => ({
    width: Math.max(SMALLEST.width, Math.min(width, area?.width ?? width)),
    height: Math.max(SMALLEST.height, Math.min(height, area?.height ?? height)),
  });
  if (x === null || y === null || areas.length === 0) {
    // Which screen it comes on is not known. A size the person has had is right for the largest of them.
    const largest = saved && [...areas].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return fitting(largest ?? areas[0]);
  }
  const was = { x, y, width, height };
  const area = [...areas].sort((a, b) => shared(was, b) - shared(was, a) || distance(was, a) - distance(was, b))[0]!;
  const size = fitting(area);
  // A place that is partly off the screen is one the person may have chosen, as long as it can be seen and taken hold of.
  const same = size.width === width && size.height === height;
  if (same && halfSeen(was, areas) && halfSeen({ ...was, height: HANDLE }, areas)) return was;
  const into = (at: number, length: number, from: number, room: number): number => Math.max(from, Math.min(at, from + room - length));
  return { x: into(x, size.width, area.x, area.width), y: into(y, size.height, area.y, area.height), ...size };
}

/** Whether the OS tells where a window is, and takes it: Wayland does not, and says 0, 0 of every one. */
export function tellsPlace(platform: string, ozone: string, sessionType: string | undefined): boolean {
  if (platform !== 'linux') return true;
  return (ozone || sessionType) !== 'wayland';
}
