/** Resolves when what was changed on the page can be seen; soon, also when the window is hidden and nothing is drawn. */
export const painted = (): Promise<void> => new Promise((resolve) => {
  requestAnimationFrame(() => setTimeout(resolve));
  setTimeout(resolve, 100);
});
