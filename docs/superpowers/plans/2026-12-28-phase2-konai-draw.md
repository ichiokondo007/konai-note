# konai-note フェーズ 2「konai-draw 連携」 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ノートで `/konai-draw` と打って図を入れ、konai-draw で描いて保存すると、ノートの絵がひとりでに新しくなる。画像の入ったフォルダは、サムネイルの一覧で見られる。

**Architecture:** 図の正本は `asset/konai/名前.konai`、ノートに出る絵は `asset/名前.png`。main が konai-draw を探し、起動し、絵を作らせる。画面は「この図を開いて」「作り直して」と頼むだけで、プログラムの場所にも `.konai` の書き込みにも触れない。絵を作り直すかどうかは、`src/core/drawings.ts` の純粋な関数 1 つが決める。

**Tech Stack:** フェーズ 1 と同じ。依存は増やさない。相手は konai-draw（いま 0.9.3。A の変更を入れた版が要る）。

**Spec:** `docs/superpowers/specs/2026-12-26-konai-note-design.md`（4.2、4.3、6.3 のフェーズ 2、8.2）

## 先に決めてほしいこと（PM へ）

どれも、答えが無ければ「おすすめ」で進める。

1. **2 つ目の図を開いたとき、konai-draw はどう開くか。** おすすめ：今のウィンドウで開く（保存していない変更があれば、今ある「保存する／保存しない／キャンセル」を聞く）。konai-draw はウィンドウも自動保存も 1 つの作りなので、いちばん小さい変更で済む。新しいウィンドウで開く形は、自動保存とメニューの作り直しになる。
2. **一覧でフォルダを押したとき。** 設計書は「画像の入ったフォルダを選ぶと、右にサムネイル」。そのまま作ると、`docs/` を開きたいだけのときも、ノートがサムネイルに替わる。おすすめ：開閉の印（▸）を押したときは開閉だけ。名前を押したときは、開閉に加えて、画像があればサムネイル。
3. **絵の大きさ。** konai-draw の既定（2 倍、長い辺 8000px まで）だと、試した図で 3.3 MB だった。PNG は Git に入れるので、長い辺を 2000px までにする。おすすめのとおりなら、同じ図で 1.5 MB ほどになる見込み（2400px で 1.8 MB、1600px で 1.1 MB だった）。

## 確かめた事実（2026-12-28、konai-draw 0.9.3 のコードと、`dist/linux-unpacked` での実行）

- `konai-draw --konai-render <入力> <出力>` は 0.3〜0.8 秒で終わり、ウィンドウを出さない。失敗は終了コード 1 と、stderr の `konai-draw render: …`。
- **空の図と、壊れた図は、同じ失敗になる**（`the file is not a drawing, or it is empty`）。見分けるのは note 側でする。
- `.konai` を引数で渡しても、今は開かない。**未知の引数でも、ふつうにウィンドウが開く**ので、`--version` のような聞き方は古い版に使えない。`--konai-render` に付けた知らない語は、ウィンドウを出さずに終了コード 1 になる。これを版の見分けに使う（A1）。
- 二重起動の扱いは無い。2 つ動かすと、同じ `autosave.konai` に両方が書く。
- 開いた図のファイルが外で変わると、konai-draw は取り込む（ライブ同期）。人の変更がファイルに書かれるのは、Ctrl+S か、つながったあとの自動保存のとき。つまり、ノートの絵が変わるのもそのとき。
- 空の図：`{ "type": "konai-draw", "version": 2, "elements": [], "appState": { "viewBackgroundColor": "#ffffff", "zoom": 1, "scrollX": 0, "scrollY": 0 }, "files": {} }`。
- konai-draw のリポジトリは公開されている。note の CI から取って、本物で確かめられる。

## Global Constraints

