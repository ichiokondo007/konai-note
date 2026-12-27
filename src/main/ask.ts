// The one thing here that speaks to the network, for fetchImage.ts. Not net.fetch: that follows redirects without
// saying where they lead (another scheme, too), and can only be told to follow none.
import { net, session } from 'electron';
import type { Readable } from 'node:stream';
import type { Ask } from './fetchImage.ts';
import type { Guard } from './network.ts';

/** guard refuses all but the address that is asked for right now. */
export const askThrough = (guard: Guard): Ask => (url, { signal, mayFollow }) => new Promise((resolve, reject) => {
  let leave = guard.allow(url);
  // Not the page's session, which has no way out (cutOff in quiet.ts). In memory only; its proxy is the system's.
  const request = net.request({ url, session: session.fromPartition('pictures'), redirect: 'manual', credentials: 'omit' });
  request.on('redirect', (_status, _method, to) => {
    leave();
    // What is not followed right here is cancelled, and that comes as an error.
    if (signal.aborted || !mayFollow(to)) return;
    leave = guard.allow(to);
    request.followRedirect();
  });
  request.on('response', (response) => {
    // It is a stream, though its type does not say so.
    const body = response as unknown as Readable;
    // Stopped when no one reads it any more: that is no failure.
    body.on('error', () => {});
    const type = response.headers['content-type'];
    resolve({ ok: response.statusCode >= 200 && response.statusCode < 300, type: (Array.isArray(type) ? type[0] : type) ?? null, body });
  });
  request.on('error', reject);
  // Comes at the end, also when all went well (fetchImage).
  signal.addEventListener('abort', () => {
    leave();
    request.abort();
  });
  request.end();
});
