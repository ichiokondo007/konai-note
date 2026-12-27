// The colours and the size of the letters: what of them is set from here is on <html>, the rest is in theme.css.

/**
 * Keeps <html data-theme> at light or dark. Which one is asked of the browser: the main process gives it what the
 * person has set, or what the OS has (nativeTheme), before the page is there and at every change.
 */
export function followTheme(): void {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const show = (): void => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light'; };
  dark.addEventListener('change', show);
  show();
}

/** Of the note and the source, in px. */
export function showFontSize(size: number): void {
  document.documentElement.style.setProperty('--note-font-size', `${size}px`);
}
