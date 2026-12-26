// What the page may ask of the main process: window.konaiNote.
import { contextBridge, ipcRenderer } from 'electron';
import { isMenuAction, type KonaiNoteApi } from '../core/api.ts';

const api: KonaiNoteApi = {
  opened: () => ipcRenderer.invoke('opened'),
  pickFolder: () => ipcRenderer.invoke('pickFolder'),
  openPicked: () => ipcRenderer.invoke('openPicked'),
  list: (dir) => ipcRenderer.invoke('list', dir),
  read: (path) => ipcRenderer.invoke('read', path),
  write: (path, text) => ipcRenderer.invoke('write', path, text),
  writeBytes: (path, bytes) => ipcRenderer.invoke('writeBytes', path, bytes),
  create: (path, dir) => ipcRenderer.invoke('create', path, dir),
  rename: (from, to) => ipcRenderer.invoke('rename', from, to),
  trash: (path) => ipcRenderer.invoke('trash', path),
  confirm: (message, okLabel) => ipcRenderer.invoke('confirm', message, okLabel),
  openWithOs: (path) => ipcRenderer.invoke('openWithOs', path),
  onChanged: (cb) => {
    ipcRenderer.on('changed', (_e, paths: string[]) => cb(paths));
  },
  onMenu: (cb) => {
    ipcRenderer.on('menu', (_e, action: unknown) => { if (isMenuAction(action)) cb(action); });
  },
};

contextBridge.exposeInMainWorld('konaiNote', api);
