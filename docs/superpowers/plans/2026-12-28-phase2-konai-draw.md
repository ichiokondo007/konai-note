# konai-note フェーズ 2「konai-draw 連携」 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ノートで `/konai-draw` と打って図を入れ、konai-draw で描いて保存すると、ノートの絵がひとりでに新しくなる。画像の入ったフォルダは、サムネイルの一覧で見られる。

**Architecture:** 図の正本は `asset/konai/名前.konai`、ノートに出る絵は `asset/名前.png`。main が konai-draw を探し、起動し、絵を作らせる。note が作る PNG には「どの図から作ったか」の印（図の中身のハッシュ）を入れ、作り直すかどうかは、その印と今の図を比べる純粋な関数 1 つが決める。画面は「開いて」「作り直して」と頼むだけで、プログラムの場所にも `.konai` の書き込みにも触れない。

**Tech Stack:** フェーズ 1 と同じ。依存は増やさない。相手は konai-draw（いま 0.9.5。Task 5 からは、A の入った版が要る）。

**Spec:** `docs/superpowers/specs/2026-12-26-konai-note-design.md`（4.2、4.3、6.2、6.3 のフェーズ 2、8.2）

## 決めたこと（2026-12-28、PM）

2 と 3 は「おすすめ」のとおりに決まった。

1. **2 つ目の図を開いたとき、どのウィンドウで開くか。** konai-draw に任せる。note は、どちらの形でも働くように作る。
2. **一覧でフォルダを押したとき。** 設計書は「画像の入ったフォルダを選ぶと、右にサムネイル」。そのまま作ると、`docs/` を開きたいだけのときも、ノートがサムネイルに替わる。おすすめ：開閉の印（▸）を押したときは開閉だけ。名前を押したときは、開閉に加えて、画像があればサムネイル。
3. **絵の大きさ。** konai-draw の既定（2 倍、長い辺 8000px まで）だと、試した図で 3.3 MB だった。PNG は Git に入れるので、おすすめは長い辺 2000px まで。同じ図は 2400px で 1.8 MB、1600px で 1.1 MB だった。

## 確かめた事実（2026-12-28）

0.9.3 はコードと、Linux の `dist/linux-unpacked` での実行。0.9.5 はコードだけで、下のうち描き出し（`--konai-render`）は変わっていない。

- `konai-draw --konai-render <入力> <出力>` は 0.3〜0.9 秒で終わり、ウィンドウを出さない。同じ版の同じ形からは、同じバイト列ができる（0.9.3 の AppImage と展開したものでは違った）。失敗は終了コード 1 と、stderr の `konai-draw render: …`。`--konai-profile` を渡さないと、終わったあとも一時フォルダが残る。
- 空の図と、壊れた図は、同じ失敗になる（`the file is not a drawing, or it is empty`）。見分けるのは note 側でする。
- `.konai` を引数で渡しても、今は開かない。知らない引数でも、ふつうにウィンドウが開く。ただし `--konai-render` に付けた知らない語は、ウィンドウを出さずに終了コード 1 になる。これを版の見分けに使う（A1）。
- 2 つ目の起動は断られない。0.9.5 は、これを方針にしている（`src/main/instance.ts`）。
- 0.9.5 は、自動保存の図の元のファイル、最後に揃っていたときの版（ハッシュ）、保存していない変更があるかを覚えている（`src/main/reopen.ts`）。0.9.3 は、どれも覚えていない。
- `.konai` には、拡大率とスクロールの位置（`appState.zoom`、`scrollX`、`scrollY`）も入る。
- 開いた図のファイルが外で変わると、konai-draw は取り込む（ライブ同期）。人の変更がファイルに書かれるのは、Ctrl+S か、つながったあとの自動保存のとき。ノートの絵が変わるのもそのとき。
- 空の図：`{ "type": "konai-draw", "version": 2, "elements": [], "appState": { "viewBackgroundColor": "#ffffff", "zoom": 1, "scrollX": 0, "scrollY": 0 }, "files": {} }`。
- konai-draw のリポジトリは公開されている。note の CI から取って、本物で確かめられる。

Windows でも、0.9.3 と 0.9.5 を CI で動かした（実行 52152643740）。インストール版と同じ形は、上のとおりに答え、絵は 0.6〜1.1 秒。**持ち運び版は、起動のたびに自分を展開するので毎回 9〜12 秒かかり、stderr が届かない**（終了コードは届く）。

## Global Constraints

- フェーズ 1 の計画の Global Constraints は、すべてそのまま（通信しない、sandbox、`erasableSyntaxOnly`、対訳表、Linux と Windows、Markdown を変えない決まり、プロジェクトの中に設定を書かない）。
- `src/editor` と `src/main` は互いに import しない。`ipcMain` は `src/main/ipc.ts` だけ。画面が書けるものは `src/core/mayWrite.ts` が決め、**`.konai` を足さない**。空の図は main が自分の中身で作る。
- 画面は、プログラムの場所を渡せない。設定の `konaiDraw` は、`lastRoot` と同じく main だけが書く。
- konai-draw に渡すのは、開いたフォルダの `asset/konai/` にある、実体も `.konai` のファイルだけ（symlink を追ったあとで確かめる）。シェルは通さない（`shell: true` を使わない。Windows の `.cmd` は採らない）。開いたフォルダの中にあるプログラムは、`PATH` にあっても使わない。
- PNG と `.konai` はコミットされるファイル。**触っていない図の PNG を書き換えない。** 作り直した中身が今の PNG と同じなら、書かない。人のファイルを、聞かずに消さない。
- 図の決まり：`asset/名前.png` ↔ `asset/konai/名前.konai`。`asset/` の直下だけ。対になる `.konai` が無い画像は、ふつうの画像。
- `KonaiNoteApi` に足す Task は、`src/core/api.ts`、`src/main/preload.ts`、`src/main/calls.ts` の 3 つを直す。
- 1 Task が 1 PR。main へは PM がマージする。CI が両 OS で緑、レビュー済みで完了。

## Review Focus

1. **図を描いている途中で保存を何度もする** → 絵は最後の中身になる。古い絵が後から上書きしない。Task 3。
2. **`git pull`・ブランチの切り替え・別の PC** → 揃った組は作り直さない。古くなった絵は、黙ってそのままにしない。Task 1 と 3。
3. **名前を聞いている間、図を作っている間に、別のノートへ移る・閉じる** → 書きかけは失わない。リンクは元のノートに入るか、何も起きないかのどちらか。Task 5。
4. **konai-draw が無い、古い、途中で落ちる、返事をしない、入れ直した** → 固まらない。何をすればよいかを言う。入れ直したら、note を開き直さなくても気付く。Task 2 と 3。
5. **大文字小文字だけ違う名前、`CON`、`a/b`、とても長い名前、`#` や空白の入った名前** → Windows でも開ける名前だけを作り、リンクが正しく絵を指す。Task 1 と 5。

