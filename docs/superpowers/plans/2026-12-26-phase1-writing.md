# konai-note フェーズ 1「書ける」 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `konai-note .` でフォルダを開き、Markdown をプレビューのまま（表も）編集して保存でき、触っていない箇所は 1 バイトも変えない、毎日使えるデスクトップアプリを作る。

**Architecture:** konai-draw と同じ 3 層。`src/core/`（DOM も Node も使わない純粋なロジック）、`src/editor/`（画面。素の TypeScript + Milkdown Crepe + CodeMirror）、`src/main/`（Electron のメインプロセスと preload）。画面が OS に触るのは preload の `window.konaiNote` だけ。パスは画面と core では常に「プロジェクトからの相対・`/` 区切り」で、OS のパスに直すのは main だけ。

**Tech Stack:** Node.js >=22.18、Electron ^45.0.0、TypeScript ^7.0.2（`strict`、`erasableSyntaxOnly`、`verbatimModuleSyntax`、target ES2023）、esbuild ^0.28.2、@milkdown/crepe 7.27.0（固定）、@milkdown/kit 7.27.0（固定）、CodeMirror 6、electron-builder ^26.18.0、`node:test`。

**Spec:** `docs/superpowers/specs/2026-12-26-konai-note-design.md`（フェーズ 1 の節と 2・3・5・6.1・6.2・8）

**手本:** `/home/ichio/zz-feature-project/konai-draw/konai-draw`（`package.json`、`tsconfig*.json`、`scripts/build.mjs`、`scripts/run-smoke.mjs`、`scripts/smoke/main.cjs`、`src/main/main.ts` の `createWindow`、`.github/workflows/`）。迷ったら同じ形にする。

## Global Constraints

- 通信しない。CSP は `default-src 'self'; img-src 'self' konai-asset: data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'none'`。
- Electron は `sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`。ページの遷移と新しいウィンドウは止める。
- 実行時の依存は @milkdown/crepe、@milkdown/kit、CodeMirror 関連だけ。画面のフレームワーク、翻訳ライブラリ、ファイル監視ライブラリ、Git ライブラリは入れない。入れるものは `npm i -E`（版を固定）。
- `enum`・`namespace`・パラメータプロパティは使わない（`erasableSyntaxOnly`）。import は `.ts` 拡張子付き。
- 外から来るデータ（ファイル、IPC、設定、クリップボード）は `unknown` で受けて検査関数で絞る。
- **Markdown を変えない決まり**：開いて変えずに保存しても 1 バイトも変わらない。直したら、変わるのはそのブロックだけ。内容が読み込んだときと同じなら、ファイルに書かない。
- プロジェクトのフォルダの中に、konai-note の設定ファイルなどを書かない。設定は Electron の `userData`。
- Linux と Windows の両方で動くこと。パスの区切りを文字列で決め打ちしない（main は `node:path`）。
- 画面の文言は必ず対訳表（`src/core/i18n.ts`）から出す。日本語と英語。
- 数式（Crepe の Latex）は無効。
- コミットは英語の 1 行（konai-draw と同じ調子）。ブランチは `feat/phase1`（worktree）。

## Review Focus

1. **プロジェクトの外を指すパス**（`../../etc/passwd` のようなリンクや IPC の引数）→ 読まない・書かない。Task 3 のテストで止める。
2. **保存前の内容があるまま、別のノートを開く・ウィンドウを閉じる** → 失わない（切り替え・終了の前に書く）。Task 6。
3. **開いているノートが外で消された・名前を変えられた** → 落ちない。知らせて、打った内容は画面に残す。Task 6。
4. **UTF-8 でない Markdown（Shift_JIS など）や、数 MB の大きなファイルを押した** → 壊さない・固まらない。開かずに理由を出す。Task 3。
5. **日本語入力（変換中）** の途中で自動保存・外からの読み直しが走る → 変換中の文字が消えない・二重にならない。Task 6（変換中は保存も読み直しも待つ）。

---

## File Structure

```
package.json  tsconfig.json  tsconfig.renderer.json  tsconfig.main.json
scripts/build.mjs            esbuild で out/app.js・out/app.css・out/main.cjs・out/preload.cjs
scripts/run-smoke.mjs        スモークテストの起動（ヘッドレスの Electron、使い捨ての userData）
scripts/smoke/main.cjs       本物の out/main.cjs を読み込み、ページを操作して ok / FAIL を出す
src/index.html  src/style.css  src/app.ts
src/core/api.ts              画面と main が共有する型（KonaiNoteApi、Entry、FileContent、Settings、View）
src/core/text.ts             BOM・改行・front matter の取り外しと付け直し
src/core/paths.ts            相対リンク、リンクの解決、名前の重なり、ファイルの種類、並び順
src/core/find.ts             文字の検索（位置の一覧）
src/core/labels.ts           Crepe に渡す文言の型（CrepeLabels）
src/core/i18n.ts             対訳表と t()
src/core/settings.ts         設定の既定値と検査
src/main/main.ts             ウィンドウ、IPC、konai-asset: プロトコル、メニュー
src/main/preload.ts          window.konaiNote
src/main/args.ts             起動引数 → 開くフォルダとファイル
src/main/projectFs.ts        プロジェクトの中だけを読み書きする（electron を import しない）
src/main/watch.ts            変更検知
src/main/settingsFile.ts     userData/settings.json の読み書き
src/editor/shell.ts          画面の枠（左・右・下の帯）と、右に何を出すかの切り替え
src/editor/tree.ts           左のファイル一覧
src/editor/note.ts           1 つのノート：読み込み、保存、外での変更、表示の切り替え
src/editor/preview.ts        Crepe の生成と破棄（EditorPane）
src/editor/source.ts         CodeMirror のソース表示
src/editor/images.ts         画像の表示用 URL、貼り付け・ドロップ、外部画像
src/editor/findBar.ts        ファイル内検索の帯
src/editor/viewers.ts        画像・文字・表示できないもの
src/editor/debug.ts          window.__konaiNoteDebug（スモークテスト用）
tests/core/*.test.ts  tests/main/*.test.ts  tests/fixtures/roundtrip/*.md
```

---

### Task 1: 土台と往復テスト（ゲート）

この Task の結果で、エディタ部分の選択（Milkdown）が成り立つかが決まる。**ほかの Task より先に終え、結果を人に報告してから先へ進む。**

**Files:**
- Create: `package.json`、`tsconfig.json`、`tsconfig.renderer.json`、`tsconfig.main.json`、`scripts/build.mjs`、`scripts/run-smoke.mjs`、`scripts/smoke/main.cjs`、`src/index.html`、`src/style.css`、`src/app.ts`、`src/main/main.ts`、`src/main/preload.ts`、`src/core/text.ts`、`src/core/labels.ts`、`src/editor/preview.ts`、`src/editor/debug.ts`、`tests/core/text.test.ts`、`tests/fixtures/roundtrip/*.md`、`docs/roundtrip.md`

**Interfaces:**
- Produces（`src/core/text.ts`）：
  ```ts
  export interface Wrapped { bom: boolean; eol: '\n' | '\r\n'; frontMatter: string; body: string }
  /** BOM を外し、改行を LF にそろえ、先頭の front matter（`---` から `---` まで、後ろの改行込み）を外す。 */
  export function unwrap(fileText: string): Wrapped
  /** unwrap の逆。body を差し替えて元の形（BOM・改行・front matter）に戻す。 */
  export function wrap(w: Wrapped, body: string): string
  ```
  `eol` はファイルの中で多いほう。`wrap(unwrap(t), unwrap(t).body) === t` は改行が 1 種類のファイルで必ず成り立つ。
- Produces（`src/editor/preview.ts`）：
  ```ts
  export interface EditorPane {
    getMarkdown(): string
    setReadonly(value: boolean): void
    onChange(cb: () => void): void
    focus(): void
    readonly root: HTMLElement
    destroy(): Promise<void>
  }
  export interface PaneOptions { labels: CrepeLabels; domUrl?: (src: string) => string; onUpload?: (file: File) => Promise<string> }
  /** host の中に新しい Crepe を作る。markdown は unwrap 済みの body。内容を差し替えるときは destroy して作り直す。 */
  export function createPane(host: HTMLElement, markdown: string, options: PaneOptions): Promise<EditorPane>
  ```
  Crepe は `preserveSource: true`、`features` は `Latex: false`・`TopBar: false`・`AI: false`・`Mdx: false`、ほかは有効。`CrepeLabels` は Crepe の `featureConfigs` に渡す文言の束。型は `src/core/labels.ts` に置き（core は editor を import しない）、この Task では日本語の定数を同じファイルに仮に置く（Task 9 で対訳表につなぐ）。
