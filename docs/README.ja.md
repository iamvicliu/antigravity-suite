# Antigravity Suite

[简体中文](../README.md) · [English](README.en.md) · **日本語** · [한국어](README.ko.md) · [Español](README.es.md)

> **macOS 版 Google Antigravity をさらに快適に：ワンタッチ日本語／中国語表示、離席時の Dock 通知、高速スマホ操作＆質問・権限カード応答、長文会話のフリーズ防止。**
> **メモリ上のみで動作し、公式アプリ本体や Apple 署名は一切変更しません。公式アップデートに影響せず、いつでも無効化できます。**

<p align="center">
  <img src="../assets/mac-preview.png" alt="Antigravity Suite macOS デスクトップ全景プレビュー" width="100%">
</p>
<p align="center"><sub>画面構成：会話の瞬時切替、上部コンテキスト・クォータ表示、入力補助バー、右下ナビゲーション</sub></p>

クイック移動：[主な機能](#主な機能) · [1分インストール](#1分インストールmacos) · [日常コマンド・アンインストール](#日常コマンドアンインストール) · [セキュリティ原則](#セキュリティ原則) · [詳細・開発者向け情報](#詳細開発者向け情報)

---

## 主な機能

### 1. 🇨🇳 簡体字中国語 / 英語の即時切替（ローカル翻訳・枠消費なし）

- メニューや設定画面だけでなく、AI の英語 Thinking 過程やサイドバーの会話タイトルもローカルキャッシュで翻訳し、**モデル枠を消費しません**。
- 思考ブロックを展開中に新着メッセージで勝手に閉じず、手動で変更した会話タイトルも保持します。
- **`⚙️` → `🌐 Language & Appearance`** から再起動なしでいつでも英語原版に戻せます。

### 2. 🔔 macOS Dock 未読＆ステータス通知

> **別アプリで作業していても、Dock アイコンを見るだけで「生成中か・返信済みか・承認待ちか」が一目で分かります。**

<p align="center">
  <img src="../assets/dock-preview.jpg" alt="macOS Dock 未読バッジとステータスカプセルの実機表示" width="86%">
</p>

| 現在の状態 | 右上バッジ | 下部カプセル（UI 表記） | 内容 |
| :--- | :--- | :--- | :--- |
| 生成中（未読なし） | — | 🔵 `Working` / `生成中` | バックグラウンドで処理継続 |
| 完了した新着返信あり | 🔵 青数字 | 🔵 `Unread` / `新回复` | 複数ウィンドウ重複排除で表示 |
| 操作やカードの承認待ち | 🔴 赤数字 | 🔴 `Approve` / `待审批` | 手動での確認待ち |
| 高リスク操作の警告待ち | 🔴 赤警告 | 🚨 `High Risk` / `高危待批` | 処理するまで最優先で常駐 |

- **戻ると自動消去・承認は見逃さない**：ウィンドウに戻ると青バッジは消え、赤の承認バッジは対応するまで残ります（`⚙️` → `🌐 Language & Appearance` でバッジのみ表示にも変更可能）。
- **独立署名ヘルパー（`macOS 13.0+`）**：専用署名アプリ **`AntigravityDockOverlay.app`** により、更新や再起動後もアクセシビリティ権限が失われにくくなりました。初回は設定の **Grant Access** からシステム設定「アクセシビリティ」で **`AntigravityDockOverlay`**（または `Antigravity`）を許可し、**Test Alert** でプレビューできます。

### 3. 📱 スマホ / PC 超高速リモート操作（公式より圧倒的に高速）

> **パソコンから離れていても進捗確認・メッセージ送信・選択カードのタップが可能。同一 Wi-Fi ならミリ秒接続、外出時は暗号化トンネルに自動切替。**

<p align="center">
  <img src="../assets/mobile-preview.jpg" alt="スマホ PWA リモート画面プレビュー" width="88%">
</p>

- **QR スキャンでアプリ感覚に利用**：右上の **`📱 Remote`** から QR コードを読み取りホーム画面に追加すると全画面表示になり、スワイプでの会話切替、画像・ファイル送信、Web Push ロック画面通知と未読バッジ（本文非表示設定可）が使えます。
- **複数会話を待機なしで瞬時に切替**：LAN 直結と最適化済みキャッシュにより、何百ターンもある長い履歴もスムーズに切替・閲覧でき、デスクトップ側の裏実行を止めません。
- **スマホから質問・権限カードへ直接応答**：単一／複数選択、自由記述の質問カードや権限確認カードをそのままタップで回答可能。**デスクトップ側が別の会話を開いている状態でも、バックグラウンド待機中の会話カードを取得して安全に送信できます。**
- **フルワークスペース＆会話管理**：プロジェクト順の固定・並び替え、複数フォルダ構成プロジェクトの作成・編集に加え、各会話行末尾の `⋯` メニュー（スマホ長押し対応）からタイトル変更、ピン留め、未読／既読の切替、確認付きアーカイブ／アーカイブ一覧からの復元、高リスク確認後の完全削除に対応。さらに会話横の **BTW（副質問）** パネルや `/btw` で本筋を中断せずに質問でき、ファイル・差分・Web プレビュー、モデル・推論強度切替、送信待ちキューの即時送信／編集／取消も利用できます（別 PC 接続時はワイド2ペイン表示、`Enter` で改行、`Cmd/Ctrl + Enter` で送信）。

### 4. ⚡ クイックプロンプト＆ワンクリック文章最適化

<p align="center">
  <img src="../assets/composer-preview.png" alt="クイックプロンプトとワンクリック最適化プレビュー" width="96%">
</p>

- **14 種の標準コマンド + 10 種の定番テンプレート**を収録し、**`⚙️` → `⚡ Chat & Efficiency`** で自由に追加・編集できます。
- **「挿入」と「⚡即時送信」を使い分け**：下書きがある場合は自動で挿入のみに切り替わり誤送信を防ぎます（`⌘/Ctrl + クリック` で反転可能）。
- **ワンクリック最適化＆次の一言候補**：軽量モデルで口語を自然な指示文に整え（`↩` 元に戻す対応）、返信完了後は状況に合う次の候補を **`Tab` / `→`** で入力できます。

### 5. 📊 フリーズ防止圧縮、クォータ表示＆高リスク遮断

<p align="center">
  <img src="../assets/quota-preview.png" alt="上部コンテキストリング、クォータカプセルと下部バー" width="84%">
</p>

- **重くなる前に先回りして圧縮**：コンテキストが上限近くまで膨らんで数分間フリーズする前に警告し、ワンクリックの **`⚡ /compact`** やアイドル時の自動圧縮で軽快さを保ちます（**`⚙️` → `⚡ Chat & Efficiency`** で切替可）。
- **残量と統計を一望**：上部リング、**Gemini 4 / Claude** の 5 時間・週間クォータとリセット時刻、リアルタイム速度・参考コストを標準表示（ミニマル表示への変更は **`⚙️` → `🌐 Language & Appearance`**、プラン設定は **`⚙️` → `📊 Plan & Subscription`**）。
- **高リスクコマンドの赤枠保護**：破壊的操作は赤枠で停止します。**安全操作の自動承認がオンでも、高リスクコマンド・質問選択カード・権限確認カードは絶対に自動クリックしません。**

### 6. 🧰 便利なデスクトップ小機能＆ワンクリック更新

<p align="center">
  <img src="../assets/shortcuts-preview.png" alt="Cmd+1〜9 クイック切替とフローティングナビゲーション" width="58%">
</p>

| 機能 | 操作 / 場所 | メリット |
| :--- | :--- | :--- |
| **会話の瞬時切替** | `⌘1`〜`⌘9` / `⌘⇧[` / `⌘⇧]` / `⌃Tab` | `⌘` 長押しで番号表示、上位9件へ一瞬で移動 |
| **長文＆コードブロック折りたたみ** | **`⚙️` → `⚡ Chat & Efficiency`** | 長いコードや過去返信を自動折りたたみ（最新返信は展開維持）、スマホ同期 |
| **フローティング移動バー** | 会話欄右端 | 先頭・末尾・前後のターンへワンクリック移動 |
| **プレビュー内インライン編集** | プレビュー欄 `Edit` + `⌘S` | Markdown 仕様書やコードをその場で編集・保存 |
| **統合設定＆5種テーマ** | 右上 **`⚙️`** | 各種設定を一元管理、ダーク／ライトと配色をスマホ側にも同期 |

- **再起動不要のライブ更新**：新版が見つかると **`⚙️`** に赤点が点き、クリックひとつ（または `ag-context-meter update`）で即座に反映されます（`git clone` 導入時のみ）。

---

## 1分インストール（macOS）

**macOS** + **Google Antigravity（`2.32.x–2.36+` 対応）** + **Node.js `22.4.0+`** で動作します。

```bash
git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
cd ~/.local/share/antigravity-suite
./scripts/setup-macos-cdp.sh
```

必要に応じて `~/.local/bin` を `PATH` に追加し、状態を確認します：

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
ag-context-meter status
```

> 初回導入後に **`📱 Remote`** と **`⚙️`** が出ない場合は、**`⌘Q` で Antigravity を完全終了してから再起動**（または `ag-context-meter restart`）してください。

---

## 日常コマンド・アンインストール

> **補足**：`stop` は**今回のセッションのみ一時解除**、`auto-off` は**次回以降の自動読み込みをオフ**にします。

| コマンド | 用途 |
| :--- | :--- |
| `ag-context-meter status` | 有効機能と公式アプリの無改変チェック結果を表示 |
| `ag-context-meter remote` | 接続用 QR コード・URL・トンネル状態を表示 |
| `ag-context-meter update` | 最新版を取得して再起動なしで即時反映 |
| `ag-context-meter stop` | 今回のセッションのみ一時解除して公式表示に戻す |
| `ag-context-meter auto-off` / `auto-on` | 起動時自動読み込みのオフ／オンを切替 |
| `ag-context-meter restart` | 拡張機能付きで Antigravity を再起動 |

**完全アンインストール（2ステップ・公式アプリは無傷）**：

```bash
# ステップ1：自動起動を止め、スイート本体を削除
ag-context-meter auto-off
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```
*(独立ランチャーを作成した場合、実際のファイル名 `Antigravity 增强启动器.app` をそのまま削除するため中国語表記のパスを残しています。)*

```bash
# ステップ2（任意）：ローカル設定・キャッシュおよび AntigravityDockOverlay.app を削除
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

---

## セキュリティ原則

- **公式アプリの無改変**：旧来のパッケージ改変・バイナリパッチコードは完全に削除されており、アプリ本体や Apple 署名を変更せずメモリ上のみで動作し、自動コンプライアンスゲートで保護されています。
- **48文字ランダムパスコードと通信制御**：無効化したチャネルへの接続は拒否され、すべての要求で再発行可能な48文字ランダムパスコードを検証します（**`⚙️` → `📱 Remote`** で即時更新可能）。独自トンネルトークンもローカルのみに保存されます。
- **ローカル完結と `$HOME` 境界**：ファイル閲覧と編集は `$HOME` および登録済みワークスペース内に厳格制限され、システム領域や認証ディレクトリ（`.ssh`、`.gnupg`、`1Password`、`Antigravity.app`）へのアクセスを遮断します。

---

## 詳細・開発者向け情報

<details>
<summary>⚙️ インストール引数、全 CLI コマンド＆開発者ツール</summary>

- **導入オプション**：`--no-auto`（LaunchAgent 登録をスキップ、`ag-context-meter install-launcher` で `~/Applications` にランチャー作成可）、`--no-remote`（リモート機能を無効化）。
- **追加コマンド**：`live [--no-remote]`、`open` / `launch [--force]`、`check`、`status --json`、`remote --tunnel on|off --reset-token --json`、`install-launcher`、`upstreams`。
- **開発者ツール**：会話内のファイル／フォルダリンクから**右クリックメニュー**（デコード済みパス・フォルダ・`path:line` のコピーや Finder 表示）、**`>_ CLI`** 起動（`agy`）および **`⚙️` → `🧰 Terminal & Network`** での CLI・更新用プロキシ設定。
- **Windows / Linux**：`--remote-debugging-port=9222` 付きで起動後、`node cli.js live` で読み込み（`node cli.js dispose` で解除）。

</details>

<details>
<summary>🔧 技術仕様、高リスク遮断対象＆独自 Cloudflare トンネル設定</summary>

- **圧縮しきい値**：`512K` 枠を基準に計測し、`240K / 328K` 到達やキャッシュ低下時に警告および `/compact` を行います。
- **リモート詳細**：安全な GFM Markdown プレビュー（`#L109` 行移動）、`<agent-embed>` のクリック可能な成果物リンク（テーマ同期とホスト側 Tailwind インライン化対応の隔離 HTML/SVG サンドボックスドロワーで開く）、3段階 `Orchestrator` モデル選択、右端メッセージレール、アーカイブ除外で空のプロジェクトを下部へ自動折りたたみ収納する機能、複数フォルダのプロジェクト管理に対応。独自 Cloudflare トンネル使用時は **Public Hostname** を `http://127.0.0.1:18765` に向けてください（`*.cloudflareaccess.com` や `/#/NoAuth` で止まる場合はログイン不要のクイックトンネルへ戻してください）。
- **高リスク遮断例**：`rm -rf`、`git reset --hard`、`git clean -f`、`git push`、`sudo`、`kill -9`、`DROP/DELETE`、`op item` など。
- **テスト実行**：`npm run test:suite` で全単体テスト・プライバシー・コンプライアンス検査を実行できます。

</details>

### クレジットとライセンス

QR ペアリング、リモート操作、パフォーマンス改善に貢献いただいた [@hubo1989](https://github.com/hubo1989) 氏・[@Shens](https://github.com/Shens) 氏に深く感謝します。詳しい案内と上流プロジェクト一覧は **[簡体字中国語 README](../README.md)** および **[English README](README.en.md)** をご覧ください。[MIT License](../LICENSE) 下で公開されています。