- フェーズ 1 の計画の Global Constraints は、すべてそのまま（通信しない、sandbox、`erasableSyntaxOnly`、対訳表、Linux と Windows、Markdown を変えない決まり、プロジェクトの中に設定を書かない）。
- `src/editor` と `src/main` は互いに import しない。`ipcMain` は `src/main/ipc.ts` だけ。画面が書けるものは `src/core/mayWrite.ts` が決め、**`.konai` を足さない**。空の図は main が自分の中身で作る。
- 画面は、プログラムの場所を渡せない。設定の `konaiDraw` は、`lastRoot` と同じく main だけが書く。
- konai-draw に渡すのは、開いたフォルダの `asset/konai/` にある、実体も `.konai` のファイルだけ（symlink を追ったあとで確かめる）。シェルは通さない（`shell: true` を使わない。Windows の `.cmd` は採らない）。
- PNG と `.konai` はコミットされるファイル。**触っていない図の PNG を書き換えない。** 作り直した中身が今の PNG と同じなら、書かない。
- 図の決まり：`asset/名前.png` ↔ `asset/konai/名前.konai`。`asset/` の直下だけ。対になる `.konai` が無い画像は、ふつうの画像。
- 1 Task が 1 PR。main へは PM がマージする。CI が両 OS で緑、レビュー済みで完了。

## Review Focus

1. **図を描いている途中で保存を何度もする** → 絵は最後の中身になる。古い絵が後から上書きしない。Task 3。
2. **`git pull` で `.konai` と PNG が一緒に変わった** → 作り直さない（PC ごとの描き方の差で、無関係な差分が出ない）。Task 1 と 3。
3. **名前を聞いている間、図を作っている間に、別のノートへ移る・閉じる** → 書きかけは失わない。リンクは元のノートに入るか、何も起きないかのどちらか。Task 4。
4. **konai-draw が無い、古い、途中で落ちる、返事をしない** → 固まらない。何をすればよいかを言う。ほかの機能は動く。Task 2 と 3。
5. **大文字小文字だけ違う名前、`CON`、`a/b`、とても長い名前、`#` や空白の入った名前** → Windows でも開ける名前だけを作り、リンクが正しく絵を指す。Task 1 と 4。

---

## A. konai-draw 側に要る変更（konai-draw のリポジトリで、別に進める）

**この計画では konai-draw を変えない。** 下は、note が頼りにする約束。konai-draw の進め方（設計 → 計画 → 実装 → 版を上げる）で作り、**B の Task 4 より先に main に入れる**。B の Task 1〜3 は、今の 0.9.3 のままで作れる。

### A1. 自分のことを答える

`konai-draw --konai-render --konai-about <out.json>` で、`{ "name": "konai-draw", "version": "<版>", "opens": true }` を書き、終了コード 0 で終わる。ウィンドウを出さず、`userData` に触れない。

- `opens` は「A2 と A3 ができる」という意味。note は版の数字を比べず、これだけを見る。
- 0.9.3 は同じ語で終了コード 1 になり、`out.json` を書かない（確かめた）。note はこれを「古い」と読む。
- 確かめ方：`scripts/smoke` に、JSON の中身と終了コード、ウィンドウが出ないこと。

### A2. ファイルを指定して起動する

`konai-draw <path.konai>` で、その図を開いて起動する。［開く］で選んだときと同じ扱い（`approvedPaths` に入れる、ライブ同期を始める、同じフォルダの設定を読む）。

- 対象は、フラグでない最初の引数。`.konai` と `.json`。相対パスは、打ったフォルダから。
- **前回の自動保存に、保存していない図が残っているとき**は、それを出したうえで、今の［保存する／保存しない／キャンセル］を聞いてから開く。黙って捨てない。
- 無いファイル、図でないファイル：今と同じ知らせを出し、ふつうに起動する。
- 確かめ方：起動してタイトルと要素が出る／保存していない自動保存が残っていると聞く／無いファイルで落ちない。

### A3. 既に動いているときに、別のファイルを指定された

- `.konai` を渡されて起動し、既に konai-draw が動いていたら、動いているほうが今のウィンドウで開いて前に出る。渡したほうはすぐ終了コード 0 で終わる（`requestSingleInstanceLock` と `second-instance`）。
- 同じ図なら、開き直さずに前に出るだけ（描きかけが消えない）。違う図なら、保存していない変更を聞いてから開く。
- 引数なしの 2 つ目の起動は、今のまま（この変更で振る舞いを変えない）。`--mcp` と `--konai-render` は、ロックに関わらない。
- 確かめ方：同じ図で描きかけが残る／違う図で聞く／MCP と描き出しが、アプリが動いていても動く。

---

## File Structure（konai-note）