- Produces（`src/editor/debug.ts`）：
  ```ts
  export interface KonaiNoteDebug {
    /** 画面の外に新しい EditorPane を作り、変えずに getMarkdown() を返す。 */
    roundTrip(body: string): Promise<string>
    /** 同じく作り、anchor を含む最初の文字ノードの anchor の直後にカーソルを置いて insert を打ち、getMarkdown() を返す。 */
    typeAfter(body: string, anchor: string, insert: string): Promise<string>
  }
  ```
  `window.__konaiNoteDebug` に置く（製品にも入る。konai-draw の `__konaiDebug` と同じ扱い）。
- スモークテストの形：`scripts/run-smoke.mjs` が `scripts/build.mjs` を回し、`electron --ozone-platform=headless scripts/smoke/main.cjs` を `KONAI_NOTE_STEP=<名前>`・`KONAI_NOTE_PROFILE=<一時フォルダ>` で起動する。`main.cjs` は `app.setPath('userData', …)` のあと `require('../../out/main.cjs')` で本物のアプリを起こし、ウィンドウの `webContents.executeJavaScript` で操作し、1 件ごとに `ok <名前>` か `FAIL <名前> — <理由>` を出して、失敗があれば status 1 で終わる。`npm run smoke` は `KONAI_NOTE_STEPS`（既定はすべて）を順に回す。

- [ ] **Step 1: 土台を作る。** konai-draw の `package.json`・`tsconfig*.json`・`scripts/build.mjs` を写して直す：`name: "konai-note"`、`version: "0.1.0"`、`main: "out/main.cjs"`、`engines.node: ">=22.18"`、scripts は `build`・`typecheck`（3 つの tsconfig）・`start`（`npm run build && electron .`）・`test`（`npm run typecheck && node --test "tests/**/*.test.ts"`）・`smoke`。`tsconfig.json` の include は `src/core/**/*.ts`・`tests/core/**/*.ts`、`tsconfig.main.json` は `src/main/*.ts`・`tests/main/**/*.ts`、`tsconfig.renderer.json` は `src/*.ts`・`src/editor/**/*.ts`。esbuild は `src/app.ts` を `out/app.js`（esm、browser。CSS の import は `out/app.css` に出る）にまとめる。`npm i -E @milkdown/crepe@7.27.0 @milkdown/kit@7.27.0`、開発用に `electron@^45.0.0 typescript@^7.0.2 esbuild@^0.28.2 @types/node@^22`。
- [ ] **Step 2: `tests/core/text.test.ts` を書く（まだ失敗する）。**
  ```ts
  test('BOM・CRLF・front matter を外して、同じ形に戻す', () => {
    const t = '\uFEFF---\r\ntitle: a\r\n---\r\n# 見出し\r\n\r\n本文\r\n';
    const w = unwrap(t);
    assert.deepEqual(w, { bom: true, eol: '\r\n', frontMatter: '---\ntitle: a\n---\n', body: '# 見出し\n\n本文\n' });
    assert.equal(wrap(w, w.body), t);
  });
  test('front matter が無ければ空文字', () => assert.equal(unwrap('# a\n').frontMatter, ''));
  test('先頭でない --- は front matter ではない', () => assert.equal(unwrap('a\n\n---\n\nb\n').frontMatter, ''));
  test('閉じていない --- は front matter ではない', () => assert.equal(unwrap('---\ntitle: a\n').frontMatter, ''));
  test('最後に改行が無いファイルも、そのまま戻る', () => { const t = '# a\n\nb'; assert.equal(wrap(unwrap(t), unwrap(t).body), t); });
  test('body を差し替えると、改行は元の種類で書かれる', () => assert.equal(wrap(unwrap('a\r\n'), 'b\n\nc\n'), 'b\r\n\r\nc\r\n'));
  ```
- [ ] **Step 3: `npm test` → `unwrap` が無いので FAIL。**
- [ ] **Step 4: `src/core/text.ts` を実装し、`npm test` → PASS。**
- [ ] **Step 5: 最小のアプリ。** `src/main/main.ts`（konai-draw の `createWindow` と同じ設定のウィンドウ 1 つ。`src/index.html` を読む）、`src/main/preload.ts`（空の `window.konaiNote = {}`）、`src/index.html`（Global Constraints の CSP の meta、`out/app.css`、`out/app.js`、`<div id="app">`）、`src/app.ts`（`#app` に `createPane` で `# konai-note` を出し、`debug.ts` を入れる）、`src/editor/preview.ts`、`src/editor/debug.ts`。Crepe の CSS は `@milkdown/crepe/theme/common/style.css` と `@milkdown/crepe/theme/frame.css` を `app.ts` から import する。`npm start` でウィンドウに見出しが出て、打てることを目で確かめる。
- [ ] **Step 6: 往復の材料を作る。** `tests/fixtures/roundtrip/` に次の 12 個（どれも LF、UTF-8、BOM なし。CRLF と BOM は `text.ts` が受け持つので、ここには置かない）。各ファイルの 1 行目のコメントは付けない。打つ場所（anchor）は `scripts/smoke/main.cjs` の表に書く。

  | ファイル | 中身 |
  |---|---|
  | `ai-doc.md` | AI が書いた設計書ふうの 80 行ほど。`#`〜`###`、`*` の箇条書きと `-` の箇条書きが混ざる、`1.` だけで番号を振ったリスト、`__太字__` と `**太字**`、行末の空白 2 つの改行、途中で折り返した段落 |
  | `table-aligned.md` | 空白で桁をそろえた表（`:---`・`:---:`・`---:`）と、そろえていない表。セルに `` `code` ``・`\|`・日本語 |
  | `nested-list.md` | 3 段の入れ子（2 つ空白と 4 つ空白の字下げが混ざる）、リストの中の段落とコード |
  | `task-list.md` | `- [ ]`・`- [x]`・`* [ ]` |
  | `code.md` | `` ``` `` と `~~~` の囲み（言語あり・なし）、字下げのコード、囲みの中の `` ``` `` |
  | `links-images.md` | `[a](b.md)`、`[a][ref]` と定義、`<https://example.com>`、`![図](../asset/a.png "題")`、脚注 `[^1]` |
  | `html.md` | 行の中の `<br>`・`<kbd>`、`<details>` のブロック、`<!-- コメント -->` |
  | `japanese.md` | 全角の記号、`「」`、全角空白、絵文字、半角カナ、`＊`、長い 1 行 |
  | `escapes.md` | `\*`・`\_`・`snake_case_word`・`2 * 3 * 4`・`<` と `&`・行頭の `1\.`・`#hashtag` |
  | `quote-rule.md` | `>` の引用（入れ子、中にリスト）、`---`・`***`・`___` の区切り線、`Setext` の見出し（`===`） |
  | `spacing.md` | 空行が 2〜3 行続く所、見出しの前後に空行が無い所、行末の空白 |
  | `no-trailing-newline.md` | 最後に改行が無い |
- [ ] **Step 7: スモークテスト `roundtrip` を書く。** `scripts/run-smoke.mjs`、`scripts/smoke/main.cjs`。材料ごとに 2 件：
  1. `roundTrip(body) === body` → `ok roundtrip:<名前>:same`。
  2. `typeAfter(body, anchor, 'X')` の結果 `r` について、`body` を空行で区切ったかたまりのうち anchor を含むものを `block`、その前を `before`、後ろを `after` として、`r.startsWith(before) && r.endsWith(after) && r !== body` → `ok roundtrip:<名前>:block`。
  anchor は材料ごとに 2 か所（ふつうの段落の中と、その材料の主役＝表のセル・リストの項目・引用の中など）。失敗したら、違いの最初の 200 文字を理由に出す。
- [ ] **Step 8: `npm run smoke` を回し、結果を `docs/roundtrip.md` に表で書く**（材料 × same／block、通った・通らない、通らないものは何がどう変わったか）。
- [ ] **Step 9: ゲート。** 次のとおりに振り分ける。
  - すべて通った → 先へ。
  - 通らないのが Crepe の設定で直る（箇条書きの記号、強調の記号、区切り線の書き方など、remark-stringify のオプション）→ 設定して通す。
  - `same` が通らない材料が残る、または `block` で触っていないかたまりが変わる → **ここで止まり、`docs/roundtrip.md` を添えて人に報告する。先の Task に進まない**（設計書 8.1）。
- [ ] **Step 10: Commit** — `git add -A && git commit -m "feat: the base (Electron, esbuild, Crepe) and the round-trip check"`

---

### Task 2: パスと名前（core）

**Files:**
- Create: `src/core/paths.ts`、`tests/core/paths.test.ts`

