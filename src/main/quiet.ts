// The app speaks to no one by itself. Chromium does, and all of it that Electron can switch off is switched off here.
// scripts/netLog.mjs looks at what is left, in the smoke test and in the package: nothing.
import { app } from 'electron';
import type { Session } from 'electron';
import type { Guard } from './network.ts';

/** To be called at once: Chromium asks as soon as there is a session, and that is before the app is ready. */
export function keepQuiet(guard: Guard): void {
  // A server may ask to be told how its pictures have loaded, at any address it names, and Chromium would do it.
  const off = [app.commandLine.getSwitchValue('disable-features'), 'NetworkErrorLogging', 'Reporting'];
  app.commandLine.appendSwitch('disable-features', off.filter(Boolean).join());
  // A <link rel="dns-prefetch"> has the name of a host looked up, and neither the CSP nor the guard hears of it.
  const blink = [app.commandLine.getSwitchValue('blink-settings'), 'dnsPrefetchingEnabled=false'];
  app.commandLine.appendSwitch('blink-settings', blink.filter(Boolean).join());
  // See cutOff.
  app.on('web-contents-created', (_e, contents) => contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'));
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

/**
 * Leaves the page's session no way to the network. WebRTC passes neither the CSP nor the guard: it may only go through
 * a proxy (the policy above), and the only one there is leads nowhere, this computer included. Pictures have a session
 * of their own (ask.ts). To be waited for before the page is loaded.
 */
export function cutOff(session: Session): Promise<void> {
  return session.setProxy({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9', proxyBypassRules: '<-loopback>' });
}