```
src/core/drawings.ts          図と絵の対応、名前、空の図、作り直すかどうか（純粋）
src/core/drawPlaces.ts        konai-draw を探す場所の一覧（純粋。claudeCandidates と同じ形）
src/main/konaiDraw.ts         見つける、版を聞く、図を開く、絵を描かせる（起動するのはここだけ）
src/main/drawingFiles.ts      空の図を作る。PNG を置き換える。実体を確かめる
src/main/drawingPictures.ts   絵の作り直しの順番と、作った記録
src/main/drawingRecords.ts    userData/drawings.json の読み書き
src/editor/drawings.ts        図を入れる、開く、作り直す（画面側。知らせの文言も）
src/editor/nameBox.ts         ノートの上で名前を聞く小さな枠
src/editor/pictureGrid.ts     サムネイルの一覧と、1 枚の画面
scripts/smoke/draw.cjs        smoke の新しい段 `draw`（偽物の konai-draw）
scripts/smoke/fakeDraw.cjs    偽物。--konai-render、--konai-about、ファイルを開く、を真似る
scripts/check-draw.mjs        本物の konai-draw との通し
```

変えるもの：`src/core/api.ts`、`settings.ts`、`i18n.ts`、`labels.ts`、`src/main/calls.ts`、`main.ts`、`src/editor/images.ts`、`preview.ts`、`previewFiles.ts`、`rightSide.ts`、`tree.ts`、`fileView.ts`、`.github/workflows/ci.yml`、`README.md`、`docs/e2e.md`。

---

### Task 1: 図の決まり（core）

**Files:** Create `src/core/drawings.ts`、`src/core/drawPlaces.ts`。Test `tests/drawings.test.ts`、`tests/drawPlaces.test.ts`。

**Interfaces — Produces:**

