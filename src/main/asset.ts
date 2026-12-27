// The pictures of the opened folder, for <img>: konai-asset://p/<path>, each part of the path percent-encoded.
import { net, protocol } from 'electron';
import { pathToFileURL } from 'node:url';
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
    const read = await net.fetch(pathToFileURL(file).href);
    // Read here, not handed on as it comes: Electron keeps some MB of each answer until this process next tidies up its
    // memory, and does not count them, so that hundreds of cards would come to gigabytes.
    return new Response(await read.arrayBuffer(), { status: read.status, headers: read.headers });
  } catch {
    // No folder is open, a broken %xx, or a file that cannot be read.
    return notFound();
  }
}

/** Only when the app is ready. root fails when no folder is open. */
export function answerPictures(root: () => string): void {
  protocol.handle(SCHEME, (request) => answer(request, root));
}
