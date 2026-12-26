// What is shown for a file that is not edited here: a picture, plain text, or a message.

/** The URL that shows a picture of the project (the main process answers it). */
export function assetUrl(path: string): string {
  // Not encodeURI: it leaves `#` and `?`, which would cut the path short.
  return `konai-asset://p/${path.split('/').map(encodeURIComponent).join('/')}`;
}

let shownPictures = 0;

/** null when there is no picture to show: the file is gone, or is not one. */
export async function pictureView(path: string): Promise<HTMLElement | null> {
  const view = document.createElement('div');
  view.className = 'picture';
  const img = document.createElement('img');
  img.alt = path;
  // The page keeps a picture by its address, also when the file has changed or another folder is open: a new
  // address each time.
  img.src = `${assetUrl(path)}?${++shownPictures}`;
  const loaded = await new Promise<boolean>((resolve) => {
    img.addEventListener('load', () => resolve(true));
    img.addEventListener('error', () => resolve(false));
  });
  view.append(img);
  return loaded ? view : null;
}

/** Text that can be selected but not changed. */
export function textView(text: string): HTMLElement {
  const pre = document.createElement('pre');
  pre.className = 'text';
  // So that the keyboard can scroll it.
  pre.tabIndex = 0;
  pre.textContent = text;
  return pre;
}

/** A message, with a button under it when there is something to do. */
export function noticeView(message: string, action?: { label: string; run(): void }): HTMLElement {
  const view = document.createElement('div');
  view.className = 'notice';
  const p = document.createElement('p');
  p.textContent = message;
  view.append(p);
  if (action) {
    const button = document.createElement('button');
    button.textContent = action.label;
    button.addEventListener('click', () => action.run());
    view.append(button);
  }
  return view;
}