---

## A. konai-draw 側に要る変更（konai-draw のリポジトリで、別に進める）

**この計画では konai-draw を変えない。** 下は、note が頼りにする約束。結果だけを書く。どう作るか、どのウィンドウで開くかは、konai-draw の設計で決める。**B の Task 5 より先に、konai-draw の main に入っていること。** B の Task 1〜4、7、8 は、今の版のままで作れる。

- **A1. 自分のことを答える。** `konai-draw --konai-render --konai-about <out.json>` は、ウィンドウを出さずに `{ "name": "konai-draw", "version": "<版>", "opens": true }` を書き、終了コード 0 で終わる。`opens` は「A2〜A4 ができる」という意味。note は版の数字を比べず、これだけを見る。今の版は、`out.json` を書かず、終了コード 1 になる（0.9.3 で確かめた）。note はこれを「古い konai-draw」と読む。
- **A2. 図を開く。** `konai-draw <図のパス>` で、その図のウィンドウが開いて前に出る。その図が既に開いていれば、描きかけのまま前に出る。
- **A3. 描きかけを、聞かずに失わない。** 別の図の描きかけがあるときも、アプリが閉じている間に図のファイルが外で変わったときも。
- **A4. 描き出しは、アプリが動いていても動く。**

## File Structure（konai-note）

```
src/core/drawings.ts          図と絵の対応、名前、空の図、中身の取り出し、作り直すかどうか（純粋）
src/core/pngMark.ts           PNG に印を入れる・読む（純粋）
src/core/drawPlaces.ts        konai-draw を探す場所の一覧（純粋）
src/main/konaiDraw.ts         見つける、版を聞く、図を開く、絵を描かせる（起動するのはここだけ）
src/main/drawingFiles.ts      実体を確かめる。空の図を作る。PNG を置き換える
src/main/drawingPictures.ts   図の一覧と、絵の作り直しの順番
src/editor/drawings.ts        図を入れる、開く、作り直す（画面側。知らせの文言も）
src/editor/nameBox.ts         ノートの上で名前を聞く小さな枠
src/editor/pictureGrid.ts     サムネイルの一覧と、1 枚の画面
scripts/smoke/draw.cjs        smoke の新しい段 `draw`（偽物の konai-draw）
scripts/smoke/fakeDraw.cjs    偽物。--konai-render、--konai-about、ファイルを開く、を真似る
scripts/check-draw.mjs        本物の konai-draw との通し
```

テストは `tests/core/` と `tests/main/`。

---

### Task 1: 図の決まり（core）

**Files:** Create `src/core/drawings.ts`、`src/core/pngMark.ts`、`src/core/drawPlaces.ts`。Test `tests/core/` に同じ名前で 3 つ。

**Interfaces — Produces:**

```ts
// drawings.ts
export const DRAWINGS = 'asset/konai';
/** asset/x.png → asset/konai/x.konai。asset/ の直下の .png でなければ null。 */
export function drawingOf(picture: string): string | null;
/** asset/konai/x.konai → asset/x.png。それ以外は null。 */
export function pictureOf(drawing: string): string | null;
/** 打たれた名前から、拡張子なしの名前。使えないときは null。 */
export function drawingName(typed: string): string | null;
export const EMPTY_DRAWING: string;
/**
 * 図の中身のうち、絵を決めるものだけ（拡大率とスクロールの位置を除き、JSON.stringify し直したもの）。main がこれの
 * SHA-256 を取り、「図のハッシュ」とする。空白、改行、BOM の違いは出ない。
 */
export type DrawingContent = { kind: 'drawn'; content: string } | { kind: 'empty' } | { kind: 'notDrawing' };
export function drawingContent(text: string): DrawingContent;
/**
 * 絵を作るか。drawing は今の図のハッシュ。picture は、PNG が無ければ null、あればその印（無い PNG は mark: null）。
 * live は、note が動いている間に、この図だけが変わった（PNG は前に見たときのまま）ということ。
 */
export function mustMake(drawing: string, picture: { mark: string | null } | null, live: boolean): boolean;
// pngMark.ts：tEXt の塊（キーワード `konai-note`、値は `1:<図のハッシュ>`）。IHDR のすぐあとに置く。
// 1 は印の版。知らない版は、印が無いのと同じに読む。版の違う note が、互いの絵を描き直し合わないように。
export function withMark(png: Uint8Array, mark: string): Uint8Array;
/** 印が無い、PNG でない、途中で切れている：null。 */
export function markOf(png: Uint8Array): string | null;
// drawPlaces.ts：候補を、優先する順に。絶対パスだけ。root は開いたフォルダで、その中のものは入れない。
export function drawPlaces(o: { platform: string; env: Readonly<Record<string, string | undefined>>; home: string; chosen: string | null; root: string | null }): string[];
```

- [ ] **Step 1: 失敗するテストを書く**