**Interfaces:**
- Produces（引数と戻り値のパスは、すべてプロジェクトからの相対・`/` 区切り。先頭に `/` を付けない。プロジェクトそのものは `''`）：
  ```ts
  export type FileKind = 'markdown' | 'image' | 'konai' | 'other'
  export function fileKind(name: string): FileKind            // .md .markdown / .png .jpg .jpeg .gif .webp .svg .bmp .avif / .konai（大文字小文字を問わない）
  export function dirname(path: string): string               // 'docs/a.md' → 'docs'、'a.md' → ''
  export function basename(path: string): string
  export function join(dir: string, name: string): string
  /** fromFile のあるフォルダから見た toFile への相対リンク。空白は %20、ほかはそのまま。 */
  export function relativeLink(fromFile: string, toFile: string): string
  /** fromFile に書かれた link が指すプロジェクト内のパス。外部（`scheme:` や `//`）、`#` だけ、プロジェクトの外は null。`#…` と `?…` は落とし、%xx は戻す。 */
  export function resolveLink(fromFile: string, link: string): string | null
  export function isExternal(link: string): boolean           // http: https: // で始まる
  /** taken に無い名前。'a.png' が有れば 'a-2.png'、それも有れば 'a-3.png'。比べるときは大文字小文字を問わない。 */
  export function uniqueName(name: string, taken: ReadonlySet<string>): string
  /** フォルダが先、あとは名前順（`Intl.Collator('ja', { numeric: true, sensitivity: 'base' })`）。 */
  export function compareEntries(a: { name: string; dir: boolean }, b: { name: string; dir: boolean }): number
  /** ファイル名として使えるか。空、`/` `\` を含む、`.` `..`、Windows で使えない字（`<>:"|?*`）や末尾の `.`・空白は不可。 */
  export function validName(name: string): boolean
  ```

- [ ] **Step 1: テストを書く。**
  ```ts
  test('relativeLink', () => {
    assert.equal(relativeLink('docs/api.md', 'asset/hoge.png'), '../asset/hoge.png');
    assert.equal(relativeLink('README.md', 'asset/hoge.png'), 'asset/hoge.png');
    assert.equal(relativeLink('docs/a/b.md', 'docs/c.md'), '../c.md');
    assert.equal(relativeLink('docs/api.md', 'asset/構成 図.png'), '../asset/構成%20図.png');
  });
  test('resolveLink', () => {
    assert.equal(resolveLink('docs/api.md', '../asset/hoge.png'), 'asset/hoge.png');
    assert.equal(resolveLink('docs/api.md', 'requirements.md#概要'), 'docs/requirements.md');
    assert.equal(resolveLink('docs/api.md', '../asset/構成%20図.png'), 'asset/構成 図.png');
    assert.equal(resolveLink('README.md', '../../etc/passwd'), null);
    assert.equal(resolveLink('README.md', 'https://example.com/a.png'), null);
    assert.equal(resolveLink('README.md', '#top'), null);
    assert.equal(resolveLink('docs/api.md', '/asset/a.png'), 'asset/a.png');   // 先頭の / はプロジェクトの先頭
  });
  test('uniqueName', () => {
    assert.equal(uniqueName('a.png', new Set()), 'a.png');
    assert.equal(uniqueName('a.png', new Set(['A.PNG'])), 'a-2.png');
    assert.equal(uniqueName('a.png', new Set(['a.png', 'a-2.png'])), 'a-3.png');
    assert.equal(uniqueName('メモ', new Set(['メモ'])), 'メモ-2');
  });
  test('fileKind', () => { assert.equal(fileKind('A.MD'), 'markdown'); assert.equal(fileKind('x.PNG'), 'image'); assert.equal(fileKind('x.konai'), 'konai'); assert.equal(fileKind('x.ts'), 'other'); });
  test('compareEntries', () => {
    const names = [{ name: 'b.md', dir: false }, { name: 'docs', dir: true }, { name: 'a10.md', dir: false }, { name: 'a2.md', dir: false }].sort(compareEntries).map((e) => e.name);
    assert.deepEqual(names, ['docs', 'a2.md', 'a10.md', 'b.md']);
  });
  test('validName', () => { for (const n of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'a.', 'a ']) assert.equal(validName(n), false); assert.equal(validName('設計書.md'), true); });
  ```
- [ ] **Step 2: `npm test` → FAIL。**
- [ ] **Step 3: `src/core/paths.ts` を実装。**
- [ ] **Step 4: `npm test` → PASS。**
- [ ] **Step 5: Commit** — `feat: paths and names (relative links, resolving, unique names, kinds)`

---

### Task 3: プロジェクトのファイル操作と窓口（main）

**Files:**
- Create: `src/core/api.ts`、`src/main/projectFs.ts`、`src/main/args.ts`、`tests/main/projectFs.test.ts`、`tests/main/args.test.ts`
- Modify: `src/main/main.ts`、`src/main/preload.ts`

**Interfaces:**
- Produces（`src/core/api.ts`）：
  ```ts
  export interface Entry { name: string; path: string; dir: boolean }
  export type FileContent =
    | { kind: 'text'; text: string }
    | { kind: 'binary' }
    | { kind: 'notUtf8' }
    | { kind: 'tooLarge'; bytes: number }
    | { kind: 'missing' }
  export type View = 'preview' | 'source' | 'split'
  export interface Opened { root: string | null; rootName: string; file: string | null }   // root は OS の絶対パス（表示用）
  export interface KonaiNoteApi {
    opened(): Promise<Opened>
    pickFolder(): Promise<Opened | null>                     // 選んだら、そのフォルダが開いたフォルダになる
    list(dir: string): Promise<Entry[]>                      // 並べ済み。'.git' は含まない
    read(path: string): Promise<FileContent>
    write(path: string, text: string): Promise<void>
    writeBytes(path: string, bytes: Uint8Array): Promise<void>
    create(path: string, dir: boolean): Promise<void>        // 既にあれば失敗
    rename(from: string, to: string): Promise<void>          // to が既にあれば失敗
    trash(path: string): Promise<void>
    confirm(message: string, okLabel: string): Promise<boolean>
    openWithOs(path: string): Promise<void>
    onChanged(cb: (paths: string[]) => void): void           // Task 6
  }
  ```
  失敗は reject（`Error.message` は英語の短い理由。画面は対訳表の文言を出す）。
- Produces（`src/main/projectFs.ts`。electron を import しない）：
  ```ts
  export const MAX_TEXT_BYTES = 5 * 1024 * 1024
  /** rel をプロジェクトの中の絶対パスにする。外に出る・絶対パス・NUL を含むものは null。実体（symlink をたどった先）が外でも null。 */
  export function inside(root: string, rel: string): Promise<string | null>
  export function list(root: string, dir: string): Promise<Entry[]>
  export function read(root: string, rel: string): Promise<FileContent>
  export function write(root: string, rel: string, text: string): Promise<void>     // 一時ファイルに書いてから rename
  export function writeBytes(root: string, rel: string, bytes: Uint8Array): Promise<void>  // 途中のフォルダが無ければ作る
  export function create(root: string, rel: string, dir: boolean): Promise<void>
  export function rename(root: string, from: string, to: string): Promise<void>
  ```
  `read`：MAX_TEXT_BYTES を超えたら `tooLarge`。先頭 8000 バイトに NUL があれば `binary`。`new TextDecoder('utf-8', { fatal: true })` で失敗したら `notUtf8`。無ければ `missing`。
- Produces（`src/main/args.ts`。`node:path` と、渡された関数だけを使う）：
  ```ts
  export interface Target { root: string; file: string | null }   // root は絶対パス、file は root からの相対・/ 区切り
  /** args は Electron の実行ファイルやフラグ（`-` で始まる）を除いた残り。最初の 1 つを見る。
   *  フォルダ → そこが root。ファイル → 上へたどって最初に `.git` のあるフォルダが root、無ければファイルのあるフォルダ。
   *  引数なし・存在しない → null。 */
  export function target(args: string[], cwd: string, stat: (p: string) => 'dir' | 'file' | null): Target | null
  ```
- main の IPC は `KonaiNoteApi` の名前そのまま（`ipcMain.handle('list', …)`）。引数は `unknown` で受けて検査する。開いたフォルダは main が 1 つ持つ。起動時は `target(...)`（`cwd` は `process.env.OWD ?? process.cwd()`。AppImage は元の作業フォルダを `OWD` で渡す）、無ければ設定の `lastRoot`（Task 9。それまでは無し）。

- [ ] **Step 1: `tests/main/projectFs.test.ts` を書く**（`fs.mkdtemp` の一時フォルダで）。
  ```ts
  test('外に出るパスは読まない・書かない', async () => {
    for (const rel of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a\0b']) {
      assert.equal(await inside(root, rel), null);
      await assert.rejects(write(root, rel, 'x'));
      await assert.rejects(read(root, rel));
    }
  });
  test('外を指す symlink はたどらない', async () => { /* root/link → 一時フォルダの外。inside(root, 'link/a') === null（Windows で symlink が作れなければ skip） */ });
  test('list：フォルダが先、名前順、.git は出ない、node_modules は出る', async () => { /* → ['docs','node_modules','a2.md','a10.md'] の順、path は 'docs' など */ });
  test('read：文字・バイナリ・UTF-8 でない・大きすぎる・無い', async () => {
    assert.deepEqual(await read(root, 'a.md'), { kind: 'text', text: '# a\r\n' });           // 改行も BOM もそのまま返す
    assert.deepEqual(await read(root, 'bin.dat'), { kind: 'binary' });                        // NUL を含む
    assert.deepEqual(await read(root, 'sjis.md'), { kind: 'notUtf8' });                       // Buffer.from([0x82, 0xa0, 0x82, 0xa2])
    assert.deepEqual(await read(root, 'big.md'), { kind: 'tooLarge', bytes: MAX_TEXT_BYTES + 1 });
    assert.deepEqual(await read(root, 'none.md'), { kind: 'missing' });
  });
  test('write は中身をそのまま書き、一時ファイルを残さない', async () => { /* 書いたあと readdir に余分なファイルが無い */ });
  test('create・rename は、既にある名前には失敗する', async () => { /* assert.rejects */ });
  test('writeBytes は途中のフォルダを作る', async () => { /* 'asset/a.png' */ });
  ```
- [ ] **Step 2: `tests/main/args.test.ts` を書く。**
  ```ts
  const stat = (p: string) => ({ '/w/proj': 'dir', '/w/proj/.git': 'dir', '/w/proj/docs': 'dir', '/w/proj/docs/api.md': 'file', '/w/solo/a.md': 'file', '/w/solo': 'dir' } as const)[p] ?? null;
  test('フォルダ', () => assert.deepEqual(target(['.'], '/w/proj', stat), { root: '/w/proj', file: null }));
  test('ファイル：.git のあるフォルダが root', () => assert.deepEqual(target(['docs/api.md'], '/w/proj', stat), { root: '/w/proj', file: 'docs/api.md' }));
  test('ファイル：.git が無ければ、そのフォルダ', () => assert.deepEqual(target(['a.md'], '/w/solo', stat), { root: '/w/solo', file: 'a.md' }));
  test('無い・引数なし', () => { assert.equal(target(['nope'], '/w/proj', stat), null); assert.equal(target([], '/w/proj', stat), null); });
  ```
  （Windows でも通るよう、テストの中では `path.posix` を使う形に `target` を作るか、期待値を `path.resolve` で作る。どちらかに決めて両 OS の CI で通す。）
- [ ] **Step 3: `npm test` → FAIL。**
- [ ] **Step 4: `projectFs.ts`・`args.ts` を実装し、`npm test` → PASS。**
- [ ] **Step 5: main と preload につなぐ。** `ipcMain.handle` を `KonaiNoteApi` の分だけ。`trash` は `shell.trashItem`、`confirm` は `dialog.showMessageBox`（ボタンは okLabel と「キャンセル／Cancel」、既定はキャンセル）、`openWithOs` は `shell.openPath`、`pickFolder` は `dialog.showOpenDialog({ properties: ['openDirectory'] })`。preload は `contextBridge.exposeInMainWorld('konaiNote', …)`。`src/app.ts` 側に `declare global { interface Window { konaiNote: KonaiNoteApi } }`。
- [ ] **Step 6: `npm run typecheck` → エラーなし。Commit** — `feat: the project's files behind window.konaiNote (inside the folder only)`

