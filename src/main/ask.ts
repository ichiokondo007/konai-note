// The one thing here that speaks to the network, for fetchImage.ts. Not net.fetch: that follows redirects without
// saying where they lead (another scheme, too), and can only be told to follow none.
import { net } from 'electron';
import type { Readable } from 'node:stream';
import type { Ask } from './fetchImage.ts';

export const ask: Ask = (url, { signal, mayFollow }) => new Promise((resolve, reject) => {
  const request = net.request({ url, redirect: 'manual', credentials: 'omit' });
  request.on('redirect', (_status, _method, to) => {
    // What is not followed right here is cancelled, and that comes as an error.
    if (mayFollow(to)) request.followRedirect();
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
  signal.addEventListener('abort', () => request.abort());
  request.end();
});