```ts
test('pictures and drawings belong together only right in asset/', () => {
  assert.equal(drawingOf('asset/hoge.png'), 'asset/konai/hoge.konai');
  assert.equal(drawingOf('asset/図 #1.png'), 'asset/konai/図 #1.konai');
  for (const p of ['hoge.png', 'docs/asset/hoge.png', 'asset/sub/hoge.png', 'asset/hoge.jpg']) assert.equal(drawingOf(p), null);
  assert.equal(pictureOf('asset/konai/hoge.konai'), 'asset/hoge.png');
  for (const p of ['hoge.konai', 'asset/hoge.konai', 'asset/konai/sub/hoge.konai']) assert.equal(pictureOf(p), null);
});
test('a name that is typed', () => {
  assert.equal(drawingName('  構成図 '), '構成図');
  assert.equal(drawingName('hoge.konai'), 'hoge');
  assert.equal(drawingName('hoge.PNG'), 'hoge');
  // 「.konai」を付けて、UTF-8 で 255 バイトまで。
  assert.equal(drawingName('x'.repeat(249)), 'x'.repeat(249));
  for (const n of ['', '.', 'a/b', 'a:b', 'CON', 'con.x', '.konai', 'x'.repeat(250), '図'.repeat(84)]) assert.equal(drawingName(n), null);
});
test('what of a drawing makes its picture', () => {
  assert.equal(drawingContent(EMPTY_DRAWING).kind, 'empty');
  for (const t of ['', '{', '[]', '{"type":"excalidraw","elements":[]}', '{"type":"konai-draw"}']) assert.equal(drawingContent(t).kind, 'notDrawing');
  const at = (zoom: number, x: number) => JSON.stringify({ type: 'konai-draw', version: 2, elements: [{ type: 'rectangle', x }], appState: { viewBackgroundColor: '#ffffff', zoom, scrollX: zoom, scrollY: 0 }, files: {} }, null, 2);
  assert.deepEqual(drawingContent(at(1, 5)), drawingContent(at(3, 5)));                                  // 見る場所だけ
  assert.deepEqual(drawingContent(at(1, 5)), drawingContent(`\uFEFF${at(1, 5).replaceAll('\n', '\r\n')}`));
  assert.notDeepEqual(drawingContent(at(1, 5)), drawingContent(at(1, 6)));
  assert.notDeepEqual(drawingContent(at(1, 5)), drawingContent(at(1, 5).replace('#ffffff', '#000000'))); // 背景は絵に出る
});
test('when a picture is made', () => {
  assert.equal(mustMake('d1', null, false), true);            // PNG が無い
  assert.equal(mustMake('d1', { mark: 'd1' }, true), false);  // 揃っている（git pull、別の PC）
  assert.equal(mustMake('d2', { mark: 'd1' }, false), true);  // 図だけ変わった。note が動いていなくても分かる
  assert.equal(mustMake('d1', { mark: null }, false), false); // 人が置いた PNG。触らない
  assert.equal(mustMake('d1', { mark: null }, true), true);   // その図を、いま直した
});
```

  `pngMark`：印を入れて読むと同じ。入れ直すと 1 つだけ残る。ほかの塊は 1 バイトも変わらない。本物の konai-draw が作った小さな PNG を `tests/fixtures/` に置いて使い、印を入れたものを Electron の `nativeImage` でなく Node だけで読めること（CRC が正しいこと）を確かめる。知らない版（`2:…`）、切れた PNG、JPEG、空では `null`、`withMark` は投げる。
  `drawPlaces`：`chosen` が先頭。次に `PATH` の順。相対パスと空の項目、`root` の中は飛ばす（`chosen` も）。Windows は `konai-draw.exe` だけで、`%LOCALAPPDATA%\Programs\konai-draw\` と `%ProgramFiles%\konai-draw\` が続く。Linux は `konai-draw` で、`~/.local/bin`、`/usr/local/bin` が続く。同じものは 1 度だけ。
- [ ] **Step 2:** `npm test` → FAIL（モジュールが無い）。
- [ ] **Step 3:** 実装する。`validName`（`paths.ts`）を使う。core は Node を使わないので、パスは文字列でつなぐ。CRC-32 は `pngMark.ts` に自分で書く。
- [ ] **Step 4:** `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: which picture belongs to which drawing, and when it is made again`。

### Task 2: konai-draw を見つけて動かす（main）

**Files:** Create `src/main/konaiDraw.ts`、`src/main/drawingFiles.ts`、`scripts/smoke/fakeDraw.cjs`。Modify `src/core/settings.ts`（`konaiDraw: string | null`）、`src/main/calls.ts`（`saveSettings` で画面からの値を捨てる）。Test `tests/main/konaiDraw.test.ts`、`tests/main/drawingFiles.test.ts`。

**Interfaces — Consumes:** Task 1 の `drawPlaces`、`DRAWINGS`、`EMPTY_DRAWING`、`pictureOf`、`withMark`。**Produces:**

```ts
export interface Program { command: string; args: string[]; env?: Record<string, string> }
/**
 * old：konai-draw だが、A1 に答えない。noAnswer：時間のうちに終わらない。slow：答えるのに 5 秒より長くかかった（持ち運び版）。
 * installer：インストーラー（look だけ）。stopped：signal で待つのをやめた。
 */