---

### Task 4: 画面の骨組み：一覧と、押したものを開く

**Files:**
- Create: `src/editor/shell.ts`、`src/editor/tree.ts`、`src/editor/viewers.ts`、`src/editor/note.ts`、`src/core/i18n.ts`（この Task で使う文言だけ。形は Task 9 の Interfaces）
- Modify: `src/app.ts`、`src/style.css`、`src/index.html`、`src/main/main.ts`（`konai-asset:` プロトコル）、`scripts/smoke/main.cjs`、`src/editor/debug.ts`

**Interfaces:**
- Consumes: `KonaiNoteApi`、`fileKind`、`createPane`、`unwrap`／`wrap`。
- Produces（`src/editor/note.ts`）：
  ```ts
  export interface Note {
    readonly path: string
    readonly dirty: boolean          // 保存前の内容がある
    text(): string                   // いまの内容を、ファイルに書く形（wrap 済み）で
    flush(): Promise<void>           // Task 6。この Task では何もしない
    close(): Promise<void>           // flush してから片付ける
  }
  export function openNote(host: HTMLElement, path: string, fileText: string): Promise<Note>
  ```
- Produces（`src/editor/shell.ts`）：`export function startShell(app: HTMLElement): Promise<void>`。`opened()` を見て、フォルダが無ければ「フォルダを開く」の案内（ボタン → `pickFolder`）。あれば左に一覧、`file` があればそれを開く。右に出すものは 1 つ：`open(path)` が前のものを `close()` してから種類で振り分ける。
  - `markdown` → `read` が `text` なら `openNote`。
  - `image` → `<img src="konai-asset://p/<encodeURI(path)>">`（`viewers.ts`）。
  - `konai` → 「konai-draw の図です（フェーズ 2 で開けるようになります）」。
  - `other` → `read` が `text` なら、選べるが打てない `<pre>`（`viewers.ts`）。
  - `binary`・`notUtf8`・`tooLarge`・`missing` → それぞれの文言と「既定のアプリで開く」ボタン（`missing` には出さない）。
- Produces（`src/editor/tree.ts`）：`export function createTree(host: HTMLElement, on: { open(path: string): void }): { refresh(dir?: string): Promise<void>; select(path: string): void }`。フォルダは押したときに `list` する（開いたフォルダは覚えておく）。`node_modules` と `.` で始まる名前は薄く出す。キーボード：↑↓ で移動、→← で開く・閉じる、Enter で開く。
- `konai-asset:`：`protocol.registerSchemesAsPrivileged`（`standard: true, secure: true`）と `protocol.handle('konai-asset', …)`。`konai-asset://p/<path>` を `inside(root, path)` で絶対パスにして `net.fetch(pathToFileURL(...))`。外・無いものは 404。画像の種類（`fileKind === 'image'`）以外は 403。
- 配置（設計書 6.2 とモック）：ウィンドウ ＝ 左（幅 250px）＋右、下に高さ 26px の帯（左に保存の状態とパス、右に設定。中身は Task 6・9）。左の上にプロジェクト名（フェーズ 1 では押すと「フォルダを開く…」だけ）。右の上に高さ 34px の帯（開いているファイル名、右端に表示の切り替えと左を閉じるボタン。Task 7）。
- **左を閉じる・開く**：ボタンと Ctrl+Shift+L（macOS は Cmd+Shift+L）。Ctrl+B はノートの太字のまま。状態は Task 9 で設定に入れる（それまでは覚えない）。
- **メニューバー**（main の `buildMenu(lang)`）：ファイル（フォルダを開く…、終了）、編集（元に戻す・やり直す・切り取り・コピー・貼り付け・すべて選択。Electron の role）、表示（左の一覧を開く・閉じる）。あとの Task で、保存（Task 6）、表示の切り替えと検索（Task 7）、文字の大きさ・言語・テーマ（Task 9）を足す。
- `debug.ts` に足す：`open(path: string): Promise<void>`、`state(): { file: string | null; kind: string; dirty: boolean; view: View; text: string | null; tree: string[] }`（`tree` は見えている行のパス）。

- [ ] **Step 1: スモークテスト `open` を書く（まだ失敗する）。** 一時フォルダに `docs/api.md`（`# API\n`）・`asset/a.png`（1×1 の PNG）・`src/x.ts`・`bin.dat`（NUL 入り）・`sjis.md`・`.git/HEAD` を作り、引数にそのフォルダを渡して起動。
  - `state().tree` に `asset`・`docs`・`src`・`bin.dat`・`sjis.md` があり、`.git` が無い。
  - `open('docs/api.md')` → `kind === 'markdown'`、`text === '# API\n'`。
  - `open('asset/a.png')` → 右に `img` があり `naturalWidth === 1`。
  - `open('src/x.ts')` → `pre` に中身があり、`contenteditable` でない。
  - `open('bin.dat')`・`open('sjis.md')` → それぞれの文言が出て、落ちない。
  - `docs/api.md` を引数にして起動 → `state().file === 'docs/api.md'`（`.git` のあるフォルダが開く）。
  - Ctrl+Shift+L を送る → 左の幅が 0。もう一度 → 250。
  - ノートで文字を選んで Ctrl+B を送る → 太字になり、左の幅は変わらない。
- [ ] **Step 2: `KONAI_NOTE_STEPS=open npm run smoke` → FAIL。**
- [ ] **Step 3: 実装**（shell、tree、viewers、note、`konai-asset:`、CSS）。
- [ ] **Step 4: `npm run smoke` → `roundtrip` も `open` も ok。`npm start -- <手元のリポジトリ>` で目でも確かめる（`node_modules` のあるフォルダを開いて、すぐ出ること）。**
- [ ] **Step 5: Commit** — `feat: the window (the file list, the note, viewers for pictures and text)`

---

### Task 4.5: 最小限の CI（Task 10 から前倒し。2026-12-27）

