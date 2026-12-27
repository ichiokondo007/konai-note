// What the page may use of the computer beyond being shown: next to nothing. Without this, Electron grants whatever a
// page asks for (the camera, notifications, where one is). Types only from electron, so that the tests run it as it is.
import type { Session } from 'electron';

/**
 * The copy buttons of Crepe (a code block, a link) write to the clipboard in this way. Copy, cut and paste by the keys
 * and the menus need no permission, and "copy all" of a note that cannot be saved goes through the main process.
 */
const ALLOWED = new Set(['clipboard-sanitized-write']);

/** Who asks: Electron tells both of a request and of a check. */
export interface Asking { isMainFrame: boolean; requestingUrl?: string }

export function mayUse(permission: string, { isMainFrame, requestingUrl }: Asking, isPage: (url: string) => boolean): boolean {
  return ALLOWED.has(permission) && isMainFrame && requestingUrl !== undefined && isPage(requestingUrl);
}

export function limitPermissions(session: Session, isPage: (url: string) => boolean): void {
  session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(mayUse(permission, details, isPage)));
  session.setPermissionCheckHandler((_contents, permission, _origin, details) => mayUse(permission, details, isPage));
  // What a person could have chosen in a list of devices.
  session.setDevicePermissionHandler(() => false);
  // Nothing here is a download: a page that starts one would put a file on the disk.
  session.on('will-download', (e) => e.preventDefault());
}
