// What esbuild makes out/ of: for the build, and for the list of what is in it (licenses.mjs).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/** The first 7 characters of the commit this is built from; `dev` where neither GitHub Actions (ci.yml) nor Git tells it. */
function commit() {
  const told = process.env.KONAI_NOTE_COMMIT || process.env.GITHUB_SHA;
  if (told) return told.slice(0, 7);
  const git = spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return (git.status === 0 && git.stdout.trim()) || 'dev';
}

/**
 * The options of esbuild for each bundle. debug: for the smoke test, with what the app that ships has not: what stands
 * behind the label KONAI_NOTE_DEBUG (the page's window.__konaiNoteDebug; the answers no one is there to give; which
 * konai-draw to start). esbuild leaves the labelled statements out, and with them all that only they use. Nothing else
 * may differ between the two: tests/scripts/bundles.test.ts compares them.
 */
export function bundles({ debug = false } = {}) {
  const dropLabels = debug ? [] : ['KONAI_NOTE_DEBUG'];
  return [
    // The page's script with Milkdown and CodeMirror, as one ES module; the CSS it imports goes to out/app.css.
    {
      absWorkingDir: root,
      entryPoints: ['src/app.ts'],
      outfile: 'out/app.js',
      bundle: true,
      format: 'esm',
      dropLabels,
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
    },
    // The main process and the preload: Node.js (Electron) scripts, CommonJS, with electron left to Electron.
    ...['main', 'preload'].map((name) => ({
      absWorkingDir: root,
      entryPoints: [`src/main/${name}.ts`],
      outfile: `out/${name}.cjs`,
      bundle: true,
      format: 'cjs',
      dropLabels,
      platform: 'node',
      external: ['electron'],
      // What the menu's "About" says.
      define: {
        KONAI_NOTE_VERSION: JSON.stringify(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version),
        KONAI_NOTE_COMMIT: JSON.stringify(commit()),
      },
      logLevel: 'warning',
    })),
  ];
}
