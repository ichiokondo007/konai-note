// Whether the page runs in Chromium's sandbox. Node only (no electron), so that the tests run it as it is.

/**
 * The AppImage's launcher starts the app without it, and says nothing, where a program may not make a user namespace
 * (Ubuntu 24.04 and later). hasSwitch asks this process's own command line; Electron puts ELECTRON_DISABLE_SANDBOX
 * there as well.
 */
export function isSandboxed(hasSwitch: (name: string) => boolean): boolean {
  return !hasSwitch('no-sandbox');
}