export type Found = { kind: 'ready' | 'old' | 'noAnswer'; program: Program; slow: boolean } | { kind: 'none' | 'installer' | 'stopped' };
export interface KonaiDraw {
  /**
   * どの答えも、ファイルの更新日時と大きさが同じ間は覚える。again（［もう一度］）なら、全部に聞き直す。起動に失敗したら忘れる。
   * 返事が無かったものだけは、render の isAnew でも聞き直す。
   * 使う前に毎回、開いたフォルダの中でないことを見る。
   */
  find(o?: { again: boolean }): Promise<Found>;
  /** このファイルは konai-draw か（人が選んだとき）。いつも聞き直す。none：違う。 */
  look(file: string, signal?: AbortSignal): Promise<Found>;
  /** 図をウィンドウで開く。起動を待つだけで、終わりは待たない。 */
  open(file: string, signal?: AbortSignal): Promise<'opened' | 'none' | 'old' | 'noAnswer' | 'failed' | 'stopped'>;
  /** PNG の中身。古い版でもできる。signal で止まる。isAnew：前に返事が無かったものに、もう一度聞く（ほかに描けるものが無いとき）。 */
  render(file: string, signal: AbortSignal, isAnew?: boolean): Promise<Uint8Array | 'none' | 'noAnswer' | 'failed'>;
  /** 動いているものを止め、その一時フォルダが消えるまで待つ。このあとは何も起動しない。note が終わるときに呼ぶ。 */
  end(): Promise<void>;
}
export function createKonaiDraw(o: { places(): string[]; root(): string | null; fixed?: Program; aboutMs?: number; renderMs?: number }): KonaiDraw;
// drawingFiles.ts。rel は `/` 区切りの相対パス
export function drawingFile(root: string, rel: string): Promise<string>;   // 実体を確かめた絶対パス。違えば reject
export type NewDrawing = { kind: 'made' | 'taken'; drawing: string | null; picture: string | null };
export function makeDrawing(root: string, name: string): Promise<NewDrawing>;
export function putPicture(root: string, picture: string, png: Uint8Array): Promise<'written' | 'same'>;
```

- **konai-draw かどうか**：A1 に答えれば `ready`。答えずに終わり、stderr に `konai-draw render:` があれば `old`。Windows の持ち運び版は stderr が届かないので、名前が `konai-draw` で始まる `.exe` が終了コード 1 で終わったときも `old`。どれでもなければ konai-draw ではない。`aboutMs`（30 秒）で終わらなければ `noAnswer`。
- 候補が複数あるときは、最初の `ready`、無ければ最初の `old`、無ければ最初の `noAnswer`。聞くときも、下の絵と同じく、自分の一時フォルダを `--konai-profile` で渡して消す（渡さないと、フォルダが残る）。答えは、返事が無かったことも含めて、そのファイルの更新日時と大きさが同じ間は覚える。絵を作るたびに聞き直さない。ただし、**返事が無かったものには、期限の来た試し直しと、人が頼んだ作り直し（`redraw`）のときに、もう一度聞く**（PC が重くて 1 度遅れただけのことがある）。期限の来た図が何枚あっても、聞くのは 1 回で、その答えを全部に使う。ふつうの保存や知らせでは聞かない。`ready` と `old` には聞き直さない。返事をしない候補がいくつもあれば、1 つに 30 秒ずつかかる。
- **インストーラーは起動しない。** 名前に `setup` を含むファイル（大文字小文字は問わない。リンクの先の名前も見る）は、`look` なら `installer`、`find` では飛ばす。
- 絵は `['--ozone-platform=headless', '--konai-render', 図, 出力, '--konai-max=2000', '--konai-profile=<自分の一時フォルダ>/profile']`。出力も同じ一時フォルダ。終わったら、成功でも失敗でも消す。60 秒で止める。できた絵の長い辺は 2001px になることがあるので、2000 以下を確かめるテストは書かない。
- 止めるときは、起動したもの全部を止める（`scripts/outside.mjs` と同じ：Linux は自分のグループ、Windows は `taskkill /T /F`）。AppImage は子を残すため。
- `cwd` は、人のホーム。プロジェクトのフォルダにすると、draw が動いている間、Windows でフォルダを動かせなくなる。
- 渡す環境から、自分のものを抜く：`ELECTRON_RUN_AS_NODE`、`APPIMAGE`、`APPDIR`、`OWD`、`ARGV0`、`PORTABLE_EXECUTABLE_*`。`LD_LIBRARY_PATH`、`PATH`、`XDG_DATA_DIRS`、`GSETTINGS_SCHEMA_DIR` からは、`APPDIR` の中の項目だけを抜く（空になったら変数ごと）。
- `open` は `detached`、`stdio: 'ignore'`、`unref`。note を閉じても、draw は残る。
- `makeDrawing`：`asset/konai/` と `asset/` を、大文字小文字を分けずに見る。`taken` の `drawing` と `picture` は、**ディスクにある名前**で、無いほうは `null`。
- `putPicture` は、フェーズ 1 の書き方（一時ファイル → 置き換え）を使う。`asset/` の直下で、実体も `.png` のときだけ。リンクと、大文字小文字だけ違う名前のファイルがあるときは、書かずに断る（人の別の絵を上書きしないように）。
- `fixed` は、smoke 用の版（`--debug`）だけが環境変数 `KONAI_NOTE_DRAW`（JSON の `Program`）から渡す。配る版に残らないことは、`check-package` の「nothing for tests in it」が見る。

- [ ] **Step 1: 失敗するテストを書く**（偽物は `node scripts/smoke/fakeDraw.cjs`。振る舞いは環境変数 `FAKE_DRAW` で選ぶ）
  - `find`：答えれば `ready`。0.9.3 の真似で `old`。何も言わずに終了コード 1 のプログラムは飛ばして、次の候補が選ばれる。返事が無ければ `noAnswer` で、プロセスが残らない。どこにも無ければ `none`。`old` のあとで新しいものに入れ替えると、次の `find` は `ready`。覚えたプログラムのあるフォルダを、あとから開くと、使わない。`old` のあとに `ready` の候補があれば、`ready` が選ばれる。stderr が空で終了コード 1 の `konai-draw-0.9.5-windows-x64-portable.exe` は `old`。`konai-draw-0.9.5-windows-x64-setup.exe` は、起動されない。返事が無かったものを、次の `find` や、`isAnew` の無い `render` では聞き直さない。`isAnew` のある `render` では聞き直し、同時に頼まれても 1 回。
  - `render`：PNG の中身が返る。落ちたら `failed`。止まったら `renderMs` のあと `failed`、`signal` でも止まる。どの場合も、孫のプロセスと一時フォルダが残らない。空白と日本語のあるパスで動く。
  - `open`：図の絶対パスが 1 つの引数として届く。呼んだ側がすぐ戻る。`old` なら起動しない。環境に `APPDIR` の項目が残らない。
  - `drawingFile`：`asset/konai/x.konai` は通る。`../x.konai`、`docs/x.konai`、`asset/konai/x.md`、`.konai` の名前で `.sh` を指す symlink、プロジェクトの外を指す symlink は reject。
  - `makeDrawing`：中身が `EMPTY_DRAWING` と 1 バイトも違わない。フォルダが無ければ作る。`Hoge.konai` があるとき `hoge` は `{ kind: 'taken', drawing: 'asset/konai/Hoge.konai', … }`（Linux でも）。`asset/hoge.png` だけなら `drawing: null`。
  - `putPicture`：同じ中身なら `same` で、更新日時も変わらない。
  - 設定：画面から来た `konaiDraw` は捨てる。相対パスは `null` になる。
- [ ] **Step 2:** `npm test` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** `npm test` → PASS。手元の konai-draw 0.9.3（AppImage）でも `find` が `old`、`render` が PNG を返すことを、手で 1 度見る。Windows では、本物の 0.9.3 と 0.9.5 を取って作り、同じ 2 つを、この Task のブランチの CI で 1 度だけ動かす（stderr が届いたかも記録する。そのための手順は、PR には残さない）。
- [ ] **Step 5:** Commit `feat: finds konai-draw, opens a drawing in it, and has it draw a picture`。

### Task 3: 図が変わったら、絵を作り直す（main）

**Files:** Create `src/main/drawingPictures.ts`。Modify `src/core/api.ts`、`src/main/preload.ts`、`calls.ts`、`main.ts`。Test `tests/main/drawingPictures.test.ts`。

**Interfaces — Consumes:** Task 1 の `drawingContent`、`mustMake`、`markOf`、`withMark`。Task 2 の `render`、`drawingFile`、`putPicture`。**Produces:**

```ts
// api.ts。パスはディスクにある名前
export interface Drawing { drawing: string; picture: string; state: 'drawn' | 'empty' | 'notDrawing'; making: boolean }
export type Redrawn = 'made' | 'same' | 'empty' | 'notDrawing' | 'none' | 'failed';
// KonaiNoteApi に足す
/** 今ある図の全部。フォルダを開いた直後は空のことがある。 */
drawings(): Promise<Drawing[]>;
/** 図の一覧が変わった。 */
onDrawings(cb: (all: Drawing[]) => void): void;
/** 絵を作り直す。印に関わらず描く。 */
redraw(drawing: string): Promise<Redrawn>;
/** ひとりでに描けなかった。理由ごとに 1 度だけで、次に描けたら、また知らせる。 */
onDrawFailed(cb: (why: 'none' | 'failed') => void): void;
// drawingPictures.ts
export interface DrawingPictures {
  /** 見張りの知らせ。`asset`、`asset/konai`、または空の知らせ（親だけが分かる）なら、全部を見る。 */
  changed(paths: string[]): void;
  /** 全部を見る。見張りを始めようとするたびに、できてもできなくても呼ぶ（最初も、［もう一度］のあとも）。 */
  lookAtAll(): Promise<void>;
  redraw(drawing: string): Promise<Redrawn>;
  /** フォルダが替わる、アプリが終わる。描いているものを止め、もう何も書かない。 */
  stop(): void;
}
```

- 変わってから 500 ms 静かになったら見る。描くのは 1 つずつ。**書く直前に、図のハッシュと、PNG の中身の両方をもう 1 度見る。** どちらかが、描き始めたときと違っていたら、できた絵を捨て、`mustMake` からやり直す（描いている間に `git pull` の PNG が届いても、上書きしない）。
- 自分が書いた PNG には、描いた図のハッシュを印として入れる。**記録のファイルは持たない。** note を 2 つ開いていても、別の PC でも、同じ答えになる。
- 空の図、図でないものは描かせない。PNG があっても、消さず、書き換えない。
- **試し直し**：描けなかった図は、1 分後に、知らせが無くても、もう一度描く。また失敗するたびに待つ時間を倍にし、長くて 1 時間。中身が変われば、すぐ描く。順番は、頼まれたものが先、失敗したものは最後。タイマーは 1 つで、いちばん早い期限に合わせる。知らせが来ている間と描いている間は止め、`stop()` のあとや、失敗した図が無いときは残さない。期限の前に試しても、次の期限は変わらない。
- **konai-draw が無い（`none`）、返事が無い（`noAnswer`）**は、図ではなくプログラムのことなので、待つ時間を全部の図で 1 つにし、1 枚だけで試す。無かったものが返事の無いものに変わっても、その時間は続く（1 分には戻さない）。konai-draw が動いたら、残りの図もすぐに作る。画面には、`noAnswer` も `failed` として伝える。
- 期限が来ているときと `redraw` では、`render` に `isAnew` を渡す。人が頼んで待っている間に「返事が無い」と分かったら、その答えを使い、聞き直さない。
- `live` は、図のハッシュが前に見たものから変わり、**かつ、PNG の中身は前に見たときのまま**のときだけ。両方が変わっていたら（ブランチの切り替え、`git pull`）、印の無い PNG には触らない。前に見たものが無ければ `false`。`lookAtAll` でも同じ。

- [ ] **Step 1: 失敗するテストを書く**（`render` は手で返せる偽物。時計は渡せるようにし、本物の時間に頼らない）
  - 続けて 3 回変わると、描くのは 1 回で、最後の中身。描いている間に図が変わると、最後の中身が残る。
  - 描いている間に、印の合った PNG が外から届くと、それが残る。
  - 見る場所だけが変わった保存では、描かない。
  - note が止まっている間に、組が `pull` され、そのあと図だけが直された → 描く。PNG を書く前に落ちた → 次に描く。clone した直後で、印が合っている → 描かない。印の無い PNG → 描かない。その図だけをいま直した → 描く。印の無い PNG と図が、note の動いている間に両方とも替わった → 描かない。
  - 図が全部消された（空）→ 描かず、PNG は残り、`state` は `empty`。
  - 見張りの知らせが `asset` だけのとき、見張りが切れて戻ったとき、変わった図に気付く。
  - 見張りを始められない PC でも、フォルダを開いたときの図が一覧に出る。
  - 図の削除、名前の変更で、一覧が変わり、PNG は消えない。
  - `stop()` のあと、描き終わっても、前のフォルダに何も書かない。
  - konai-draw が無いとき、図が 10 枚あっても、知らせは 1 度。描けるようになったあとでまた失敗すると、もう 1 度出る。
  - `making` は、順番を待っている間と描いている間だけ `true` で、失敗すると `false` に戻る。
- [ ] **Step 2:** `npm test` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** `npm test` と smoke の全段 → PASS。
- [ ] **Step 5:** Commit `feat: the picture of a drawing is made again when the drawing changes`。

### Task 4: 新しくなった絵が、ノートに出る（画面）

**Files:** Create `src/editor/drawings.ts`、`scripts/smoke/draw.cjs`。Modify `src/editor/images.ts`、`note.ts`、`rightSide.ts`、`shell.ts`、`src/core/i18n.ts`、`scripts/run-smoke.mjs`。Test smoke の段 `draw`。

**Interfaces — Consumes:** Task 3 の `drawings`、`onDrawings`、`redraw`、`onDrawFailed`。**Produces:**

```ts
// editor/drawings.ts
export interface Drawings {
  /** この画像の図。すぐ答える（一覧を手元に持っている）。 */
  of(picture: string): Drawing | undefined;
  redraw(drawing: Drawing): void;
  onChange(cb: () => void): () => void;
}
// images.ts の Images に足す
/** 画像のファイルが変わった。それを指す <img> だけを読み直す。親のフォルダの知らせでも。 */
changed(paths: string[]): void;
```

- `images.changed` は、図に限らず、どの画像でも（ほかのアプリで直した PNG も、ひとりでに新しくなる）。
- 図の場所に絵が出せないとき：`empty` なら、PNG があっても「まだ描かれていません」（`imageNotDrawn`）の枠（「ダブルクリックで konai-draw を開く」は、Task 6 で足す）。`drawn` で PNG が無ければ、`making` なら「絵を作っています…」、そうでなければ「絵がまだありません」。図でなければ「図を読めません」。図が無ければ、今までの「見つかりません」。
- 描けなかったときは、下の帯に知らせる（`drawNone`、`drawFailed`）。文字を打つ手は止めない。
- 図の右クリック（プレビュー、［並べる］の右）：［絵を作り直す］。ノートの右クリックのメニュー（main が出すもの）と、2 つ重ならない。［konai-draw で開く］は Task 6 で足す。

- [ ] **Step 1: smoke の段 `draw` に、失敗するテストを書く**（偽物の konai-draw）
  - 開いたノートの図の `.konai` を書き換えると、画面の画像の大きさが新しい絵のものに変わる。ノートのファイルは 1 バイトも変わらず、「保存済み」のまま。カーソルも動かない。同じ図が 2 か所にあれば、両方。
  - ふつうの PNG を外で差し替えても、変わる。
  - 空の図、PNG の無い図、図でない `.konai` の、それぞれの枠。描くと絵に替わる。描いた図を空にすると、枠に戻り、PNG のファイルは残る。
  - ［絵を作り直す］。konai-draw が無いと、知らせが 1 度だけ出て、枠は「絵がまだありません」になり、ノートは書けて保存できる。
  - 英語の画面に日本語が残らない（段 `settings`）。
- [ ] **Step 2:** `KONAI_NOTE_STEPS=draw npm run smoke` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** `npm test` と smoke の全段 → PASS。
- [ ] **Step 5:** Commit `feat: a note shows the new picture of a drawing by itself`。

### Task 5: `/konai-draw` で図を入れる

**A が konai-draw の main に入ってから始める。**

**Files:** Create `src/editor/nameBox.ts`。Modify `src/main/konaiDraw.ts`（`look` に `otherApp`）、`src/editor/preview.ts`（`buildMenu`）、`previewFiles.ts`（場所を持って待つ仕組みを、画像と共に使えるようにする）、`drawings.ts`、`src/main/menu.ts`、`dialogs.ts`、`src/core/api.ts`、`src/main/preload.ts`、`calls.ts`、`src/core/labels.ts`、`i18n.ts`。Test smoke の段 `draw`、`roundtrip`、`tests/core/menuText.test.ts`、`tests/main/konaiDraw.test.ts`。

**Interfaces — Consumes:** Task 2 の `find`、`look`、`open`、`makeDrawing`。**Produces:**

```ts
// KonaiNoteApi に足す
/** again：［もう一度］。 */
konaiDraw(again: boolean): Promise<Found['kind']>;
/** 失敗は WriteFailure。 */
newDrawing(name: string): Promise<NewDrawing | WriteFailure>;
openDrawing(drawing: string): Promise<'opened' | 'none' | 'old' | 'noAnswer' | 'failed' | 'stopped'>;
/** 場所を人に選んでもらい、konai-draw（ready か old）なら設定に入れる。null：やめた。 */
chooseKonaiDraw(): Promise<{ kind: Found['kind']; slow: boolean } | null>;
/** 上の 3 つを待つのをやめる。 */
stopWaiting(): Promise<void>;
```

（`Found['kind']` と `NewDrawing` は `api.ts` に移し、main がそこから取る。）

`newDrawing` は、作った図を一覧に入れ、`onDrawings` で知らせてから答える。リンクを入れた直後に「見つかりません」と出たり、ダブルクリックが効かなかったりしないように。

流れ：メニューの「図（konai-draw）」→ `konaiDraw()` → 名前の枠 → `newDrawing` → リンクを書く → `openDrawing`。

- **`ready` でなければ、何も作らず、何も書かない。** `none`：入っていないことと、入手先（`https://github.com/ichiokondo007/konai-draw`。文字だけ）と［場所を選ぶ…］。`old`：「konai-draw を新しくしてください」。`noAnswer`：「konai-draw が応答しません」と［もう一度］。
- **待っている間も、書くことと保存を止めない。** 1 秒より長くかかるときは、下の帯に、見分けている間は「konai-draw を確かめています…」、開いている間は「konai-draw を開いています…」と［やめる］を出す。やめると、何も作らず、ノートは元のまま。待っている間にノートを離れたときも同じ。
- インストーラーを選んだら、起動せずに「これはインストーラーです。先にインストールしてください」。
- **konai-draw でなさそうなものは、起動しない。** 選んだファイルの名前が `konai-draw` でも `konaidraw` でも始まらなければ（大文字小文字は問わない。リンクなら、リンク自身の名前かリンクの先の名前のどちらかが合えばよい）、`look` は起動せずに `otherApp` を返し、画面は「konai-draw ではないようです」と言う。設定は変えない。別のアプリを間違えて選ぶと、起動したうえに、待ち時間のあとで強制的に終わらせてしまい、書きかけを失わせるおそれがあるため。インストーラーかどうかを先に見る（リンクなら、どちらの名前でも）。
- 遅い konai-draw（`slow`）を選んだら、その場で 1 度だけ「この konai-draw は起動に時間がかかるので、絵ができるまで毎回 10 秒ほどかかります。インストール版のほうが速く動きます」。使えなくはしない。
- 場所は、メニューバーの［ファイル］→［konai-draw の場所…］からも、いつでも選べる。名前は合うのに、konai-draw として答えなかったもの（`none`）も、「konai-draw ではないようです」と言って、設定は変えない。
- メニューの項目は「そのほか」の組。`/konai-draw`、`/図`、`／図` で絞り込める。
- 名前の枠：ノートの上、カーソルの近く。変換の確定の Enter では決まらない（`nameInput.ts` と同じ扱い）。Esc でやめると、`/` の行も残らず、ノートは元のまま。使えない名前は、枠の中で理由を言う。
- `taken` のとき：`drawing` があれば、［別の名前にする］（枠に戻る）と［その図を使う］（ディスクにある名前でリンクだけ書き、図は開かない）。`drawing` が `null`（同じ名前の PNG だけがある）なら、［別の名前にする］だけ。
- 書くもの：`![名前](相対リンク)`。`relativeLink` と、画像の貼り付けと同じ入れ方（表のセルの中では、文の中の画像）。元に戻すと 1 度で消える。ファイルは残る。
- 名前を聞いている間にノートを離れる、外での変更でノートが読み直される、表示が切り替わると、枠は消え、何も作らない。`newDrawing` の返事を待っている間は、画像の貼り付けと同じく `images.settled()` が待つので、離れるのはリンクが入ってから。

