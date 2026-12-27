// What may be loaded at all. Whatever Chromium asks for goes through here (main.ts), and what is not known to be wanted
// is refused: neither the page, nor something inside Chromium itself, gets anything from the network. No electron here,
// so that the tests run it as it is.
import { mayFetch } from '../core/outsideImage.ts';

export interface Guard {
  /** Lets url through until what it gives is called: a picture that is being fetched (ask.ts). */
  allow(url: string): () => void;
  /** fromPage: the page asks for it, not the main process. */
  mayPass(url: string, fromPage: boolean): boolean;
}

/** One form for the same address: Chromium and Node do not write the same letters as %xx. null when it is none. */
function formOf(url: string): string | null {
  try {
    const { href, protocol } = new URL(url);
    const form = href.replace(/#.*$/, '').replace(/%([2-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    // The letter of a drive is written both ways.
    return protocol === 'file:' ? form.toLowerCase() : form;
  } catch {
    return null;
  }
}

/** Whether two addresses are the same place, whatever part of it (`#…`) they name. */
export function sameAddress(a: string, b: string): boolean {
  const form = formOf(a);
  return form !== null && form === formOf(b);
}

/** pageFiles are the addresses (`file:`) of all that the page is made of. */
export function createGuard(pageFiles: string[]): Guard {
  const own = new Set(pageFiles.map(formOf));
  /** The addresses being fetched, each once for every fetch. */
  const fetched: (string | null)[] = [];
  return {
    allow: (url) => {
      const form = formOf(url);
      fetched.push(form);
      let over = false;
      return () => {
        if (!over) fetched.splice(fetched.indexOf(form), 1);
        over = true;
      };
    },
    mayPass: (url, fromPage) => {
      const form = formOf(url);
      if (form === null) return false;
      // The pictures of the opened folder, which the main process answers itself (asset in main.ts).
      if (form.startsWith('konai-asset:')) return true;
      // That answer is read from the disk. The page has its own files only.
      if (form.startsWith('file:')) return !fromPage || own.has(form);
      return !fromPage && mayFetch(url) && fetched.includes(form);
    },
  };
}
