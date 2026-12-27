// All that the page asks of this process comes in here, and only what the app's own page asks is answered (sender.ts).
// No other file listens to ipcMain (a test looks), so that a new handler cannot forget it.
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { refusal } from './sender.ts';

export interface Ipc {
  /** args are whatever the page has sent. */
  handle(channel: string, answer: (...args: unknown[]) => unknown): void;
  /** Gives what stops it. */
  on(channel: string, listener: (...args: unknown[]) => void): () => void;
}

export function createIpc(isOwnWindow: (contents: WebContents) => boolean, isPage: (url: string) => boolean): Ipc {
  function isRefused(channel: string, e: IpcMainEvent | IpcMainInvokeEvent): boolean {
    const why = refusal(e, isOwnWindow, isPage);
    if (why !== null) console.error(`refused: ${channel}, ${why}`);
    return why !== null;
  }
  return {
    handle: (channel, answer) => {
      ipcMain.handle(channel, (e, ...args: unknown[]) => {
        if (isRefused(channel, e)) throw new Error('refused');
        return answer(...args);
      });
    },
    on: (channel, listener) => {
      const heard = (e: IpcMainEvent, ...args: unknown[]): void => { if (!isRefused(channel, e)) listener(...args); };
      ipcMain.on(channel, heard);
      return () => { ipcMain.removeListener(channel, heard); };
    },
  };
}
