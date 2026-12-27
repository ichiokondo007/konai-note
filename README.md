# konai-note

フォルダの Markdown を、プレビューのまま編集するデスクトップアプリ。端末で `konai-note .` と打つと、そのフォルダが開く。

- 見出し、リスト、表、コード、画像を、できあがりの形のまま直せる。Markdown のソースでも直せる。
- 打つのをやめると、自動で保存する。
- ほかのアプリがファイルを変えると、画面も新しくなる。打っている途中なら、どちらを残すかを聞く。

Linux と Windows で動く。まだ開発の途中（0.1.0）で、配布のページは無い。

## 入れ方

GitHub の [Actions の `ci`](https://github.com/ichiokondo007/konai-note/actions/workflows/ci.yml) で、成功した実行を開き、
下の Artifacts からダウンロードして展開する（GitHub へのログインが要る）。自分で作るなら `npm ci` のあとに `npm run dist`。`dist/` にできる。

### Linux

1. `konai-note-0.1.0.AppImage` を `~/Applications/` などに置き、実行権を付ける。
2. `~/.local/bin` に `konai-note` という名前のリンクを作る。

```sh
mkdir -p ~/Applications ~/.local/bin
mv konai-note-0.1.0.AppImage ~/Applications/
chmod +x ~/Applications/konai-note-0.1.0.AppImage
ln -sf ~/Applications/konai-note-0.1.0.AppImage ~/.local/bin/konai-note
```

`konai-note: command not found` と出たら、`~/.local/bin` が PATH に入っていない。

「Cannot mount AppImage」と出たら、FUSE が無い。`fuse3` を入れる（Ubuntu は `sudo apt install fuse3`。`libfuse2` は要らない）。
入れられないときは、`konai-note --appimage-extract-and-run .` で動く。起動のたびに展開するので遅くなり、展開したもの（約 300 MB）が `/tmp` に残ることがある。

#### sandbox

ノートを表示する部分は、OS に触れないように閉じ込めて（サンドボックス）動かしている。ところが Ubuntu 24.04 以降のように、
ふつうのプログラムに「ユーザー名前空間」を作らせない OS では、AppImage はそれなしで起動する。そのときは、下の帯に赤い字で
**「保護（サンドボックス）なしで動いています」** と、ずっと出る。編集はできるが、他人の書いたノートは開かないほうがよい。

保護ありで動かすには、次を 1 回打って、konai-note を開き直す。赤い字が消える。

```sh
echo 'kernel.apparmor_restrict_unprivileged_userns=0' | sudo tee /etc/sysctl.d/60-userns.conf && sudo sysctl --system
```

これは PC 全体の設定で、Ubuntu がほかのプログラムにもかけている制限が外れる。戻すには、そのファイルを消して PC を再起動する。
konai-note だけを許す AppArmor のプロファイルを書くほうが、外す範囲は狭い（試していない）。

赤い字が出る原因は、もう 1 つある。**`unshare` コマンドが無いとき**で、AppImage はこのコマンドで名前空間を作れるかを調べている。
上の設定をしても消えなければ、`unshare --version` を打ってみる。無ければ、`util-linux` を入れる。

### Windows

**署名していないので、最初に SmartScreen の警告（「Windows によって PC が保護されました」）が出る。** ［詳細情報］→［実行］で進む。

- **インストーラー**（`konai-note Setup 0.1.0.exe`）：端末から使うなら、こちら。入れたあと、入れた先のフォルダ
  （変えなければ `%LOCALAPPDATA%\Programs\konai-note`）を、環境変数の PATH に足す。新しく開いた端末から `konai-note .` が使える。
- **portable**（`konai-note 0.1.0.exe`）：インストールは要らない。好きなフォルダに置いて、ダブルクリックする。起動のたびに
  自分を展開するので、少し待つ。端末のどこで打たれたかを知ることができないので、`konai-note .` には使えない
  （フォルダやファイルをフルパスで渡せば開く）。

## 使い方

### 開く

| 打つもの | 開くもの |
|---|---|
| `konai-note .` | 今いるフォルダ |
| `konai-note docs/api.md` | そのファイル。左の一覧は、Git のリポジトリならその最上位のフォルダ、違えばファイルのあるフォルダ（ホームフォルダそのものがリポジトリのときも、ファイルのあるフォルダ） |
| `konai-note` | 前回のフォルダ。無ければ、フォルダを選ぶ画面 |

別のフォルダは、Ctrl+O か、左上のフォルダの名前から開く。打ったパスが無ければ、そう出る。

### 新しいノートを作る

メニューの［ファイル］→［新規ノート］か Ctrl+N。左の一覧に名前を入れて Enter。開いているノートと同じフォルダ（何も開いていなければ、
一番上のフォルダ）にできる。一覧の右クリックなら、作るフォルダを選べる。`.md` は付けなくてよい。

### 切り取り、コピー、貼り付け

ノートの上で右クリックすると、メニューが出る。ソース表示でも同じ。変えられない文字（並べる表示の右側、ノートではないファイル）では、選んだ所を右クリックするとコピーできる。

### 表示を切り替える

右上のボタンか Ctrl+/ で、プレビュー、ソース、並べる（左がソース、右がプレビュー）を切り替える。大きなファイルには限りがある。

| 大きさ | できること |
|---|---|
| 0.3 MB まで | すべて |
| 0.3 MB を超える | ソース表示で開く。並べる表示は選べない |
| 1 MB を超える | プレビューも選べない |
| 5 MB を超える | 開かない |

理由と計測は [docs/large-files.md](docs/large-files.md)。UTF-8 ではないファイルも開かない。

### front matter

先頭の `---` と `---` に挟まれた設定（`title: …` など）は、プレビューには出ない。あるときは、ノートの上に
「front matter があります」という行が出る。［ソースで見る］を押すと、ソース表示で直せる。
`---` のすぐ次の行が `名前:` の形（または `#` のコメント）でなければ、ただの区切り線と見て、すべてプレビューに出す。

### 画像

画像を貼り付けるか、ドロップする。画像はフォルダの一番上の `asset/` に入り、ノートには相対リンクが入る。
もともとフォルダの中にある画像は、リンクだけが入る。インターネットの画像は、押したときだけ読み込む。

### 見た目と言語

下の帯で、文字の大きさ、色（OS に合わせる・明るい・暗い）、日本語と英語を選ぶ。

### ショートカット

どこでも：

| キー | すること |
|---|---|
| Ctrl+N | 新しいノートを作る |
| Ctrl+O | フォルダを開く |
| Ctrl+S | 今すぐ保存する |
| Ctrl+F | ノートの中を探す。Enter で次、Shift+Enter で前、Esc で閉じる |
| Ctrl+/ | 表示を切り替える |
| Ctrl+Shift+L | 左の一覧を出す・しまう |
| Ctrl+= / Ctrl+- / Ctrl+0 | 文字を大きく・小さく・元の大きさに |
| Ctrl+Z | 元に戻す |
| Ctrl+Shift+Z、Ctrl+Y | やり直す |

プレビュー：

| キー | すること |
|---|---|
| `/`（空の段落で） | 見出し、リスト、表、コードなどを入れるメニュー |
| Ctrl+B / Ctrl+I / Ctrl+E | 太字・斜体・コード |
| Ctrl+Alt+1 〜 6 / Ctrl+Alt+0 | 見出し 1 〜 6・ふつうの段落 |
| Tab / Shift+Tab | 表では次・前のセル（最後のセルの Tab で行が増える）。リストでは字下げ・戻す |

ソース：Tab で字下げ、Shift+Tab で戻す。Esc のあとの Tab は、次のボタンへ移る。

左の一覧：矢印キーで動く。Enter で開く。F2 で名前を変える。Delete でごみ箱に移す。右クリック（Shift+F10）でメニューが出る。

## 決まり

- **Markdown を勝手に変えない。** 開いて何も変えなければ、ファイルは 1 バイトも変わらない。直したときに変わるのは、そのブロックだけ。
- **通信しない。** 例外は、ノートにあるインターネットの画像を、人が押して読み込むときだけ。そのときも、その画像のほかは取りに行かない。
  土台の Chromium が自分でする通信（スペルチェックの辞書のダウンロード、サーバーへの報告など）も切ってある。そのため、スペルチェックは無い。
  本物のアプリの通信の記録を見て、どこにも聞きに行っていないことを、テストのたびに確かめている。
- **フォルダに余計なものを書かない。** 書くのは、ノートと、貼った画像だけ。設定は OS のアプリ用のフォルダに置く。
  保存の途中でアプリが落ちると、`.konai-note-<英数字>.tmp` がノートの横に残ることがある。1 日より古いものは、そのフォルダを一覧に出したときに、
  OS のごみ箱へ移す（最後に打った内容が入っているかもしれないので、消してしまわない）。

## 開発

Node.js 22.18 以上。

```sh
npm ci
npm start -- <フォルダ>
```

| コマンド | すること |
|---|---|
| `npm test` | 型の検査と、単体のテスト |
| `npm run smoke` | 本物のアプリを、画面を出さずに動かすテスト |
| `npm run dist` | 使っている OS 向けのパッケージを `dist/` に作る |
| `npm run check-package` | `dist/` のパッケージの中身と、起動を確かめる |
| `npm run licenses` | 依存を変えたあとに、`THIRD_PARTY_LICENSES.md` を作り直す |
| `npm run measure`、`npm run measure-startup` | 大きなファイルと、起動時間の計測（[docs/large-files.md](docs/large-files.md)、[docs/startup.md](docs/startup.md)） |

人が確かめることは [docs/e2e.md](docs/e2e.md)、設計は [docs/superpowers/specs/](docs/superpowers/specs/)。

## ライセンス

MIT（[LICENSE](LICENSE)）。同梱しているライブラリのライセンスは [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