- [ ] **Step 1: 失敗する smoke を書く**
  - `docs/api.md` の空の段落で `/konai-draw` → `構成図` → ファイルが `![構成図](../asset/構成図.png)`、`asset/konai/構成図.konai` が空の図、偽物に絶対パスが届く。`README.md` では `asset/構成図.png`。
  - 日本語の変換の確定の Enter で決まらない。Esc で、ファイルが 1 バイトも変わらない。
  - 既にある名前で 2 つの選び方。`Hoge` があるときの `hoge` で［その図を使う］と、リンクは `Hoge.png`。PNG だけのとき。
  - `none`、`old`、`noAnswer` で、`asset/` もリンクもできない。［もう一度］で聞き直す。
  - 返事の遅い偽物：待っている間に打った文字が残り、保存される。［やめる］で、枠もリンクもできない。
  - インストーラーを選ぶと、起動されず、設定も変わらない。名前が合わないものと、名前もその先も合わないリンクも、起動されず（動けば印のファイルを残す偽物で確かめる）、設定も変わらない。`Konai-Draw…`、`KonaiDraw…`、どちらか片方の名前が合うリンクは起動される。`konaidraw-…-setup` はインストーラーとして断る。遅いものを選ぶと、知らせが 1 度だけ出て、設定に入る。
  - 名前の枠を出したまま、別のノートへ移る、外で変わる、表示を切り替える → どのノートも変わらない。`newDrawing` の返事を遅らせて移ると、リンクは元のノートに入る。
  - 表のセル、リストの中。元に戻す 1 回で、入れる前に戻る。