画面を作り進める前に、Linux と Windows の両方で確かめられるようにする。配布物（AppImage、Windows 版）、リリース、起動時間は Task 10 のまま。

**Files:**
- Create: `.github/workflows/ci.yml`

- `feat/phase1` と `main` への push で走る（PR は使わない）。`ubuntu-latest` と `windows-latest`、Node 22。権限は `contents: read` だけ。
- `npm ci` → `npm test`（型と単体テスト）→ `npm run build` → `npm run smoke`（Linux は `xvfb-run -a` と、konai-draw と同じ sysctl の 1 行）。
- **CI に置くのは、結果が毎回同じになるものだけ**：型、core の単体テスト、往復テスト、一時フォルダでのファイル操作、ビルド。時間待ち・ファイル監視の通知・フォーカス・描画に頼るテストは、Windows の CI の必須にしない。ロジックは時計や監視を差し替えて単体テストで確かめ、実物の動きは実機で確かめる。
- Windows で落ちたら、不具合か不安定かを切り分ける。毎回同じ所で落ちるなら直す。再実行で通るなら原因を 1 回は調べ、安定しないテストは待ち時間を延ばしたり再試行で隠したりせず、Windows の CI から外して `docs/e2e.md`（実機で確かめること）に移す。黙って消さない。
- **これ以後の Task は、必須にした CI が Linux と Windows の両方で緑になってから完了とする。**

- [ ] **Step 1: `ci.yml` を入れて push し、両方が緑になるまで直す。**
- [ ] **Step 2: Commit** — `ci: types, tests, build and the smoke test on Linux and Windows, on every push`

---

### Task 5: 新規・名前の変更・削除

**Files:**
- Modify: `src/editor/tree.ts`、`src/editor/shell.ts`、`src/core/i18n.ts`、`src/style.css`、`scripts/smoke/main.cjs`、`src/editor/debug.ts`

**Interfaces:**
- Consumes: `create`・`rename`・`trash`・`confirm`、`validName`、`join`・`dirname`。
- 一覧の右クリックメニュー（と、選んだ行でのキー）：新規ノート、新規フォルダ、名前の変更（F2）、削除（Delete）、既定のアプリで開く。何もない所の右クリックは、プロジェクトの先頭に新規。
- 新規・名前の変更は、一覧の行がその場で入力欄になる。Enter で決定、Esc でやめる。新規ノートは拡張子が無ければ `.md` を付ける。`validName` に通らない・既にある名前は、入力欄の下に理由を出して決定させない。
- 削除は `confirm`（「〇〇をごみ箱に移しますか？」）のあと `trash`。開いているノート（またはその上のフォルダ）を消したら、右を空にする。名前を変えたら、開いているノートは新しいパスで開き直す（保存前の内容は、変える前に `flush`）。
- `debug.ts` に足す：`treeAction(action: 'newNote' | 'newFolder' | 'rename' | 'delete', path: string, name?: string): Promise<string | null>`（入力欄に name を入れて Enter まで。出た理由があれば返す）。`confirm` はスモークテストでは `KONAI_NOTE_CONFIRM=yes` のとき常に true を返す（main 側）。

- [ ] **Step 1: スモークテスト `files` を書く。**
  - `treeAction('newNote', 'docs', 'メモ')` → ディスクに `docs/メモ.md`（空）があり、それが開いている。
  - `treeAction('newNote', 'docs', 'メモ')` をもう一度 → 理由が返り、ファイルは増えない。
  - `treeAction('newNote', 'docs', 'a/b')` → 理由が返る。
  - `treeAction('rename', 'docs/メモ.md', 'memo.md')` → `docs/memo.md` があり、`state().file === 'docs/memo.md'`。
  - `treeAction('newFolder', '', 'notes')` → フォルダがある。
  - `treeAction('delete', 'docs/memo.md')` → ディスクに無く、`state().file === null`。
- [ ] **Step 2: → FAIL。Step 3: 実装。Step 4: `npm run smoke` → すべて ok。**
- [ ] **Step 5: Commit** — `feat: new note, new folder, rename and delete in the file list`

---

### Task 6: 保存と、外での変更

**Files:**
- Create: `src/main/watch.ts`、`tests/main/watch.test.ts`
- Modify: `src/editor/note.ts`、`src/editor/shell.ts`、`src/editor/tree.ts`、`src/main/main.ts`、`src/main/preload.ts`、`src/core/i18n.ts`、`scripts/smoke/main.cjs`、`src/editor/debug.ts`

**Interfaces:**
- Produces（`src/main/watch.ts`）：
  ```ts
  /** root の下の変更を、相対・/ 区切りのパスの一覧にまとめて知らせる。`.git/` と `node_modules/` の下は知らせない。
   *  150ms のあいだに来たものは 1 回にまとめ、同じパスは 1 つにする。返り値を呼ぶと止まる。 */
  export function watch(root: string, cb: (paths: string[]) => void): () => void
  ```
  `fs.watch(root, { recursive: true })`。エラー（フォルダが消えた等）は握って止まるだけ。開いたフォルダが替わったら止めて付け直す。main は `webContents.send('changed', paths)`、preload の `onChanged` が受ける。
- `note.ts` の決まり：
  - `disk`：最後に読んだ、または書いたファイルの中身（文字列）。
  - **保存**：内容が変わってから 800ms 後に `flush()`。Ctrl+S（Cmd+S）ですぐ。`flush()` は `text() === disk` なら何もしない。書けたら `disk = text()`。失敗したら下の帯に出し、内容は保ったまま、次の変更でまた試す。
  - **変換中は待つ**：`compositionstart`〜`compositionend` のあいだは、保存も読み直しも始めない（終わってから行う）。
  - **切り替え・終了**：`close()` は `flush()` を待つ。ウィンドウを閉じるとき、main は konai-draw と同じ形（`flush` を送り、`flushed` を待つ。待つのは最大 3 秒）。
  - **外で変わった**（`onChanged` に自分のパスが来た）→ `read` する。
    - 中身が `disk` と同じ → 何もしない（自分の書き込み）。
    - 保存前の内容が無い（`text() === disk`）→ 読み直す：`disk` を新しくし、新しい EditorPane を作る。カーソル（文書の中の位置。新しい文書の長さで切り詰める）とスクロール位置を戻す。
    - 保存前の内容がある → 右の上に帯：「このノートは外で変更されました」＋［読み直す］［自分の内容を残す］。答えるまで自動保存を止める。［読み直す］は上と同じ。［自分の内容を残す］は `disk` を新しい中身にして、すぐ `flush()`（自分の内容で上書き）。
    - `missing` → 帯：「このノートは外で削除されたか、名前が変わりました」＋［このまま保存する］（`write` で作り直す）。打った内容は画面に残す。自動保存は止める。
  - 下の帯の左：`保存済み`／`保存中…`／`未保存`／`保存できません`。
- 一覧：`onChanged` で来たパスの親フォルダのうち、開いているものだけ `refresh(dir)`。
- `debug.ts` に足す：`type(text: string): Promise<void>`（いまのノートの末尾に打つ）、`bar(): string | null`（出ている帯の種類 `'changed' | 'missing' | null`）、`barAction(which: 'reload' | 'keep' | 'save'): Promise<void>`。

- [ ] **Step 1: `tests/main/watch.test.ts`。** 一時フォルダで `watch` を始め、`a.md` を書く → 1 秒以内に `['a.md']` を含む知らせが 1 回。`.git/x` と `node_modules/y/z` を書く → 500ms 待っても来ない。`docs/b.md` を続けて 3 回書く → `docs/b.md` は 1 回の知らせに 1 つ。止めたあとは来ない。
- [ ] **Step 2: スモークテスト `save` を書く。**
  - `open('docs/api.md')`、`type('追記')` → 2 秒以内にディスクの中身が `# API\n\n追記\n`、`state().dirty === false`。
  - 何も打たずに 2 秒 → ファイルの更新時刻が変わらない（書いていない）。
  - CRLF・BOM・front matter 付きのファイルを開いて 1 文字打つ → 書かれたファイルは BOM で始まり、改行はすべて CRLF、front matter はそのまま。
  - 保存前の内容が無いとき、外から書き換える → 1 秒以内に `state().text` が新しい中身。`bar() === null`。
  - `type('X')` の直後（800ms より前）に外から書き換える → `bar() === 'changed'`。`barAction('keep')` → ディスクは自分の内容。もう一度同じことをして `barAction('reload')` → `state().text` は外の中身。
  - `type('Y')` の直後に `open('README.md')` → ディスクの `docs/api.md` に Y が入っている（Review Focus 2）。
  - 開いているノートを外から消す → `bar() === 'missing'`、落ちない、`state().text` は残る。`barAction('save')` → ファイルが戻る（Review Focus 3）。
  - `compositionstart` を送って `type` 相当の変更 → 2 秒待っても書かれない。`compositionend` → 書かれる（Review Focus 5）。
  - 外から `docs/new.md` を作る → `state().tree` に出る。
