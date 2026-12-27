// The window's place: opened where it was left, and remembered as it is moved.
import { app, screen, type BrowserWindow } from 'electron';
import { openingPlace, tellsPlace, type Rect, type WindowPlace } from '../core/windowPlace.ts';

/** From the last move to when it is remembered: a drag moves the window at every pixel. */
const SETTLED_MS = 500;

/** Where to make the window, by what was remembered. Only when the app is ready: before that no screen is known. */
export function placeFor(saved: WindowPlace | null): Partial<Rect> & { width: number; height: number } {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter(({ id }) => id !== primary.id);
  return openingPlace(saved, [primary, ...others].map(({ workArea }) => workArea));
}

/** Has remember called with each place the window is left at, and once more when it is about to close. */
export function rememberPlace(win: BrowserWindow, saved: WindowPlace | null, remember: (place: WindowPlace) => void): void {
  const told = tellsPlace(process.platform, app.commandLine.getSwitchValue('ozone-platform'), process.env.XDG_SESSION_TYPE);
  let maximized = saved?.maximized ?? false;
  let timer: NodeJS.Timeout | undefined;
  function now(): void {
    clearTimeout(timer);
    if (win.isDestroyed()) return;
    // One that is minimized says nothing of what it was before that.
    if (!win.isMinimized()) maximized = win.isMaximized();
    const { x, y, width, height } = win.getNormalBounds();
    remember({ ...(told ? { x, y } : { x: null, y: null }), width, height, maximized });
  }
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(now, SETTLED_MS);
  };
  // Each by itself: the types have no name for several.
  win.on('move', soon);
  win.on('resize', soon);
  win.on('maximize', soon);
  win.on('unmaximize', soon);
  win.on('close', now);
  win.on('closed', () => clearTimeout(timer));
}
