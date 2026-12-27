// Work that is done one piece after the other, in the order it was asked for.

/** Gives what puts a piece of work at the end. That rejects when the work does; what comes after it goes on. */
export function createQueue(): <T>(work: () => Promise<T> | T) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const done = last.then(work);
    last = done.catch(() => undefined);
    return done;
  };
}
