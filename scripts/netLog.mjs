// Reads what Chromium noted of its network (--log-net-log): the one place where also those requests are seen that no
// part of the app has made. For the smoke test and the check of the package.
import { readFileSync } from 'node:fs';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

/**
 * The hosts that were asked for, looked up or connected to, but for this computer itself, each once. The log has one
 * event in a line; its end may be missing when the app was ended by force.
 */
export function hostsAsked(file) {
  const [head, ...lines] = readFileSync(file, 'utf8').split('\n');
  const { logEventTypes } = JSON.parse(`${head.replace(/,\s*$/, '')}}`).constants;
  const hosts = new Set();
  const add = (host) => { if (!LOCAL.test(host)) hosts.add(host); };
  const hostOf = (text) => /^(?:https?|wss?|ftp):\/\/(\[[^\]]*\]|[^/:?#]+)/.exec(text)?.[1];
  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line.replace(/(,|\]\s*,?\s*\}?)\s*$/, ''));
    } catch {
      // Not an event, or half of the last one.
      continue;
    }
    const { url, host, hostname, address } = event.params ?? {};
    for (const text of [url, host]) if (typeof text === 'string' && hostOf(text)) add(hostOf(text));
    if (typeof hostname === 'string') add(hostname);
    if (event.type === logEventTypes.TCP_CONNECT_ATTEMPT && typeof address === 'string') add(address.replace(/:\d+$/, ''));
  }
  return [...hosts].sort();
}