- [ ] **Step 3: → FAIL。Step 4: 実装。Step 5: `npm test && npm run smoke` → すべて通る。**
- [ ] **Step 6: Commit** — `feat: saving by itself, and following changes made outside (reload, or ask when there is unsaved text)`

---

### Task 6.5: 既定のアプリで開く種類、大きなファイルの計測、Windows の持ち運び版（2026-12-27 に追加）

**Files:**
- Create: `src/core/openKind.ts`、`tests/core/openKind.test.ts`、`scripts/measure-large.mjs`、`docs/large-files.md`、`.github/workflows/windows-build.yml`
- Modify: `src/core/api.ts`、`src/main/main.ts`、`src/main/preload.ts`、`src/main/projectFs.ts`、`src/editor/viewers.ts`、`src/editor/shell.ts`、`src/editor/tree.ts`、`src/core/i18n.ts`、`scripts/smoke/main.cjs`、`package.json`、`docs/e2e.md`

**Interfaces:**
- Produces（`src/core/openKind.ts`）：
  ```ts
  /** 既定のアプリで開いてよい種類か。拡張子で決める（大文字小文字を問わない）。'open' は開く、'reveal' はフォルダで表示するだけ。 */
  export function openKind(name: string): 'open' | 'reveal'
  ```
  `open` にするのは、決めた一覧にある拡張子だけ：PDF、画像（`fileKind === 'image'` と `.ico` `.tif` `.tiff` `.heic`）、音声・動画（`.mp3` `.wav` `.ogg` `.flac` `.m4a` `.mp4` `.mov` `.webm` `.mkv` `.avi`）、Office と OpenDocument（`.doc` `.docx` `.xls` `.xlsx` `.ppt` `.pptx` `.odt` `.ods` `.odp`）、文字（`.txt` `.md` `.markdown` `.csv` `.tsv` `.json` `.yaml` `.yml` `.toml` `.log`）、`.zip`、`.konai`。**ほかはすべて `reveal`**：`.exe` `.bat` `.cmd` `.com` `.msi` `.ps1` `.vbs` `.js` `.jar` `.lnk` `.scr` `.sh` `.desktop` `.app` `.html` `.htm` `.svg` `.xml` を含む、一覧に無い拡張子、拡張子なし、末尾が `.` や空白の名前。（`.svg` は画像として右に出すが、既定のアプリ＝ブラウザでスクリプトが動くので `reveal`。`.xml` も同じ理由で `reveal`。）
- `KonaiNoteApi`：`openWithOs(path)` は、main が実体（symlink をたどった先）の名前で `openKind` を調べ、`open` のときだけ `shell.openPath`。`reveal` なら reject。足す：`revealInFolder(path: string): Promise<void>`（`shell.showItemInFolder`。プロジェクトの中だけ）。
- 画面：「既定のアプリで開く」を出す所（右の表示、一覧の右クリック）は、`openKind` が `reveal` なら「フォルダで表示」を出す。画面側の判定は表示のためだけで、止めるのは main。
- `read` の `heldBytes`：負でない安全な整数だけを受け、上限 64MB で切る（`NaN`・`Infinity` で 5MB の制限が外れない）。
- **計測**（`scripts/measure-large.mjs`。CI では回さない）：1MB・3MB・5MB の Markdown（見出し・段落・リスト・表・コードが混ざる、現実に近い文書）で、開くまでの時間、末尾に 1 文字打ってから画面に出るまでの時間（10 回の中央値）、保存にかかる時間を測り、`docs/large-files.md` に PC・OS・数字を書く。打つ遅れが 100ms を超える大きさがあれば、案（上限を下げる、大きいものはソース表示で開く）を同じファイルに書く。
- **Windows の持ち運び版**（`.github/workflows/windows-build.yml`）：`workflow_dispatch` と、`build/windows` ブランチへの push でだけ走る（main に workflow が入るまでは手動実行が選べないため。`feat/phase1` や `main` への push では走らない）。`windows-latest`、権限は `contents: read`。`npm ci` → `npm test` → `npm run build` → electron-builder で portable（`--publish never`、インストール不要の `konai-note-<版>-<commit の先頭 7 文字>-portable.exe`）→ `actions/upload-artifact`。リリースは作らない。アプリの「ヘルプ > konai-note について」（メニュー）に版と commit を出す（ビルド時に esbuild の `define` で埋める。開発中は `dev`）。`package.json` に `build`（Task 10 の Interfaces のとおり。`win.target` はここでは `portable` だけ使う）と `electron-builder` を入れる。

- [ ] **Step 1: `tests/core/openKind.test.ts`** — 一覧の種類は `open`、`.exe` `.BAT` `.lnk` `.sh` `.desktop` `.svg` `README`（拡張子なし）`a.pdf.exe` `a.txt.` `a.txt ` `x.unknown` は `reveal`。`tests/main/projectFs.test.ts` に、`safe.txt` という名前の symlink が `run.sh` を指すとき実体の名前で判定されること、`heldBytes` に `NaN`・`Infinity`・負・小数を渡しても 5MB を超えるファイルが `tooLarge` になること。
- [ ] **Step 2: → FAIL。Step 3: 実装。Step 4: スモークテスト `open` に、`.sh` と拡張子なしのファイルで「フォルダで表示」が出て `openWithOs` が reject されること、`.pdf` で「既定のアプリで開く」が出ること（実際には起動しない。main の `shell.openPath` をスモークテストでは差し替える）を足す。`npm test && npm run smoke` → すべて通る。**
- [ ] **Step 5: 計測して `docs/large-files.md` を書く。**
- [ ] **Step 6: `windows-build.yml` を入れ、`build/windows` に push して artifact ができることを確かめる。`docs/e2e.md` に、Windows の実機で確かめること（起動のしかた、打つ、日本語入力、保存、外での変更、ごみ箱）を書く。**
- [ ] **Step 7: Commit** — `feat: only known kinds open with the OS (others are shown in their folder); large files measured; a portable Windows build by hand`

---

### Task 7: 表示の切り替え（プレビュー・ソース・並べる）と、ファイル内検索

**Files:**
- Create: `src/editor/source.ts`、`src/editor/findBar.ts`、`src/core/find.ts`、`tests/core/find.test.ts`
- Modify: `src/editor/note.ts`、`src/editor/shell.ts`、`src/style.css`、`src/core/i18n.ts`、`scripts/smoke/main.cjs`、`src/editor/debug.ts`、`package.json`

**Interfaces:**
- 依存を足す（`npm i -E`）：`codemirror`、`@codemirror/state`、`@codemirror/view`、`@codemirror/commands`、`@codemirror/lang-markdown`、`@codemirror/search`。Crepe が既に連れてきている版と同じものが入ること（`npm ls @codemirror/state` が 1 つだけ）。
- Produces（`src/editor/source.ts`）：
  ```ts
  export interface SourcePane { getText(): string; onChange(cb: () => void): void; onScroll(cb: (ratio: number) => void): void; focus(): void; destroy(): void }
  /** text は unwrap していない、ファイルの中身から BOM と CRLF だけ直したもの（front matter は見える・直せる）。 */
  export function createSource(host: HTMLElement, text: string): SourcePane
  ```
  行の折り返しあり、行番号なし、Markdown の色付け、undo/redo、`@codemirror/search` の検索（Ctrl+F）。
- `Note` に足す：`setView(view: View): Promise<void>`、`readonly view: View`。
  - **プレビュー**：EditorPane だけ。
  - **ソース**：SourcePane だけ。
  - **並べる**：左に SourcePane（打てる）、右に EditorPane（`setReadonly(true)`）。左が変わって 200ms 後に、右を新しい EditorPane に作り直す。スクロールは割合で合わせる（左を動かすと右が動く。右を動かしても左は動かさない）。
  - 切り替えるとき、いまの内容を次の表示に渡す（プレビュー → ソースは `text()`、ソース → プレビューは `unwrap` して新しい EditorPane）。**内容が変わっていなければ `text()` は切り替えの前後で同じ**（往復で書き換わらない）。undo の履歴は切り替えで消えてよい。
  - `text()`・`dirty`・保存・外での変更は、どの表示でも Task 6 と同じに動く（ソースと並べるでは SourcePane の中身が正）。
- 右の上の帯に 3 つのボタン（プレビュー／ソース／並べる）。Ctrl+/（Cmd+/）で順に切り替える。選んだ表示は Task 9 で設定に入れる。
- Produces（`src/core/find.ts`）：`export function findAll(text: string, query: string): number[]`（大文字小文字を問わない。全角・半角はそのまま比べる。空の query は `[]`。重ならない一致の始まりの位置）。
- **検索**（Ctrl+F）：ソースと並べるでは CodeMirror の検索。プレビューでは `findBar.ts`：右の上に小さな帯（入力欄、`n / m`、前へ・次へ、閉じる）。EditorPane の `root` の文字ノードを順に見て `findAll` で一致を探し、CSS Custom Highlight API（`CSS.highlights`）で色を付け、今の一致へ `scrollIntoView`。Enter で次、Shift+Enter で前、Esc で閉じる。文書が変わったら探し直す。
- `debug.ts` に足す：`setView(view: View): Promise<void>`、`find(query: string): Promise<number>`（一致の数）。

