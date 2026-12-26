// Keeps the `[ref]: …` lines of a file where they are.
//
// Crepe writes a reference (`[a][ref]`) inline when its block is edited, and then drops the definitions that only
// that block used, although they stand elsewhere in the file. It knows who uses a definition from a record that
// its remark plugin leaves on the tree; with no uses in the record, it keeps every definition.
import type { DetachedSourceRecord } from '@milkdown/kit/transformer';
import { $remark } from '@milkdown/kit/utils';

// Not exported by @milkdown/transformer (source/detached.ts, 7.27.0). The smoke test
// roundtrip:links-images:block fails if another version names it differently.
const RECORD = 'milkdownDetachedSource';

/** Must come after Crepe's own plugins: it changes what remarkInlineLinkPlugin recorded. */
export const keepDefinitions = $remark('keepDefinitions', () => () => (tree) => {
  const data = tree.data as { [RECORD]?: DetachedSourceRecord } | undefined;
  const record = data?.[RECORD];
  if (record) data[RECORD] = { ...record, uses: [] };
});
