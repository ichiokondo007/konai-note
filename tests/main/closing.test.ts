import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { endBeforeQuitting } from '../../src/main/closing.ts';

/** An app whose windows are closed: it ends when it is to quit and no one prevents that. As Electron, it does not hear a quit within a quit. */
function fakeApp() {
  const events = new EventEmitter();
  let quitting = false;
  const app = {
    ended: 0,
    onEnd: (): void => {},
    on: (event: 'will-quit', listener: (e: { preventDefault(): void }) => void) => events.on(event, listener),
    quit: () => {
      if (quitting) return;
      quitting = true;
      let prevented = false;
      events.emit('will-quit', { preventDefault: () => { prevented = true; } });
      quitting = false;
      if (prevented) return;
      app.ended++;
      app.onEnd();
    },
  };
  return app;
}

const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });
const quiet = (t: TestContext) => t.mock.method(console, 'error', () => {});

test('endBeforeQuitting: the app ends when the work has ended, which is asked for once', async () => {
  const app = fakeApp();
  let asked = 0;
  let done = (): void => {};
  endBeforeQuitting(app, () => { asked++; return new Promise<void>((resolve) => { done = resolve; }); });
  assert.equal(asked, 0);
  app.quit();
  app.quit();
  await settle();
  assert.deepEqual([asked, app.ended], [1, 0]);
  done();
  await settle();
  assert.deepEqual([asked, app.ended], [1, 1]);
});

test('endBeforeQuitting: a failure does not keep the app from ending', async (t) => {
  const errors = quiet(t);
  for (const end of [async () => { throw new Error('on purpose'); }, () => { throw new Error('on purpose'); }]) {
    const app = fakeApp();
    endBeforeQuitting(app, end);
    app.quit();
    await settle();
    assert.equal(app.ended, 1);
  }
  assert.equal(errors.mock.callCount(), 2);
});

test('endBeforeQuitting: what never ends is not waited for for ever', async () => {
  const app = fakeApp();
  const ended = new Promise((resolve) => { app.onEnd = () => resolve('ended'); });
  endBeforeQuitting(app, () => new Promise(() => {}), 1);
  app.quit();
  assert.equal(app.ended, 0);
  assert.equal(await ended, 'ended');
});