- [ ] **Step 2:** `KONAI_NOTE_STEPS=draw npm run smoke` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: /konai-draw puts a new drawing into the note and opens it`。

### Task 6: 図を開く

**Files:** Modify `src/editor/images.ts`、`outsideKeys.ts`、`drawings.ts`、`fileView.ts`、`pictureGrid.ts`、`rightSide.ts`、`src/core/i18n.ts`。Test smoke の段 `draw`。

**Interfaces — Consumes:** Task 4 の `Drawings.of`、Task 7 の `pictureGrid.ts`、Task 5 の `openDrawing` と、その知らせ。

- プレビューと、［並べる］の右で、図をダブルクリックすると konai-draw で開く。枠でも同じ。右クリックに［konai-draw で開く］、描かれていない図の枠に「ダブルクリックで konai-draw を開く」を足す。
- キーボードでは、図を選んで Enter。`outsideKeys.ts` は、キーを受けるかどうかをその場で決めるので、`Drawings.of`（すぐ答える）を使う。
- 開くのを待っている間は、Task 5 と同じ「konai-draw を開いています…」と［やめる］。書くことと保存は止めない。
- 対になる `.konai` が無い画像は、今までどおり。
- 一覧で `.konai` を押すと、右に絵（あれば）と［konai-draw で開く］。`asset/konai/` の外の `.konai` は、開くのは `asset/konai/` の図だけという決まりのため、［フォルダで表示］だけにする。
- サムネイルから開いた 1 枚の画面（Task 7）に、図のときだけ［編集］を足す。同じ道で開く。

- [ ] **Step 1: 失敗する smoke を書く**：ダブルクリックで 1 度だけ届く。返事の前にもう 1 度しても、2 つ起動しない。待っている間に打った文字が残り、［やめる］で起動しない。ふつうの画像では何も届かない。Enter で届き、ふつうの画像の Enter は今までどおり。ダブルクリックしてもノートのファイルは変わらない。`.konai` を一覧で押したときの 2 通り。1 枚の画面の［編集］は、図だけにあり、押すと届く。
- [ ] **Step 2:** FAIL を見る。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: a double click on a drawing opens it in konai-draw`。

