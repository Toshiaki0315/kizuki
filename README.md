# Kizuki (気づき)

工場の各種機械ログを読み込み、**教師なし機械学習**で正常状態を学習して**予兆検知・異常検知**を行う PoC・初心者教育用デスクトップアプリケーション（macOS / Tauri v2 + TypeScript + Rust + Python）。

Kizuki is a local-first desktop tool for factory predictive maintenance PoCs and beginner education. It trains unsupervised anomaly detection models on machine sensor logs, compares ~20 algorithms side-by-side, auto-computes warning/anomaly thresholds, and lets users interactively tune parameters.

## 主な特徴 / Key Features
- **20種類の教師なし検知手法** (`methods/`): 手法ごとに1ファイルで分離し、追加・差し替えが容易
- **初心者向け解説表示**: 各手法の概要、アルゴリズム説明、メリット・デメリットを日英 (`ja` / `en`) で保持
- **閾値・学習範囲の自動設定＋手動調整**:
  - 正常データ学習範囲（例: 先頭30%）をスライダー/数値で変更可能
  - 予兆閾値 (Warning) / 異常閾値 (Anomaly) を学習スコア分布から自動算出後に手動変更して影響を即時確認
- **30種類のサンプルデータ** (`samples/`): `機器名-取得データ種別.csv` 形式、各10,000点（先頭30%=正常、後半=劣化・異常パターン）
- **段階的データ接続ロードマップ**: CSV一括読み込み → DB接続 (PostgreSQL / TimescaleDB / SQLite / MySQL) → リアルタイム取得
- **TDD & 高カバレッジ**: pytest / Vitest / cargo test

## フォルダ構成 / Directory Structure
```text
kizuki/
├── CLAUDE.md                 # Claude Code 向け開発ルール
├── AGENTS.md                 # AIエージェント共通指針
├── SPECIFICATIONS.md         # 仕様書
├── TASKS.md                  # 実装タスクチェックリスト
├── SECURITY_AND_LICENSES.md  # セキュリティ・ライセンス確認指針
├── Makefile                  # make dev / app / dmg / test
├── methods/                  # 教師なし異常検知アルゴリズム (20手法)
│   ├── base.py               # 共通インターフェース & 自動閾値算出
│   ├── registry.py           # 手法の動的読み込み
│   ├── run_method.py         # Tauri/Rust 連携用 CLI (JSON出力)
│   ├── requirements.txt      # 実行に必要なパッケージ (配布先でも使用)
│   └── <手法名>.py            # 各手法スクリプト (例: Zスコア法.py)
├── scripts/setup_python.sh   # 利用者向け Python 環境セットアップ
├── requirements-dev.txt      # 開発用 (実行用 + pytest)
├── samples/                  # 30種類の工場機器ログCSV (各10,000点)
├── tests/                    # Python TDD テストスイート
├── src/                      # TypeScript フロントエンド & i18n (ja/en)
└── src-tauri/                # Rust バックエンド (Tauri v2)
```

## クイックスタート (macOS)
```bash
# 1. Python 仮想環境と依存パッケージ導入
make setup-py

# 2. Python テスト実行
make test-py

# 3. 開発起動 (初回は npm install と Rust ビルドを自動実行)
make dev
```

前提: Node.js / npm、Rust (cargo)、Xcode Command Line Tools。

| コマンド | 内容 | 出力先 |
| --- | --- | --- |
| `make dev` | Vite のホットリロード付きで Tauri アプリを起動 | — |
| `make app` | リリースビルドの `.app` を作成し、ad-hoc 署名を検証 | `src-tauri/target/release/bundle/macos/Kizuki.app` |
| `make dmg` | `.app` を作成後、配布用ディスクイメージを APFS 形式で作成し、DMG からコピーした `.app` の署名まで検証 (`scripts/make_dmg.sh`) | `src-tauri/target/release/bundle/dmg/Kizuki_<version>_aarch64.dmg` |
| `make setup` | Python と Node の依存をまとめて導入 | — |
| `make clean-bundle` | ビルド済みバンドルを削除 | — |

GUI は Python エンジンを `python -m methods.<module>` で呼び出します。開発中 (`make dev`) はリポジトリ直下の `.venv/bin/python` を使うため、先に `make setup-py` を実行してください。場所を変える場合は環境変数 `KIZUKI_ROOT`（`methods/` と `samples/` がある場所）と `KIZUKI_PYTHON`（Python 実行ファイル）で指定できます。

### 配布版の Python 環境 / Python for the distributed app
配布用の `Kizuki.app` には Python 本体を同梱せず、スクリプト (`methods/*.py`)、`methods/requirements.txt`、`scripts/setup_python.sh`、サンプルCSVだけを `Contents/Resources` に入れています。Python 環境は利用者の Mac に用意します。

- Python 環境が見つからないと、アプリにセットアップ手順とコピー用のコマンドが表示されます。
- コマンドは `bash "/Applications/Kizuki.app/Contents/Resources/scripts/setup_python.sh"` です。`~/Library/Application Support/io.github.toshiaki0315.kizuki/python-env` に仮想環境を作り、依存パッケージ (numpy / pandas / scipy / scikit-learn、いずれも BSD-3-Clause) をインストールします。
- `uv` があれば使い、なければ Python 3.10 以上の `venv` + `pip` を使います。インターネット接続が必要で、作成後の環境は約 180MB です。
- オプション: `--python PATH`（使う Python を指定）、`--recreate`（作り直し）、`--dry-run`（内容の表示のみ）、引数で作成先を変更。
- Python は「`KIZUKI_PYTHON` → 開発用 `.venv`（開発ビルドのみ）→ 上記の環境」の順に探します。

手法スクリプトのファイル名は、画面に表示される手法名（`METADATA.name_ja`）に `.py` を付けた名前です（例: `Zスコア法.py`、`局所外れ値因子 (LOF).py`）。スクリプトだけを他で流用するときも、どの手法か分かります。

ad-hoc 署名のため Apple の公証は行っていません。他の Mac で初回起動するときは、Finder で右クリック →「開く」を選んでください。アプリアイコンの元画像は `src-tauri/icons/app-icon.svg` で、`npx tauri icon src-tauri/icons/app-icon.svg -o src-tauri/icons` を実行すると各サイズのアイコンを再生成できます。

## ライセンス / License
MIT License（想定）。各依存ライブラリのライセンス確認手順は `SECURITY_AND_LICENSES.md` を参照してください。
