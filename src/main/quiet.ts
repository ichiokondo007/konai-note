// The app speaks to no one by itself. Chromium does, and all of it that Electron can switch off is switched off here.
// scripts/netLog.mjs looks at what is left, in the smoke test and in the package: nothing.
import { app } from 'electron';
import type { Guard } from './network.ts';

/** To be called at once: Chromium asks as soon as there is a session, and that is before the app is ready. */
export function keepQuiet(guard: Guard): void {
  // A server may ask to be told how its pictures have loaded, at any address it names, and Chromium would do it.
  const off = [app.commandLine.getSwitchValue('disable-features'), 'NetworkErrorLogging', 'Reporting'];
  app.commandLine.appendSwitch('disable-features', off.filter(Boolean).join());
  app.on('session-created', (session) => {
    // The spell checker gets its dictionary from Google. Switching it off does not stop that at the first start, when
    // the download is on its way already; having no language to check does. The address is for the case that one is left.
    session.setSpellCheckerLanguages([]);
    session.setSpellCheckerEnabled(false);
    session.setSpellCheckerDictionaryDownloadURL('about:blank#');
    // For all else that comes this way (not everything does). No filter: what is not known is refused.
    session.webRequest.onBeforeRequest(({ url, webContentsId }, answer) => {
      answer({ cancel: !guard.mayPass(url, webContentsId !== undefined) });
    });
  });
  // The names of hosts are asked of the server this computer uses, not of one on the web that Chromium takes for it.
  void app.whenReady().then(() => app.configureHostResolver({ secureDnsMode: 'off' }));
}