### Task 7: 画像の一覧（サムネイル）

**Files:** Create `src/editor/pictureGrid.ts`。Modify `src/editor/tree.ts`（印と名前の押し分け）、`rightSide.ts`、`shell.ts`、`src/style.css`、`src/core/i18n.ts`。Test smoke の段 `draw`、`settings`（英語と暗い色）。

- 名前を押したフォルダに画像が 1 つでもあれば、右がサムネイルになる。前のノートは、ほかのファイルを開くときと同じ道で、保存してから閉じる。画像が無ければ、右は変わらない。
- カード：絵（`loading="lazy"`）と名前。図には印（✎）。押すと 1 枚の画面：［← 一覧へ］と名前。［編集］は、開く道ができる Task 6 で足す。矢印キーと Enter でも動き、スクリーンリーダーに名前と「図」が読まれる。
- 外での追加・削除・変更に付いてくる。変わったカードだけを読み直す。まだ描かれていない図も、枠のカードで出す。

- [ ] **Step 1: 失敗するテストを書く**：画像のあるフォルダとないフォルダ、印と名前の押し分け。打ちかけのノートは保存されてから替わり、保存できないときは替わらない。200 枚の画像で、見えている分だけが読まれる。図のカードだけに印。一覧を出している間に、画像が足される、消される、変わる、フォルダごと消える。
- [ ] **Step 2:** FAIL を見る。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。明るい色と暗い色の画面を見る（`KONAI_NOTE_SHOTS`）。
- [ ] **Step 5:** Commit `feat: a folder with pictures is shown as cards`。

### Task 8: 画像をコピーして、ノートに貼る

**Files:** Modify `src/editor/pictureGrid.ts`（［コピー］）、`previewFiles.ts`、`source.ts`、`images.ts`、`src/core/api.ts`、`src/main/preload.ts`、`calls.ts`、`src/core/i18n.ts`。Test smoke の段 `images`、`draw`。

**Interfaces — Produces:**

```ts
// KonaiNoteApi に足す
/** 画像をクリップボードへ。noteOnly：ほかのアプリでは貼れないことがある種類（SVG など）。 */
copyPicture(path: string): Promise<'copied' | 'noteOnly'>;
/** 貼られた HTML が、いま開いているフォルダの画像をコピーしたものなら、そのパス。 */
copiedPicture(html: string): Promise<string | null>;
```

- クリップボードには、PNG（`nativeImage` が読めるもの）と、HTML：`<img src="data:<種類>;base64,…" data-konai-note="<開いたフォルダの SHA-256 の先頭 16 桁>/<path>">`。`src` は中身そのものなので、HTML を優先するアプリに貼っても、壊れた画像にならない。
- **貼る側は、HTML の中身が `data-konai-note` の付いた `<img>` 1 つだけかをその場で見て**、そうなら自分で受け取る（エディタの既定の貼り付けに渡さない）。文字やほかの要素があれば、今までどおりの貼り付け。プレビューとソース表示の両方。
- ノートに貼ると、複製を作らず、その画像へのリンクが入る。`copiedPicture` が `null`（別のフォルダ、もう無い）なら、HTML の中の画像をふつうの画像として `asset/` に入れる。名前は元のもの。受け取る `src` は `data:image/` だけで、`fetch` を使わずに読む（画面の CSP は `connect-src 'none'`）。
- 目印は、ほかのアプリも書けるので、信用しない。`copiedPicture` が、フォルダの印、プロジェクトの中であること、画像であることを確かめる。

- [ ] **Step 1: 失敗するテストを書く**
  - コピーして同じフォルダのノートに貼ると、リンクだけで、`asset/` のファイルは増えない。PNG と SVG、プレビューとソース表示、段落と表のセル。
  - 別のフォルダを開いて貼ると、複製が入る。コピーしたあとで元の画像を消しても、同じ。
  - `data-konai-note` のフォルダの印を書き換えたもの、`../` を含むもの、`asset/x.sh` を指すもの → リンクにならず、`copiedPicture` は `null`。
  - ほかのアプリの HTML（ブラウザ、表計算）の貼り付けは、今までどおり。文章の中に `data-konai-note` の画像が混じった HTML でも、文章が消えない。
