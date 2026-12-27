import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('ci.yml: the last part of the smoke test leaves out what the other parts have, and no more', () => {
  const parts = [...readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').matchAll(/^ +steps: (\S+)$/gm)].map(([, steps]) => steps!);
  const rest = parts.filter((steps) => steps.startsWith('-'));
  const named = parts.filter((steps) => !steps.startsWith('-')).flatMap((steps) => steps.split(','));
  assert.equal(rest.length, 1);
  assert.ok(named.length > 0);
  assert.deepEqual(rest[0]!.slice(1).split(',').sort(), named.sort());
});
