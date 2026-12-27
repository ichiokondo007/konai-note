import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { thirdPartyLicenses } from '../../scripts/licenses.mjs';

test('THIRD_PARTY_LICENSES.md has what is in the bundles', async () => {
  const written = readFileSync(new URL('../../THIRD_PARTY_LICENSES.md', import.meta.url), 'utf8');
  assert.ok(written === await thirdPartyLicenses(), 'it is out of date: npm run licenses');
});