- [ ] **Step 1: `tests/core/find.test.ts`。**
  ```ts
  assert.deepEqual(findAll('API api Api', 'api'), [0, 4, 8]);
  assert.deepEqual(findAll('aaaa', 'aa'), [0, 2]);
  assert.deepEqual(findAll('設計書と設計', '設計'), [0, 4]);
  assert.deepEqual(findAll('abc', ''), []);
  ```
- [ ] **Step 2: スモークテスト `view` を書く。**
  - 往復の材料 12 個それぞれで：開く → `setView('source')` → `setView('split')` → `setView('preview')` → `state().text` が元のファイルと同じ、`dirty === false`。
  - `setView('source')` で `type('S')` → 2 秒以内にディスクに入る。`setView('preview')` → プレビューに S が見える。
  - `setView('split')` で `type('T')` → 1 秒以内に右のプレビューに T が見える。右は打てない（`contenteditable="false"`）。
  - プレビューで `find('api')` → 一致の数が `findAll` と同じで、`CSS.highlights.size > 0`。
- [ ] **Step 3: → FAIL。Step 4: 実装。Step 5: `npm test && npm run smoke` → すべて通る。**
- [ ] **Step 6: Commit** — `feat: three views (preview, source, side by side) and find in the note`

---

### Task 8: 画像（表示、貼り付け・ドロップ、外部の画像）

**Files:**
- Create: `src/editor/images.ts`
- Modify: `src/editor/note.ts`、`src/editor/preview.ts`、`src/main/main.ts`、`src/main/preload.ts`、`src/core/api.ts`、`src/core/i18n.ts`、`scripts/smoke/main.cjs`、`src/editor/debug.ts`

**Interfaces:**
- `KonaiNoteApi` に足す：
  ```ts
  /** 押されたときだけ呼ぶ。http/https の画像を main が取りに行き、中身を返す。画像でない・10MB を超える・失敗は null。 */
  fetchImage(url: string): Promise<{ bytes: Uint8Array; type: string } | null>
  /** ドロップされたファイルの絶対パスが、開いたフォルダの中なら、その相対パス。外なら null。 */
  relativePath(absolute: string): Promise<string | null>
  ```
  preload に `pathOf(file: File): string`（`webUtils.getPathForFile`）も足す。
