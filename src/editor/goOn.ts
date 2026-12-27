// What the person wanted when the note could not be saved and left. It goes on when they have found a way out (another
// name, trying again or giving up), unless they have typed or done something else since.

export interface GoOn {
  /** path: the file it is about; null: another folder. */
  later(path: string | null, run: () => Promise<void>): void;
  /** Only when it is about a file, and isGone says so of that, if given. */
  forget(isGone?: (path: string) => boolean): void;
  /** Once: two presses on a button must not do it twice. Gives whether there was something. */
  now(): boolean;
}

export function createGoOn(): GoOn {
  let wish: { path: string | null; run(): Promise<void> } | null = null;
  return {
    later: (path, run) => { wish = { path, run }; },
    forget: (isGone) => { if (!isGone || (wish?.path && isGone(wish.path))) wish = null; },
    now: () => {
      const next = wish;
      wish = null;
      void next?.run();
      return next !== null;
    },
  };
}
