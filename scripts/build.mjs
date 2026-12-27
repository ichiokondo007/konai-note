// Bundles the app with esbuild into out/ (not in Git): out/app.js, out/app.css, out/main.cjs and out/preload.cjs. Type checking is `npm run typecheck`.
import { build } from 'esbuild';
import { bundles } from './bundles.mjs';

for (const bundle of bundles()) await build(bundle);
