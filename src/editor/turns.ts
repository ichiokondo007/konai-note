// The turns of what changes the right side or the folder. One change at a time: what was there is closed (and saved)
// before the next one is made.
import type { Key } from '../core/i18n.ts';
import type { MessageLine } from './messageLine.ts';
import { createQueue } from './queue.ts';

export interface Turns {
  /** Rejects when work does; what comes after it goes on. */
  enqueue<T>(work: () => Promise<T>): Promise<T>;
  /** Never rejects: when work does, the person is told `failure`. */
  inTurn(failure: Key, work: () => Promise<void>): Promise<void>;
}

export function createTurns(message: MessageLine): Turns {
  const enqueue: Turns['enqueue'] = createQueue();
  return {
    enqueue,
    inTurn: (failure, work) => enqueue(work).catch((cause: unknown) => message.tell(failure, cause)),
  };
}
