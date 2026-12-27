// The pictures of the opened folder, for <img>: konai-asset://p/<path>, each part of the path percent-encoded.
import { protocol } from 'electron';
import fs from 'node:fs/promises';
import { pictureType } from '../core/paths.ts';
import { pictureFile } from './projectFs.ts';

const SCHEME = 'konai-asset';

/** To be called at once: it does not work any more when the app is ready. */
export function allowPictures(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true } }]);
}

async function answer(request: Request, root: () => string): Promise<Response> {
  const notFound = () => new Response(null, { status: 404 });
  try {
    const url = new URL(request.url);
    const file = url.host === 'p' ? await pictureFile(root(), decodeURIComponent(url.pathname.slice(1))) : 'missing';
    if (file === 'missing') return notFound();
    if (file === 'notPicture') return new Response(null, { status: 403 });
    // Read whole, and not by net.fetch: handed on as a stream, Electron keeps some MB of each answer until this process
    // next tidies up its memory, and does not count them, so that hundreds of cards would come to gigabytes.
    const [bytes, { mtime }] = await Promise.all([fs.readFile(file), fs.stat(file)]);
    return new Response(bytes, { headers: { 'content-type': pictureType(file)!, 'last-modified': mtime.toUTCString() } });
  } catch {
    // No folder is open, a broken %xx, or a file that cannot be read.
    return notFound();
  }
}

/** Only when the app is ready. root fails when no folder is open. */
export function answerPictures(root: () => string): void {
  protocol.handle(SCHEME, (request) => answer(request, root));
}
