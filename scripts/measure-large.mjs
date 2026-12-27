// Measures large notes in the real app, in the source view: `npm run measure`. `npm run measure -- preview 0.5 1` is
// for another view (preview, source or split) and other sizes (MB; the preview goes up to 1, side by side to 0.3).
// Not a test: nothing passes or fails, and CI does not run it. The numbers are written down in docs/large-files.md.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { join } from 'node:path';

const MB = 1024 * 1024;
const args = process.argv.slice(2);
const view = ['preview', 'source', 'split'].includes(args[0]) ? args.shift() : 'source';
const largest = { source: 5, preview: 1, split: 0.3 }[view];
const sizes = args.length > 0 ? args.map(Number) : [0.3, 1, 3, 5].filter((size) => size <= largest);
if (sizes.some((size) => !(size > 0 && size <= largest))) {
  console.error(`sizes are in MB, up to ${largest}: larger files are not opened in this view`);
  process.exit(1);
}

if (spawnSync(process.execPath, ['scripts/build.mjs', '--debug'], { stdio: 'inherit' }).status !== 0) process.exit(1);

/** One chapter of about 1.4 KB, as a design note has them: headings, paragraphs, lists, a table, code. */
const chapter = (n) => `## ${n}. 受注データの取り込み

この章では、受注データを **1 時間ごと** に取り込む流れを書く。失敗したときは [手順 ${n}](#${n}) に戻り、\`retry\` の回数を確かめる。取り込んだ件数は記録に残し、翌朝に担当者が見る。

The importer reads the file in chunks of ${n} rows, checks every row against the schema, and writes the ones that pass. What does not pass is kept aside with *the reason* next to it, so that a person can look at it later.

### ${n}.1 やること

- 送信元のフォルダを見る
  - 新しいファイルだけを選ぶ
  - 名前の順に並べる
- 1 行ずつ検査する
- 結果を保存する

1. 準備をする
2. \`import --batch ${n}\` を動かす
3. 件数を確かめる

### ${n}.2 項目

| 項目 | 型 | 必須 | 説明 |
| --- | --- | --- | --- |
| order_id | 文字列 | はい | 受注の番号（${n} から始まる） |
| amount | 数値 | はい | 税込みの金額 |
| note | 文字列 | いいえ | 自由に書ける欄 |

\`\`\`ts
export async function importOrders(path: string): Promise<number> {
  const rows = await readRows(path, { batch: ${n} });
  const passed = rows.filter((row) => check(row).ok);
  await save(passed);
  return passed.length;
}
\`\`\`

> 同じファイルを 2 回取り込んでも、結果は変わらない。

`;

/** Whole chapters, as many as fit in the size. */
function note(bytes) {
  const parts = ['# 取り込みの設計\n\n'];
  let length = Buffer.byteLength(parts[0]);
  for (let n = 1; ; n++) {
    const part = chapter(n);
    length += Buffer.byteLength(part);
    if (length > bytes) return parts.join('');
    parts.push(part);
  }
}

const electron = createRequire(import.meta.url)('electron');
const temp = mkdtempSync(join(os.tmpdir(), 'konai-note-measure-'));

/** Starts the app once for a size, and gives what scripts/measure/main.cjs measured. */
function run(size) {
  const dir = join(temp, String(size));
  mkdirSync(dir);
  writeFileSync(join(dir, 'large.md'), note(size * MB));
  writeFileSync(join(dir, 'small.md'), '# small\n');
  return new Promise((resolve, reject) => {
    const child = spawn(electron, ['--ozone-platform=headless', 'scripts/measure/main.cjs', dir], {
      env: { ...process.env, KONAI_NOTE_PROFILE: join(temp, `profile-${size}`), KONAI_NOTE_VIEW: view },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (text) => { out += text; });
    child.on('error', reject);
    child.on('close', () => {
      const line = out.split(/\r?\n/).find((l) => l.startsWith('measured '));
      if (line) resolve(JSON.parse(line.slice('measured '.length)));
      else reject(new Error(`${size} MB: no result\n${out}`));
    });
  });
}

const ms = (value) => `${Math.round(value)} ms`;
try {
  console.log(`${os.cpus()[0].model} × ${os.cpus().length}, ${Math.round(os.totalmem() / 2 ** 30)} GB, ${os.type()} ${os.release()}`);
  console.log(`view: ${view}`);
  console.log('| size | open | type: median (min–max) | save: median (min–max) | longest freeze while saving |' + (view === 'split' ? ' freeze for the right side |' : ''));
  console.log(`|---|---|---|---|---|${view === 'split' ? '---|' : ''}`);
  for (const size of sizes) {
    const { open, type, save, freeze, follow } = await run(size);
    const spread = ({ median, min, max }) => `${ms(median)} (${Math.round(min)}–${Math.round(max)})`;
    console.log(`| ${size} MB | ${ms(open)} | ${spread(type)} | ${spread(save)} | ${ms(freeze.median)} |${view === 'split' ? ` ${ms(follow)} |` : ''}`);
  }
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
