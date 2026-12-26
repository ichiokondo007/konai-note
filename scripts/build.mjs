// Bundles the app with esbuild into out/ (not in Git): out/app.js, out/app.css, out/main.cjs and out/preload.cjs. Type checking is `npm run typecheck`.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// The page's script with Milkdown and CodeMirror, as one ES module; the CSS it imports goes to out/app.css.
await build({
  absWorkingDir: root,
  entryPoints: ['src/app.ts'],
  outfile: 'out/app.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  // KaTeX's fonts, named in Crepe's CSS: math is off, so nothing ever asks for them.
  external: ['*.woff2', '*.woff', '*.ttf'],
  // Vue (inside Crepe) wants its build flags said; these are its defaults for production.
  define: {
    __VUE_OPTIONS_API__: 'true',
    __VUE_PROD_DEVTOOLS__: 'false',
    __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
  },
  logLevel: 'warning',
});

// The main process and the preload: Node.js (Electron) scripts, CommonJS, with electron left to Electron.
for (const name of ['main', 'preload']) {
  await build({
    absWorkingDir: root,
    entryPoints: [`src/main/${name}.ts`],
    outfile: `out/${name}.cjs`,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    external: ['electron'],
    logLevel: 'warning',
  });
}
