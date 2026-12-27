// Writes THIRD_PARTY_LICENSES.md: every package that esbuild puts something of into out/, by its own word (the
// metafile). `npm run licenses` after a dependency has changed; a test fails when the file is not what this gives.
import { build } from 'esbuild';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundles } from './bundles.mjs';

const ROOT = new URL('../', import.meta.url);
const FILE = new URL('THIRD_PARTY_LICENSES.md', ROOT);

/** The folders of the packages in the bundles, each with the files of out/ it is in. */
async function packages() {
  const found = new Map();
  for (const bundle of bundles()) {
    const { metafile } = await build({ ...bundle, write: false, metafile: true });
    for (const [output, { inputs }] of Object.entries(metafile.outputs)) {
      for (const input of Object.keys(inputs)) {
        const folder = /^.*node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(input)?.[0];
        if (folder) found.set(folder, (found.get(folder) ?? new Set()).add(output));
        else if (!input.startsWith('src/')) throw new Error(`${input} is neither ours nor of a package`);
      }
    }
  }
  return found;
}

function describe(folder, outputs) {
  const at = new URL(`${folder}/`, ROOT);
  const { name, version, license, licenses, author } = JSON.parse(readFileSync(new URL('package.json', at), 'utf8'));
  const said = license ?? licenses?.map(({ type }) => type).join(' OR ');
  if (!said) throw new Error(`${name} does not say its licence`);
  const file = readdirSync(at).find((entry) => /^licen[cs]e(\.(md|txt))?$/i.test(entry));
  return {
    name, version, license: said, author: typeof author === 'string' ? author : author?.name, outputs: [...outputs].sort(),
    text: file && readFileSync(new URL(file, at), 'utf8').replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, ''),
  };
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The whole text of the file. */
export async function thirdPartyLicenses() {
  const all = [...await packages()].map(([folder, outputs]) => describe(folder, outputs))
    .sort((a, b) => order(a.name, b.name) || order(a.version, b.version));
  /** Each licence text, with the packages that have it in the very same words. */
  const texts = new Map();
  for (const { name, version, text } of all) if (text) texts.set(text, [...texts.get(text) ?? [], `${name} ${version}`]);
  const without = all.filter(({ text }) => !text);
  return `# 同梱しているライブラリのライセンス

このファイルは \`npm run licenses\` が作る。手で直さない。

konai-note の \`out/\` には、次の ${all.length} 個のパッケージのコードが入っている。\`OR\` のあるものは、下に全文を載せたほうのライセンスで使う。
Electron（Chromium と Node.js を含む）のライセンスは、Electron が付けるファイル（\`LICENSE.electron.txt\` と \`LICENSES.chromium.html\`）にある。

| 名前 | 版 | ライセンス | 入っているファイル |
|---|---|---|---|
${all.map(({ name, version, license, outputs }) => `| ${name} | ${version} | ${license} | ${outputs.join('、')} |`).join('\n')}

## 全文
${without.length === 0 ? '' : `
次のパッケージには、ライセンスの全文のファイルが付いていない。

${without.map(({ name, version, license, author }) => `- ${name} ${version}：${license}${author ? `、${author}` : ''}`).join('\n')}
`}
${[...texts].map(([text, names]) => `### ${names.join('、')}\n\n~~~text\n${text}\n~~~\n`).join('\n')}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(FILE, await thirdPartyLicenses());
  console.log('THIRD_PARTY_LICENSES.md is written');
}