- [ ] **Step 2:** FAIL を見る。
- [ ] **Step 3:** 実装する。Electron 45 のクリップボードの書き方は、konai-draw の `copy-png` と、フェーズ 1 の smoke の `images:paste:clipboard` が手本。HTML の属性が両 OS で残ることを、最初に確かめる。残らなければ、止めて報告する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS（クリップボードの本物は、Windows の CI で見る）。
- [ ] **Step 5:** Commit `feat: a picture that is copied in the app is linked, not doubled`。

### Task 9: 本物の konai-draw との通しと、文書

**Files:** Create `scripts/check-draw.mjs`。Modify `.github/workflows/ci.yml`、`package.json`（`check-draw`）、`README.md`、`docs/e2e.md`、`docs/startup.md`。

`npm run check-draw -- <konai-draw のプログラム>`。パッケージにした note を `scripts/outside.mjs` で外から動かす。note の使い捨ての設定に、本物の場所を入れておく。konai-draw の設定も `KONAI_APP_DATA` で使い捨てにする（環境は、note から draw へ伝わる）。draw を `outside.mjs` で起動するときの `profile` も、同じフォルダにする（draw は自分の設定の場所を移すので、違うと `DevToolsActivePort` が見つからない）。Linux の CI では `xvfb-run` の中で動かす（note が起動する draw は、本物のウィンドウを出す）。

1. **draw が動いていないとき**：note で `/konai-draw` → `通し`。draw が `通し.konai` を開いたことは、`KONAI_APP_DATA` の `live.json` で、draw が動いている間に見る（実体のパスで比べる。note が起動した draw には、開発者ツールの口が無い）。draw を終わらせる。
2. **draw が動いているとき**：draw を `outside.mjs` で、`通し.konai` を渡して起動しておく。draw の画面で、配る版にもある `window.__konaiDebug.applyOps` で四角を 1 つ描く。保存しないまま、note でその図をダブルクリックする → 同じ画面に、四角が残っている。
3. 図のファイルに、外から丸を 1 つ足す（AI が直したときと同じ）。draw がつながり、自動保存が、四角と丸の両方をファイルに書く → ノートの画像が、枠から絵に替わる。`asset/通し.png` は PNG で、`markOf` が今の図のハッシュ。`outside.mjs` は画面に本物のキーを送れるが、Ctrl+S は draw のメニューのキーなので、届かないと見ている。人が見る 1 行（下の `docs/e2e.md`）で確かめる。
4. draw がその図を開いたまま、note で 2 つ目の図を入れる → `live.json` に、2 つ目の図も開いたことが出る。どのウィンドウか、プロセスがいくつかは見ない。draw が描きかけについて聞く形なら、この前に保存が済んでいるので、問いは出ない。
5. 終わりに、起動したもの（切り離された draw も）を、`KONAI_APP_DATA` のパスで見分けて終わらせ、1 つも残らない。

- CI：konai-draw のリポジトリを、A が入った commit で固定して取り、`npm ci`、フォルダの形のパッケージだけを作って通す。両 OS。足す時間は、OS ごとに 3 分まで。超えるなら、できたものをキャッシュする。
- 起動時間を測り直す。図を見るのは一覧とノートが出たあとなので、変わらないはず。図が 100 枚あるフォルダでも測る。
- README：konai-draw の入れ方、探す場所、`asset/` の決まり、PNG を Git に入れること。Windows では、持ち運び版の konai-draw は絵を作るたびに自分を展開し、10 秒ほどかかるので、インストールする版をすすめる。
- `docs/e2e.md`：いま人が見るものに 1 行だけ足す（「`/konai-draw` で図を入れ、描いて保存すると、ノートに絵が出る」）。ほかは「公開前に確かめる」へ。

- [ ] **Step 1:** `check-draw` を書き、A の無い konai-draw（0.9.5）で動かす → 「古い」と言って FAIL するのを見る。
- [ ] **Step 2:** A の入った konai-draw で動かす → PASS。10 回続けて通る。
- [ ] **Step 3:** CI に入れ、両 OS で緑。
- [ ] **Step 4:** 文書を直す。
- [ ] **Step 5:** Commit `test: the whole way with the real konai-draw, on both systems`。

---

## 設計書からの足し引き

| 設計書 | この計画 | 理由 |
|---|---|---|
| 最後に絵を作ったときの `.konai` のハッシュを、ユーザーデータ領域に覚える | PNG の中に印として入れ、記録は持たない | 記録は PC ごとなので、`git pull` で揃って届いた組を描き直したり、逆に古い絵を見逃したりする。印なら、どの PC でも同じ答えになる |
| 記録が無い図（clone した直後など）は、PNG があれば作り直さない | 印があって図と違えば、作り直す。印の無い PNG には触らない | 印が違うのは、絵が古いと分かっているとき |
| 図の中身が変わったら作り直す | 拡大率とスクロールの位置だけの変化は、数えない | 見ただけの図の PNG が変わり、無関係な差分が出るのを防ぐ |
| note は「その版以上」の konai-draw を求める | 版の数字を比べず、`opens` を見る | 古い版にも安全に聞ける道が、これだけのため |
| konai-draw 側を先に済ませてから、note 側に進む | Task 1〜4 は先に始める | 今の版の描き出しだけで作れるため |
| 一覧で `.konai` を押すと konai-draw で開く | 絵と［konai-draw で開く］を出す | 一覧を矢印キーで移るだけで、別のアプリが立ち上がらないように |
| フォルダを選ぶとサムネイル | 名前を押したときだけ。開閉の印では替わらない | ノートを見ながら一覧を開けるように（上の 2 番） |
| 絵の大きさは決めていない | 長い辺 2000px まで | Git に入れるファイルを小さくするため（上の 3 番） |

## このフェーズでやらないこと

図の名前の変更・削除へのリンクの追従。ふつうの画像を konai-draw で編集すること。ソース表示での `/konai-draw`。note のウィンドウの中で描くこと。使われなくなった PNG の片付け。

## 順番

Task 1 → 2 → 3 → 4 → 7 → 8 → 5 → 6 → 9。番号は変えない。

8 までは、今の konai-draw で作れる。5、6、9 は、A が konai-draw の main に入ったという PM の知らせを待つ（始める時期は未定）。