```ts
export const DRAWINGS = 'asset/konai';
/** asset/x.png → asset/konai/x.konai。asset/ の直下の .png でなければ null。 */
export function drawingOf(picture: string): string | null;
/** asset/konai/x.konai → asset/x.png。それ以外は null。 */
export function pictureOf(drawing: string): string | null;
/** 打たれた名前から、拡張子なしの名前。使えないときは null。 */
export function drawingName(typed: string): string | null;
export const EMPTY_DRAWING: string;
export function drawingState(text: string): 'empty' | 'drawn' | 'notDrawing';
/** どれも中身のハッシュ。picture: null は、PNG が無い。 */
export interface Pair { drawing: string; picture: string | null }
/** make: 作る。adopt: 今の 2 つを記録するだけ。nothing: 何もしない。 */
export function pictureTask(now: Pair, recorded: Pair | null): 'make' | 'adopt' | 'nothing';
/** 場所の候補。先のものほど優先。絶対パスだけ。 */
export function drawPlaces(o: { platform: string; env: Readonly<Record<string, string | undefined>>; home: string; chosen: string | null }): string[];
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
  for (const n of ['', '.', 'a/b', 'a:b', 'CON', 'con.x', '.konai', 'x'.repeat(200)]) assert.equal(drawingName(n), null);
});
test('empty, drawn, or no drawing', () => {
  assert.equal(drawingState(EMPTY_DRAWING), 'empty');
  assert.equal(drawingState(`\uFEFF${EMPTY_DRAWING}`), 'empty');
  assert.equal(drawingState('{"type":"konai-draw","elements":[{"type":"rectangle"}]}'), 'drawn');
  for (const t of ['', '{', '[]', '{"type":"excalidraw","elements":[]}', '{"type":"konai-draw"}']) assert.equal(drawingState(t), 'notDrawing');
});
test('when a picture is made', () => {
  const at = (drawing: string, picture: string | null) => ({ drawing, picture });
  assert.equal(pictureTask(at('d1', null), null), 'make');            // PNG が無い
  assert.equal(pictureTask(at('d1', null), at('d1', 'p1')), 'make');  // PNG が消された
  assert.equal(pictureTask(at('d1', 'p1'), null), 'adopt');           // clone した直後
  assert.equal(pictureTask(at('d1', 'p1'), at('d1', 'p1')), 'nothing');
  assert.equal(pictureTask(at('d2', 'p1'), at('d1', 'p1')), 'make');  // 図だけ変わった
  assert.equal(pictureTask(at('d2', 'p2'), at('d1', 'p1')), 'adopt'); // 一緒に変わった（git pull）
  assert.equal(pictureTask(at('d1', 'p2'), at('d1', 'p1')), 'adopt'); // 人が PNG を替えた
});
```

  名前の長さの上限は、`.konai` を付けて UTF-8 で 255 バイト（Linux のファイル名の上限）。`drawPlaces` のテスト：`chosen` が先頭。`PATH` の順。相対パスと空の項目は飛ばす。Windows は `konai-draw.exe` だけで、`%LOCALAPPDATA%\Programs\konai-draw\` と `%ProgramFiles%\konai-draw\` が続く。Linux は `konai-draw` で、`~/.local/bin`、`/usr/local/bin` が続く。同じものは 1 度だけ。
- [ ] **Step 2:** `npm test` → FAIL（モジュールが無い）。
- [ ] **Step 3:** 実装する。`validName`（`paths.ts`）を使う。Windows のパスは `path.win32` を使わず、文字列でつなぐ（core は Node を使わない）。
- [ ] **Step 4:** `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: which picture belongs to which drawing, and when it is made again`。

### Task 2: konai-draw を見つけて動かす（main）

**Files:** Create `src/main/konaiDraw.ts`、`src/main/drawingFiles.ts`、`scripts/smoke/fakeDraw.cjs`。Modify `src/core/settings.ts`（`konaiDraw: string | null`）、`src/main/calls.ts`（`saveSettings` で画面からの値を捨てる）。Test `tests/main/konaiDraw.test.ts`、`tests/main/drawingFiles.test.ts`。

**Interfaces — Consumes:** Task 1 の `drawPlaces`、`DRAWINGS`、`EMPTY_DRAWING`、`pictureOf`。**Produces:**

```ts
export interface Program { command: string; args: string[]; env?: Record<string, string> }
export type Found = { kind: 'ready' | 'old'; program: Program } | { kind: 'none' };
export interface KonaiDraw {
  /** 一度見つけたら覚える。設定が変わるか、起動に失敗したら探し直す。 */
  find(): Promise<Found>;
  /** 図をウィンドウで開く。起動を待つだけで、終わりは待たない。 */
  open(file: string): Promise<'opened' | 'none' | 'old' | 'failed'>;
  /** PNG を out に作る。古い版でもできる。 */
  render(file: string, out: string): Promise<'made' | 'none' | 'failed'>;
}
export function createKonaiDraw(o: { places(): string[]; fixed?: Program; aboutMs?: number; renderMs?: number }): KonaiDraw;
/** drawingFiles.ts */
export function drawingFile(root: string, rel: string): Promise<string>;                 // 実体を確かめた絶対パス。違えば reject
export function makeDrawing(root: string, name: string): Promise<'made' | 'taken'>;
export function putPicture(root: string, drawing: string, png: Uint8Array): Promise<'written' | 'same'>;
```

- 絵は `['--ozone-platform=headless', '--konai-render', 図, 出力, '--konai-max=2000']`。出力は OS の一時フォルダ。30 秒で止める。版は 10 秒で止め、その場合は `old` とする。
- 渡す環境から、自分のものを抜く：`ELECTRON_RUN_AS_NODE`、`APPIMAGE`、`APPDIR`、`OWD`、`ARGV0`、`PORTABLE_EXECUTABLE_*`。AppImage から起動した note が、AppImage の draw を起動しても混ざらないように。
- `open` は `detached`、`stdio: 'ignore'`、`unref`、`windowsHide: false`。note を閉じても、draw は残る。
- `putPicture` は、フェーズ 1 の書き方（一時ファイル → 置き換え）を使う。`asset/` の直下で、実体も `.png` のときだけ。
- `fixed` は、smoke 用の版（`--debug`）だけが `KONAI_NOTE_DRAW`（JSON の `Program`）から渡す。配る版に残らないことは、既存の `check-package` の「nothing for tests in it」が見る。

- [ ] **Step 1: 失敗するテストを書く**（偽物は `node scripts/smoke/fakeDraw.cjs`。振る舞いは環境変数 `FAKE_DRAW` で選ぶ）
  - `find`：答えれば `ready`。0.9.3 のように終了コード 1 なら `old`。返事が無ければ `aboutMs` のあと `old` で、プロセスが残らない。どこにも無ければ `none`。候補がフォルダや、実行できないファイルなら、次へ進む。プロジェクトの中を指す `PATH` は使わない。
  - `render`：`made` で PNG がある。落ちたら `failed`。止まったら `renderMs` のあと `failed` で、子も残らず、一時ファイルも残らない。空白と日本語のあるパスで動く。
  - `open`：図の絶対パスが 1 つの引数として届く。呼んだ側がすぐ戻る。`old` なら起動しない。
  - `drawingFile`：`asset/konai/x.konai` は通る。`../x.konai`、`docs/x.konai`、`asset/konai/x.md`、`.konai` の名前で `.sh` を指す symlink、プロジェクトの外を指す symlink は reject。
  - `makeDrawing`：中身が `EMPTY_DRAWING` と 1 バイトも違わない。フォルダが無ければ作る。`Hoge` があるとき `hoge` は `taken`（Linux でも）。`.konai` が無くても `asset/hoge.png` があれば `taken`。
  - `putPicture`：同じ中身なら `same` で、更新日時も変わらない。
  - 設定：画面から来た `konaiDraw` は捨てる。相対パスは `null` になる。
- [ ] **Step 2:** `npm test` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** `npm test` → PASS。Linux では、手元の konai-draw 0.9.3 でも `find` が `old`、`render` が `made` になることを、手で 1 度見る。
- [ ] **Step 5:** Commit `feat: finds konai-draw, opens a drawing in it, and has it draw a picture`。

### Task 3: 絵がひとりでに新しくなる

**Files:** Create `src/main/drawingPictures.ts`、`src/main/drawingRecords.ts`、`src/editor/drawings.ts`、`scripts/smoke/draw.cjs`。Modify `src/core/api.ts`、`src/main/calls.ts`、`main.ts`、`src/editor/images.ts`、`rightSide.ts`、`src/core/i18n.ts`、`scripts/run-smoke.mjs`。Test `tests/main/drawingPictures.test.ts`、smoke の段 `draw`。

**Interfaces — Consumes:** Task 1 の `pictureTask`、`drawingState`。Task 2 の `render`、`putPicture`。**Produces:**

```ts
// KonaiNoteApi に足す
/** この画像の図があるか。あれば `.konai` のパス。 */
drawingFor(picture: string): Promise<string | null>;
/** 絵を作り直す（記録に関わらず）。 */
redraw(drawing: string): Promise<'made' | 'same' | 'empty' | 'notDrawing' | 'none' | 'failed'>;
// drawingPictures.ts
export interface DrawingPictures {
  /** 見張りの知らせ。asset/konai/ の外は無視する。 */
  changed(paths: string[]): void;
  /** フォルダを開いて、一覧とノートが出たあとに、1 度だけ全部を見る。 */
  catchUp(): Promise<void>;
  redraw(drawing: string): ReturnType<KonaiNoteApi<never>['redraw']>;
  /** フォルダが替わる、アプリが終わる。動いている描き出しを止める。 */
  stop(): void;
}
// images.ts の Images に足す
/** 画像のファイルが変わった。その画像を指す <img> だけ、読み直す。 */
changed(paths: string[]): void;
```

- 変わってから 500 ms 静かになったら、`pictureTask` で決める。描くのは 1 つずつ。**描いている間に同じ図が変わったら、できた絵は捨て、もう 1 度描く**（描く前と後のハッシュを比べる）。
- 記録は `userData/drawings.json`：`{ [`.konai` の絶対パス]: Pair }`。ハッシュは SHA-256。壊れていたら空とする（＝何も作り直さない側）。書き込みはフェーズ 1 の `settingsFile.ts` と同じく、順番に、一時ファイルから置き換える。
- 空の図は描かせない。PNG が無く、図があるときは、画像の場所に「まだ描かれていません（ダブルクリックで konai-draw を開く）」の枠を出す（`imageNotDrawn`）。図も無ければ、今までの「見つかりません」。
- ひとりでに描けなかったときは、下の帯に 1 度だけ知らせる（`drawNone`、`drawFailed`）。図ごとに繰り返さない。文字を打つ手は止めない。
- 図の右クリック（プレビュー）：［konai-draw で開く］（Task 5 で動く）と［絵を作り直す］。枠でも同じ。

- [ ] **Step 1: 失敗するテストを書く**（`render` は手で返せる偽物。時計に頼らない）
  - 続けて 3 回変わると、描くのは 1 回で、最後の中身。描いている間に変わると、もう 1 度描いて、最後の中身が残る。
  - `.konai` と PNG が一緒に変わると、描かず、記録だけが新しくなる。
  - `catchUp`：記録が無く PNG がある図は描かない。記録と違う図だけ描く。PNG の無い図は描く。空の図は描かない。
  - 描いた結果が同じなら、PNG の更新日時は変わらない。
  - 描いている間に `stop()` すると、前のフォルダに何も書かない。
  - 記録のファイルが壊れていても、起動し、PNG は 1 つも変わらない。
- [ ] **Step 2: smoke の段 `draw` に書く**（偽物の konai-draw）
  - 開いたノートの図の `.konai` を書き換えると、画面の画像の大きさが新しい絵のものに変わる。ノートのファイルは 1 バイトも変わらず、「保存済み」のまま。カーソルも動かない。
  - PNG の無い図で「まだ描かれていません」。描くと、絵に替わる。
  - konai-draw が無いと、知らせが 1 度だけ出て、ノートは書けて保存できる。
- [ ] **Step 3:** `npm test` と `KONAI_NOTE_STEPS=draw npm run smoke` → FAIL。
- [ ] **Step 4:** 実装する。
- [ ] **Step 5:** `npm test` と smoke の全段 → PASS。
- [ ] **Step 6:** Commit `feat: the picture of a drawing is made again when the drawing changes`。

### Task 4: `/konai-draw` で図を入れる

**A が konai-draw の main に入ってから始める。**

**Files:** Create `src/editor/nameBox.ts`。Modify `src/editor/preview.ts`（`buildMenu`）、`previewFiles.ts`（場所を持って待つ仕組みを、画像と共に使えるようにする）、`drawings.ts`、`src/core/api.ts`、`labels.ts`、`i18n.ts`。Test smoke の段 `draw`、`roundtrip`。

**Interfaces — Consumes:** Task 2 の `find`、`open`、`makeDrawing`。**Produces:**

```ts
// KonaiNoteApi に足す
konaiDraw(): Promise<'ready' | 'old' | 'none'>;
newDrawing(name: string): Promise<'made' | 'taken' | WriteFailure>;
openDrawing(drawing: string): Promise<'opened' | 'none' | 'old' | 'failed'>;
/** 場所を人に選んでもらい、設定に入れる。false：やめた、または konai-draw ではない。 */
chooseKonaiDraw(): Promise<boolean>;
```

流れ：メニューの「図（konai-draw）」→ `konaiDraw()` → 名前の枠 → `newDrawing` → リンクを書く → `openDrawing`。

- **`none` か `old` なら、何も作らず、何も書かない。** 知らせに、入手先（`https://github.com/ichiokondo007/konai-draw`。文字だけ）と［場所を選ぶ…］。`old` は「konai-draw を新しくしてください」。
- メニューの項目は `そのほか` の組。`/konai-draw`、`/図`、`／図` で絞り込める（`menuText.ts` のテストに足す）。
- 名前の枠：ノートの上、カーソルの近く。変換の確定の Enter では決まらない（`nameInput.ts` と同じ扱い）。Esc でやめると、`/` の行も残らず、ノートは元のまま。使えない名前は、枠の中で理由を言う。
- `taken` のとき：［別の名前にする］（枠に戻る）と［その図を使う］（リンクだけ書き、図は開かない）。同じ名前の PNG だけがあって `.konai` が無いときは、［別の名前にする］だけ。
- 書くもの：`![名前](相対リンク)`。`relativeLink` と、画像の貼り付けと同じ入れ方（表のセルの中では、文の中の画像）。元に戻すと 1 度で消える。ファイルは残る。
- 名前を聞いている間にノートを離れると、枠は消え、何も作らない。`newDrawing` の返事を待っている間は、画像の貼り付けと同じく `images.settled()` が待つので、離れるのはリンクが入ってから。