- Produces（`src/editor/images.ts`）：
  ```ts
  /** ノートに書かれた画像の src を、画面に出すための URL にする。
   *  プロジェクトの中 → `konai-asset://p/<path>`。外部（isExternal）→ 「外部の画像（押すと読み込む）」の SVG の data URL。
   *  読み込み済みの外部画像 → その blob URL。それ以外（プロジェクトの外、解決できない）→ 「画像が見つかりません」の SVG。 */
  export function domUrl(noteFile: string, src: string): string
  /** 画像の中身を asset/ に置き、ノートから見た相対リンクを返す。名前は uniqueName で重ならないようにする。 */
  export function saveToAsset(noteFile: string, name: string, bytes: Uint8Array): Promise<string>
  /** 貼り付け・ドロップされたファイルを Markdown に書くリンクにする。開いたフォルダの中のファイルはコピーせず、リンクだけ。 */
  export function linkFor(noteFile: string, file: File): Promise<string>
  ```
  - `createPane` の `domUrl` は Crepe の ImageBlock の `proxyDomURL`、`onUpload` は `onUpload` に渡す（Task 1 の `PaneOptions`）。
  - 貼り付けた画像に名前が無ければ `image-<YYYYMMDD-HHmmss>.png`。
  - `asset` は開いたフォルダの直下。無ければ作る（`writeBytes` が作る）。
  - 外部の画像のプレースホルダを押すと `fetchImage` → blob URL にして、その画像だけ差し替える（同じノートを開いている間は覚えている）。
  - ソース表示に画像を貼り付け・ドロップしたときは、カーソルの位置に `![名前](リンク)` を入れる。
- Markdown の中の HTML は Crepe（DOMPurify）が無害化する。`<script>` と `on…=` が動かないことをテストで確かめる。

- [ ] **Step 1: スモークテスト `images` を書く。**
  - `docs/api.md` に `![a](../asset/a.png)` → プレビューの `img` が読めている（`naturalWidth === 1`）。
  - `debug.paste(pngBytes, null)` を `docs/api.md` で → ディスクに `asset/image-….png`、ノートに `![…](../asset/image-….png)`。`README.md` で同じことをすると `asset/…`（`../` が付かない）。
  - `debug.drop('asset/a.png' の絶対パス)` → `asset/` にファイルは増えず、リンクだけ入る。
  - 開いたフォルダの外の `x.png` を `drop` → `asset/x.png` にコピーされる。もう一度 → `asset/x-2.png`。
  - `![e](https://example.com/e.png)` → `img.src` は `data:` で始まり、起動から終わりまで main の `session.webRequest` に `https:` の要求が 1 つも来ない。
  - `<img src=x onerror="window.__pwned=1">` と `<script>window.__pwned=1</script>` を含むノートを開く → `window.__pwned === undefined`。
  - `debug` に足すもの：`paste(bytes: Uint8Array, name: string | null): Promise<void>`、`drop(absolutePath: string): Promise<void>`。
- [ ] **Step 2: → FAIL。Step 3: 実装。Step 4: `npm run smoke` → すべて ok。目でも確かめる：スクリーンショットをコピーして貼る。画像をファイルマネージャーからドロップする。**
- [ ] **Step 5: Commit** — `feat: pictures (shown from the project, pasted and dropped into asset/, outside ones only when pressed)`

---

### Task 9: 言語、ダーク・通常、設定、`/` メニューと表の仕上げ

**Files:**
- Create: `src/core/settings.ts`、`src/main/settingsFile.ts`、`tests/core/settings.test.ts`、`tests/core/i18n.test.ts`、`src/editor/theme.css`
- Modify: `src/core/i18n.ts`、`src/core/api.ts`、`src/main/main.ts`、`src/main/preload.ts`、`src/editor/shell.ts`、`src/editor/preview.ts`、`src/editor/note.ts`、`src/app.ts`、`scripts/smoke/main.cjs`、`src/editor/debug.ts`

**Interfaces:**
- Produces（`src/core/settings.ts`）：
  ```ts
  export interface Settings { lang: 'ja' | 'en'; theme: 'system' | 'light' | 'dark'; fontSize: number; sidebar: boolean; view: View; lastRoot: string | null }
  export const DEFAULTS: Settings   // lang は OS の言語が ja で始まれば 'ja'、ほかは 'en'（main が決めて渡す）。theme 'system'、fontSize 15、sidebar true、view 'preview'、lastRoot null
  /** どんな値が来ても、正しい形の Settings にする。知らない・おかしい項目は既定値。fontSize は 12〜24 に丸める。 */
  export function checkSettings(value: unknown, defaults: Settings): Settings
  ```
- `KonaiNoteApi` に足す：`settings(): Promise<Settings>`、`saveSettings(s: Settings): Promise<void>`。`userData/settings.json`。壊れていたら既定値で始める（消さない・落ちない）。起動時に引数が無ければ `lastRoot` を開く（無い・消えていたら案内の画面）。フォルダを開くたびに `lastRoot` を書く。
- Produces（`src/core/i18n.ts`）：
  ```ts
  const ja = { /* 鍵: 文言 */ } as const
  export type Key = keyof typeof ja
  const en: Record<Key, string> = { … }      // 鍵が欠けるとコンパイルが通らない
  export function t(lang: 'ja' | 'en', key: Key, vars?: Record<string, string>): string   // `{name}` を差し替える
  export function crepeLabels(lang: 'ja' | 'en'): CrepeLabels
  ```
  これまでの Task で仮に置いた文言を、すべてここへ移す。Crepe の中の文言（`/` メニューの項目とグループ名、プレースホルダ、画像・リンク・表・コードの部品のラベル）は `crepeLabels` を `featureConfigs` に渡す。
- **言語の切り替え**：下の帯の右の「日本語 / EN」。押すと設定を書き、画面の文言を差し替え、開いているノートの EditorPane を作り直す（内容はそのまま）。メニューバーも作り直す。
- **ダーク・通常**：下の帯の右のボタンで `system → light → dark` と回る。`<html data-theme="light|dark">`（`system` は `prefers-color-scheme` に従い、OS が変わったら追従）。`src/editor/theme.css` に Crepe の CSS 変数（`@milkdown/crepe/theme/frame.css` と `frame-dark.css` が決めている `--crepe-*`）を `:root[data-theme=light]` と `:root[data-theme=dark]` に写し、Task 1 で入れた `frame.css` の import をやめる。アプリの枠の色も同じ変数の考え方で 2 組。ウィンドウの `backgroundColor` も起動時に合わせる（暗いのに白く光らない）。
- **文字の大きさ**：下の帯の右に `100%`。Ctrl+＋／Ctrl+－／Ctrl+0（15px を 100% として 12〜24px）。ノートの本文とソースに効く。
- **`sidebar`・`view`** を設定に入れ、起動時に戻す。
- **`/` メニュー**（設計書：見出し、リスト、表、コード、引用、区切り線、画像）：Crepe の BlockEdit のメニューを使い、数式など無効にした機能の項目が出ていないこと。
- **表**（設計書：セルを押して入力、Tab で次のセル、行と列の追加・削除・入れ替え、左・中央・右寄せ）：Crepe の Table で足りているかを確かめ、足りない操作があれば `docs/roundtrip.md` の下に「表の操作」として書いて人に報告する（自前で作り足す前に止まる）。

- [ ] **Step 1: テストを書く。**
  ```ts
  // settings.test.ts
  assert.deepEqual(checkSettings(null, DEFAULTS), DEFAULTS);
  assert.deepEqual(checkSettings({ lang: 'fr', theme: 'dark', fontSize: 99, sidebar: 'x', view: 'split', lastRoot: 5 }, DEFAULTS),
    { ...DEFAULTS, theme: 'dark', fontSize: 24, view: 'split' });
  // i18n.test.ts
  assert.equal(t('ja', 'trashConfirm', { name: 'a.md' }), 'a.md をごみ箱に移しますか？');
  assert.equal(t('en', 'trashConfirm', { name: 'a.md' }), 'Move a.md to the trash?');
  // 対訳表のどの文言も空でない。ja と en で {…} の差し替えの名前が同じ。
  ```
- [ ] **Step 2: スモークテスト `settings` を書く。**
  - 言語を `en` にする → 左の上・下の帯・右クリックメニューの文言が英語。`/` を打って出るメニューの最初の項目が英語。もう一度起動しても英語。
  - テーマを `dark` にする → `document.documentElement.dataset.theme === 'dark'`、ノートの背景の明るさが 0.3 未満。もう一度起動しても同じ。
  - `settings.json` に `{broken` を書いて起動 → 落ちずに既定値で出る。
  - 引数なしで起動 → 前に開いたフォルダが開く。そのフォルダを消してから起動 → 案内の画面。
  - 空のノートで `/` → メニューに 見出し・箇条書き・番号・チェックリスト・表・コード・引用・区切り線・画像 に当たる項目があり、数式が無い。
  - 表のあるノートで、セルにカーソルを置いて Tab → 次のセルにカーソル。最後のセルで Tab → 行が増える。
  - 元に戻す・やり直す：プレビューで `type('U')` → Ctrl+Z で U が消え、Ctrl+Shift+Z（または Ctrl+Y）で戻る。ソースでも同じ。戻しきって内容が読み込んだときと同じになったら、`dirty === false` でファイルは書かれない。
- [ ] **Step 3: → FAIL。Step 4: 実装。Step 5: `npm test && npm run smoke` → すべて通る。**
- [ ] **Step 6: 目で確かめる（Linux と Windows の両方）。** 日本語入力で、段落・表のセル・リストに打つ（変換中の文字が消えない・二重にならない・変換の候補の窓がカーソルの所に出る）。ダークで、表・コード・`/` メニュー・右クリックメニュー・帯が読める。結果を `docs/roundtrip.md` の下に「手で確かめたこと」として書く。
- [ ] **Step 7: Commit** — `feat: Japanese and English, dark and light, settings that stay; the / menu and tables checked`

---

### Task 10: パッケージ、CI、README、起動時間

**Files:**
- Create: `.github/workflows/ci.yml`、`README.md`、`LICENSE`（MIT、konai-draw と同じ名義）、`THIRD_PARTY_LICENSES.md`、`scripts/check-package.mjs`、`docs/startup.md`
- Modify: `package.json`、`src/main/main.ts`

**Interfaces:**
- `package.json` の `build`（konai-draw と同じ形）：`appId: "dev.konai.note"`、`productName: "konai-note"`、`executableName: "konai-note"`、`files: ["out/**/*", "src/index.html", "LICENSE", "THIRD_PARTY_LICENSES.md", "package.json", "!node_modules/**/*"]`、`linux.target: ["AppImage"]`・`category: "Office"`、`win.target: ["nsis", "portable"]`、`nsis: { oneClick: false, allowToChangeInstallationDirectory: true }`。アイコンは Electron の既定のまま（フェーズ 5）。scripts に `dist`（`npm run build && electron-builder --publish never`）と `check-package`。
- `npm run dist` は、回した OS の分を作る（Linux で AppImage、Windows で Windows 版）。Windows 版は CI の `windows-latest` で作る。
- `scripts/check-package.mjs`：`dist/linux-unpacked/konai-note`（Windows は `dist/win-unpacked/konai-note.exe`）を、一時フォルダ（`a.md` 入り）を引数にヘッドレスで起動し、`KONAI_NOTE_CHECK=1` のときアプリが「一覧に `a.md` が出た」時点で `ok packaged` を標準出力に出して終わる。出なければ FAIL。
- **起動時間**：`KONAI_NOTE_TIMING=1` のとき、main がプロセスの開始（`process.getCreationTime()`）から、画面が「ノートを打てる状態になった」と知らせる（IPC `ready`）までのミリ秒を標準出力に `startup <ms>` と出す。
- CI（`ci.yml`。Task 4.5 で入れたものに足す）：`npm ci` → `npm test` → `npm run build` → `npm run smoke` のあとに `npm run dist` → `npm run check-package` → できたもの（AppImage、Windows のインストーラーと portable）を artifact に上げる。
- `README.md`（日本語。英語は フェーズ 5）：何をするアプリか、入れ方、**`konai-note .` を打てるようにする手順**（Linux：AppImage を `~/Applications/` などに置いて実行権を付け、`ln -s <AppImage の絶対パス> ~/.local/bin/konai-note`。Windows：インストール先のフォルダを PATH に足す、または portable の `konai-note.exe` を PATH の通ったフォルダに置く）、使い方（開く、表示の切り替え、画像、ショートカットの一覧）、開発のしかた（`npm start -- <フォルダ>`、`npm test`、`npm run smoke`）、決まり（Markdown を変えない、通信しない、フォルダに何も書かない）。
- `THIRD_PARTY_LICENSES.md`：`out/app.js` に入るパッケージ（Milkdown、ProseMirror、remark、Vue、CodeMirror、DOMPurify、KaTeX が入っていればそれも、ほか）の名前・版・ライセンス。

- [ ] **Step 1: `package.json` の `build`・scripts、`check-package.mjs`、`KONAI_NOTE_CHECK`・`KONAI_NOTE_TIMING` を入れる。**
- [ ] **Step 2: Linux で `npm run dist && npm run check-package` → `ok packaged`。** できた AppImage を `~/.local/bin/konai-note` に symlink し、**別のフォルダで `konai-note .` と `konai-note docs/x.md`** を打って、そのフォルダ・そのファイルが開くことを確かめる（相対パスが、打った場所から解決されること）。
- [ ] **Step 3: 起動時間を測る。** AppImage で `KONAI_NOTE_TIMING=1 konai-note <このリポジトリ>` を 5 回。`docs/startup.md` に、PC・OS・5 回の値・中央値を書く。**中央値が 2000ms を超えたら**、何に時間がかかっているか（`out/app.js` の大きさ、Crepe の生成、最初の `list`）を同じファイルに書いて人に報告する（設計書 5：重ければ `@milkdown/kit` で必要な部品だけを組む、の判断材料）。
- [ ] **Step 4: `ci.yml` を入れて push し、Linux と Windows の両方が通るまで直す。** Windows の artifact を手元の Windows に入れ、`konai-note .`、打つ、表、貼り付け、外での変更、ごみ箱、を手で確かめ、`docs/startup.md` に Windows の起動時間も書く。
- [ ] **Step 5: `README.md`、`LICENSE`、`THIRD_PARTY_LICENSES.md` を書く。**
- [ ] **Step 6: Commit** — `feat: the AppImage and the Windows build, CI on both, the README; 0.1.0`

---

## フェーズ 1 に入れないもの（設計書のとおり）

`/konai-draw`・図・画像の一覧（フェーズ 2）、タブ・Ctrl+P・戻る進む・ノート間のリンクをたどる・プロジェクトの切り替え・二重起動しない（フェーズ 3）、変更の印・差分（フェーズ 4）、macOS・初回の案内・英語の README・アイコン（フェーズ 5）。本文のリンクを押して開く動きは、フェーズ 1 では入れない（ページの遷移と新しいウィンドウは止めてあるので、押しても何も起きない）。
