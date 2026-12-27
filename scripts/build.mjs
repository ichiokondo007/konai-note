// Bundles the app with esbuild into out/ (not in Git): out/app.js, out/app.css, out/main.cjs and out/preload.cjs. Type checking is `npm run typecheck`.
// `--debug`: with what the smoke test needs, and the app that ships has not (bundles.mjs).
import { build } from 'esbuild';
import { bundles } from './bundles.mjs';

for (const bundle of bundles({ debug: process.argv.includes('--debug') })) await build(bundle);
