// What the page may ask of the main process: window.konaiNote.
import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('konaiNote', {});
