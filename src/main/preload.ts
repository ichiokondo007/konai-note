// What the page may ask of the main process: window.konaiNote.
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { isMenuAction, type Drawing, type Flushed, type KonaiNoteApi } from '../core/api.ts';

const api: KonaiNoteApi<File> = {
  settings: () => ipcRenderer.invoke('settings'),
  saveSettings: (settings) => ipcRenderer.invoke('saveSettings', settings),
  opened: () => ipcRenderer.invoke('opened'),
  showing: (path) => ipcRenderer.invoke('showing', path),
  pickFolder: () => ipcRenderer.invoke('pickFolder'),
  openPicked: () => ipcRenderer.invoke('openPicked'),
  list: (dir) => ipcRenderer.invoke('list', dir),
  read: (path, heldBytes) => ipcRenderer.invoke('read', path, heldBytes),
  write: (path, text) => ipcRenderer.invoke('write', path, text),
  writeBytes: (path, bytes) => ipcRenderer.invoke('writeBytes', path, bytes),
  createFile: (path, bytes) => ipcRenderer.invoke('createFile', path, bytes),
  writableDir: (dir) => ipcRenderer.invoke('writableDir', dir),
  copyText: (text) => ipcRenderer.invoke('copyText', text),
  copyPicture: (path) => ipcRenderer.invoke('copyPicture', path),
  copiedPicture: (html) => ipcRenderer.invoke('copiedPicture', html),
  create: (path, dir) => ipcRenderer.invoke('create', path, dir),
  rename: (from, to) => ipcRenderer.invoke('rename', from, to),
  trash: (path) => ipcRenderer.invoke('trash', path),
  confirm: (message, okLabel) => ipcRenderer.invoke('confirm', message, okLabel),
  openWithOs: (path) => ipcRenderer.invoke('openWithOs', path),
  revealInFolder: (path) => ipcRenderer.invoke('revealInFolder', path),
  fetchImage: (url) => ipcRenderer.invoke('fetchImage', url),
  relativePath: (absolute) => ipcRenderer.invoke('relativePath', absolute),
  pathOf: (file) => webUtils.getPathForFile(file),
  onChanged: (cb) => {
    ipcRenderer.on('changed', (_e, paths: string[]) => cb(paths));
  },
  onFollowLost: (cb) => {
    ipcRenderer.on('followLost', () => cb());
  },
  follow: () => ipcRenderer.invoke('follow'),
  drawings: () => ipcRenderer.invoke('drawings'),
  onDrawings: (cb) => {
    ipcRenderer.on('drawings', (_e, all: Drawing[]) => cb(all));
  },
  redraw: (drawing) => ipcRenderer.invoke('redraw', drawing),
  onDrawFailed: (cb) => {
    ipcRenderer.on('drawFailed', (_e, why: 'none' | 'failed' | null) => cb(why));
  },
  konaiDraw: (again) => ipcRenderer.invoke('konaiDraw', again),
  newDrawing: (name) => ipcRenderer.invoke('newDrawing', name),
  openDrawing: (drawing) => ipcRenderer.invoke('openDrawing', drawing),
  onNotOpened: (cb) => {
    ipcRenderer.on('notOpened', () => cb());
  },
  chooseKonaiDraw: () => ipcRenderer.invoke('chooseKonaiDraw'),
  onLooking: (cb) => {
    ipcRenderer.on('looking', () => cb());
  },
  stopWaiting: () => ipcRenderer.invoke('stopWaiting'),
  onMenu: (cb) => {
    ipcRenderer.on('menu', (_e, action: unknown) => { if (isMenuAction(action)) cb(action); });
  },
  onFlush: (cb) => { flush = cb; },
};

// Answered from the start: a window that has shown nothing yet has nothing to save.
let flush = async (): Promise<Flushed> => 'saved';
ipcRenderer.on('flush', async (_e, id: number) => {
  ipcRenderer.send('flushed', id, await flush().catch(() => 'unsaved' satisfies Flushed));
});

contextBridge.exposeInMainWorld('konaiNote', api);
