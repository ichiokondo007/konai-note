// Who may ask the main process for something: the app's own page, in the main frame of the app's own window. No
// electron here, so that the tests run it as it is.

/** Of Electron's IpcMainEvent and IpcMainInvokeEvent, what counts here. */
export interface Sent<Window> {
  sender: Window;
  /** null when the frame has gone meanwhile. */
  senderFrame: { url: string; parent: unknown } | null;
}

/** Why it is not answered; null when it is. */
export function refusal<Window>({ sender, senderFrame }: Sent<Window>, isOwnWindow: (window: Window) => boolean, isPage: (url: string) => boolean): string | null {
  if (!isOwnWindow(sender)) return 'not from the window of the app';
  if (senderFrame === null) return 'its frame is gone';
  if (senderFrame.parent !== null) return `from a frame in the page: ${senderFrame.url}`;
  return isPage(senderFrame.url) ? null : `from another page: ${senderFrame.url}`;
}