- [ ] **Step 1: 失敗する smoke を書く**
  - `docs/api.md` の空の段落で `/konai-draw` → `構成図` → ファイルが `![構成図](../asset/構成図.png)`、`asset/konai/構成図.konai` が空の図、偽物に絶対パスが届く。`README.md` では `asset/構成図.png`。
  - 日本語の変換の確定の Enter で決まらない。Esc で、ファイルが 1 バイトも変わらない。
  - 既にある名前で 2 つの選び方。大文字小文字だけ違う名前でも同じ。
  - `none` と `old` で、`asset/` もリンクもできない。
  - 名前の枠を出したまま別のノートへ移ると、どちらのノートも変わらない。`newDrawing` の返事を遅らせて移ると、リンクは元のノートに入る。
  - 表のセル、リストの中。元に戻す 1 回で、入れる前に戻る。
- [ ] **Step 2:** `KONAI_NOTE_STEPS=draw npm run smoke` → FAIL。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: /konai-draw puts a new drawing into the note and opens it`。

### Task 5: 図を開く

**Files:** Modify `src/editor/images.ts`、`drawings.ts`、`fileView.ts`（`.konai` を押したとき）、`rightSide.ts`、`i18n.ts`。Test smoke の段 `draw`。

**Interfaces — Consumes:** `drawingFor`、`openDrawing`、`chooseKonaiDraw`。

- プレビューと、［並べる］の右で、図をダブルクリックすると konai-draw で開く。「まだ描かれていません」の枠も同じ。キーボードでは、図を選んで Enter（外部の画像の `outsideKeys.ts` と同じ道）。
- 対になる `.konai` が無い画像は、今までどおり。
- 一覧で `.konai` を押すと、右に絵（あれば）と［konai-draw で開く］。`asset/konai/` の外の `.konai` は、対になる絵が無いので、［フォルダで表示］だけにする（開くのは `asset/konai/` の図だけ、という決まりのため）。
- `none`、`old`、`failed` の知らせは、Task 4 と同じもの。

- [ ] **Step 1: 失敗する smoke を書く**：ダブルクリックで 1 度だけ届く（続けて 2 回しても、同じ図が 2 つ起動されない）。ふつうの画像では何も届かない。Enter で届く。ダブルクリックしてもノートのファイルは変わらない。`.konai` を一覧で押したときの 2 通り。
- [ ] **Step 2:** FAIL を見る。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。
- [ ] **Step 5:** Commit `feat: a double click on a drawing opens it in konai-draw`。

### Task 6: 画像の一覧（サムネイル）

**Files:** Create `src/editor/pictureGrid.ts`。Modify `src/editor/tree.ts`（印と名前の押し分け）、`rightSide.ts`、`images.ts`（貼り付け）、`src/core/api.ts`、`src/main/calls.ts`、`src/style.css`、`i18n.ts`。Test smoke の段 `draw`、`images`、`settings`（英語と暗い色）。

**Interfaces — Produces:**

```ts
// KonaiNoteApi に足す
/** 画像をクリップボードへ。noteOnly：ほかのアプリでは貼れない種類（SVG など）。 */
copyPicture(path: string): Promise<'copied' | 'noteOnly'>;
/** 貼られた HTML が、このフォルダの画像をコピーしたものなら、そのパス。 */
copiedPicture(html: string): Promise<string | null>;
```

- 名前を押したフォルダに画像が 1 つでもあれば、右がサムネイルになる。前のノートは、ほかのファイルを開くときと同じ道で、保存してから閉じる。画像が無ければ、右は変わらない。
- カード：絵（`loading="lazy"`）と名前。図には印（✎）。押すと 1 枚の画面：［← 一覧へ］、名前、［コピー］、図だけ［編集］（Task 5 の道）。矢印キーと Enter でも動き、スクリーンリーダーに名前と「図」が読まれる。
- 一覧は、外での追加・削除・変更に付いてくる。変わったカードだけを読み直す。
- コピーは、PNG に加えて、目印の HTML を置く：`<img src="konai-asset://p/<path>" data-konai-note="<開いたフォルダの SHA-256 の先頭 16 桁>">`。**ノートに貼ると、複製を作らず、その画像へのリンクが入る。** 別のフォルダのノートでは、ふつうの画像として `asset/` に入る。画像が消えていたら、同じくふつうの画像。
- 目印は画面のものなので、信用しない。`copiedPicture` が、フォルダの印、プロジェクトの中であること、画像であることを確かめる。

- [ ] **Step 1: 失敗するテストを書く**
  - 画像のあるフォルダとないフォルダ、印と名前の押し分け。打ちかけのノートは保存されてから替わり、保存できないときは替わらない。
  - 200 枚の画像で、見えている分だけが読まれる。
  - 図のカードだけに印と［編集］。
  - コピーして同じフォルダのノートに貼ると、リンクだけで、`asset/` のファイルは増えない。別のフォルダを開いて貼ると、複製が入る。`data-konai-note` を書き換えた HTML、`../` を含む HTML は、リンクにならない。
  - 一覧を出している間に画像が足される、消される、変わる。
- [ ] **Step 2:** FAIL を見る。
- [ ] **Step 3:** 実装する。
- [ ] **Step 4:** smoke の全段と `npm test` → PASS。明るい色と暗い色の画面を、人の目で見る（`KONAI_NOTE_SHOTS`）。
- [ ] **Step 5:** Commit `feat: a folder with pictures is shown as cards; a picture that is copied is linked, not doubled`。

### Task 7: 本物の konai-draw との通しと、文書

**Files:** Create `scripts/check-draw.mjs`。Modify `.github/workflows/ci.yml`、`package.json`（`check-draw`）、`README.md`、`docs/e2e.md`、`docs/startup.md`。

- `npm run check-draw -- <konai-draw のプログラム>`：パッケージにした note を、`scripts/outside.mjs` の道（外から）で動かす。設定の `konaiDraw` に本物の場所を入れた、使い捨ての設定で始める。
  1. `/konai-draw` で `通し` を入れる → 本物の konai-draw が立ち上がり、`通し.konai` を開いている（draw の画面も同じ道で見る）。
  2. draw で四角を 1 つ描いて Ctrl+S → ノートの画像が、枠から絵に替わる。`asset/通し.png` が本物の PNG。
  3. 図をもう 1 度ダブルクリック → draw は 2 つにならない。
  4. 終わりに、起動したものが 1 つも残らない。
- CI：konai-draw のリポジトリを、A が入った commit で固定して取り、`npm ci`、パッケージ（フォルダの形だけ）を作って通す。両 OS。足す時間は、OS ごとに 3 分まで。超えるなら、できたものをキャッシュする。
- 起動時間を測り直す。`catchUp` は一覧とノートが出たあとなので、変わらないはず。図が 100 枚あるフォルダでも測る。
- README：konai-draw の入れ方、探す場所、`asset/` の決まり、PNG を Git に入れること。Windows では、持ち運び版の konai-draw は絵を作るたびに自分を展開して遅いはずなので、インストールする版をすすめる。
- `docs/e2e.md`：人が見るのは 1 行だけ足す（「`/konai-draw` で図を入れ、描いて保存すると、ノートに絵が出る」）。ほかは「公開前に確かめる」へ。

- [ ] **Step 1:** `check-draw` を書き、konai-draw 0.9.3 で動かす → 「古い」と言って FAIL するのを見る。
- [ ] **Step 2:** A の入った konai-draw で動かす → PASS。10 回続けて通る。
- [ ] **Step 3:** CI に入れ、両 OS で緑。
- [ ] **Step 4:** 文書を直す。
- [ ] **Step 5:** Commit `test: the whole way with the real konai-draw, on both systems`。

---

## 設計書からの足し引き

| 設計書 | この計画 | 理由 |
|---|---|---|
| 記録は `.konai` のハッシュ | `.konai` と PNG の両方 | `git pull` で両方が変わったとき、描き直して無関係な差分を出さないため |
| note は「その版以上」の konai-draw を求める | 版の数字を比べず、`opens` を見る | 古い版にも安全に聞ける道が、これだけのため |
| 絵の大きさは決めていない | 長い辺 2000px まで | Git に入れるファイルを小さくするため |
| フォルダを選ぶとサムネイル | 名前を押したときだけ。開閉の印では替わらない | ノートを見ながら一覧を開けるように（上の 2 番） |

## このフェーズでやらないこと

図の名前の変更・削除へのリンクの追従。ふつうの画像を konai-draw で編集すること。ソース表示での `/konai-draw`。note のウィンドウの中で描くこと。

## 順番

Task 1 → 2 → 3 は、今すぐ始められる。A1〜A3 を、その間に konai-draw 側で進める。A が入ったら、Task 4 → 5 → 6 → 7。Task 6 は A を待たずに、3 のあとならいつでもよい（［編集］だけ、5 のあと）。
