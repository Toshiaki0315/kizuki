# TASKS.md - Kizuki Development Roadmap

## Phase 0: 初期環境セットアップ (Done in starter zip)
- [x] フォルダ構成作成 (`methods/`, `samples/`, `tests/`, `src/`, `src-tauri/`)
- [x] `CLAUDE.md` / `AGENTS.md` / `SPECIFICATIONS.md` / `SECURITY_AND_LICENSES.md`
- [x] 20種類の教師なし異常検知スクリプト (`methods/*.py`)
- [x] 30種類のサンプルCSV (`samples/機器名-取得データ種別.csv`, 各10,000点, 先頭30%正常)
- [x] Python テスト基盤 (`tests/test_methods.py`)

## Phase 1: Python エンジン検証 & CLI 統合
- [x] `make setup-py && make test-py` を通して20手法すべてを検証 (2026-12-19: pytest 全件パス、サンプルCSVで20手法の CLI 実行も確認)
- [x] `methods/run_method.py` の多変量CSV対応・エラーハンドリング強化 (TDD, `tests/test_run_method.py`)
  - [x] CSV読み込みを `methods/data_loader.py` に共通化 (時刻列除外・数値列のみ抽出・欠損値/空CSVを拒否)
  - [x] 入力検証とすべてのエラーを `{"error": ...}` JSON + 終了コード1で出力 (`methods/cli_utils.py` を compare.py と共有)
  - [x] `sgd_ocsvm` が片方向のずれしか検出できない問題を修正 (Nystroem RBF カーネル近似を追加)
- [x] 複数手法を一括比較実行する `methods/compare.py` の実装 (TDD, `tests/test_compare.py`)

## Phase 2: Tauri v2 GUI (CSV PoC 版)
デザイン: `docs/design/gui-mockup.jpg`
- [x] CSV読み込み UI + データプレビュー + 時系列グラフ描画 (サンプル選択 / CSVを開く, uPlot)
- [x] 正常学習範囲スライダー (デフォルト 0%〜30%, 変更時は「要再学習」を表示)
- [x] 正常学習範囲の自動推定 (`methods/train_range.py`: 区間ごとの中央値/MAD + CUSUM で変化点を検出し、立ち上がりも除外。開始・終了を手動変更可、「自動推定に戻す」ボタン、推定根拠の表示。全手法が `--train-start` で開始位置に対応)
- [x] センサーデータと異常値スコアのグラフの表示範囲を同期 (拡大・縮小・全体表示はボタンのみ、移動はボタンとマウスのドラッグ)
- [x] データ取得方法をドロップダウンで選択し、CSV一括読み込みのときだけ「CSVを開く」を有効化 (上部バーは1行。DB接続・リアルタイムは今後対応)
- [x] 設定ダイアログ (歯車ボタン / ⌘,) で表示言語を切り替え (選択は次回起動時も保持)。レポート出力は左側のデータ設定の下に配置
- [x] 閾値・ハイパーパラメータの調整を左側に配置 (異常スコア表示中のみ有効)。スクロールはタブの中身だけ
- [x] メニューバーの「ファイル」から CSV を開く (⌘O)・レポート出力 (結果がないときは出力項目を無効化)
- [x] 手法選択・解説パネル (概要 / アルゴリズム / メリット / デメリット、日英切替)
- [x] タブごとの実行: 波形・スコア分析はドロップダウンで選んだ1手法を「実行」、手法比較マトリクスは「すべての手法を実行」して比較・HTMLレポート出力、手法解説は常に全手法を表示
- [x] 予兆/異常閾値の自動算出表示 + 手動スライダー変更による即時再評価 (再学習なし)
- [x] 複数手法の比較ビュー (比較サマリー + 手法比較マトリクス)
- [x] ハイパーパラメータ編集と単一手法の再計算
- [x] 実機確認の自動化 (TDD): 最小ウインドウ (1100×700)・日英・全タブでのレイアウト検査、Retina での描画、WebKit での E2E 実行 (CI も)、保存確認ダイアログとファイル選択の呼び出し内容、メニューのショートカット重複、横断評価の中止で Python が止まること、Python 環境がないときの案内、配布物の中身とバージョンの一致 (`scripts/check_bundle.sh`、`tests/test_release.py`)
- [x] 最小ウインドウでの崩れを修正: 上部バーのはみ出し (設定ボタンが画面外)、タブ名の折り返し (1400px 未満では英語の副題を隠す)、ボタン文字の折り返し、学習範囲ラベルのグラフ外へのはみ出し
- [ ] 実機での画面確認 (自動化できない部分): ダイアログの Esc / Return、メニューバー、ファイル選択画面、ライトモード、DMG からの初回起動、Dock とアイコン、大きなデータでの操作感とメモリ
- [x] 確認なしの終了への対策: Dock の「終了」・ログアウト・システム終了では保存確認が出ない (tao 0.38 が `applicationShouldTerminate` を実装していないため止められない)。保存していない作業を `recovery.kizuki` に書いておき、次の起動時に復元を提案 (強制終了・異常終了にも有効)
- [ ] 実機で確認: 作業を残したまま Dock から終了し、再起動で復元の確認が出ること
- [x] 比較結果のレポート出力 (HTMLレポート / サマリーCSV / 時系列CSV。画面で適用中の閾値を反映)
- [x] 配布用 `.app` の Python 対応 (スクリプトのみ同梱し、Python 環境は `scripts/setup_python.sh` で利用者が作成。未設定時は画面で手順を案内)
- [x] 手法スクリプトのファイル名を画面表示名 (`<手法名>.py`) に変更
- [x] 配布用 DMG を APFS で作成 (HFS+ だと日本語ファイル名が分解され、コピー後の署名が無効になるため)
- [x] ライセンスファイル (MIT) を追加し、`package.json` / `Cargo.toml` に記載
- [x] 正解と比べた手法の評価 (TDD): 異常の開始位置を画面で指定、または CSV の正解ラベル列 (`label` など、0/1) を使用。検知遅れ・誤検知・検知した異常区間・F1 を比較表 (最良値を太字)・閾値パネル・レポートに表示 (`src/lib/evaluation.ts`)
- [x] 全手法実行の進捗表示と中止 (TDD): `compare.py --stream` が手法ごとに JSON 行を出力し、Rust (`src-tauri/src/stream.rs`) がイベントで画面へ送る。中止はプロセスグループごと停止
- [x] プロジェクトの保存と読み込み (`.kizuki`、⌘S / ⇧⌘O): 学習範囲・閾値・パラメータ・正解・実行結果を保存。CSV の形が変わっていれば結果は読み込まない (`src/lib/project.ts`)
- [x] 画面操作の自動テスト (Playwright, `e2e/`, `make test-e2e`, CI): 本物の Python エンジンで主な操作の流れを確認
- [x] `make dmg` を `diskutil image` に移行 (`hdiutil` の非推奨警告への対応。`diskutil image` がない macOS では `hdiutil` を使う)
- [x] TypeScript のカバレッジ測定 (`@vitest/coverage-v8`、`make test-ts` / CI で90%未満なら失敗)。グラフ部品 (`src/ui/charts.ts`) のテストを追加
- [x] 正解ラベル付きサンプル3種 (`(正解付き)`) と生成スクリプト `scripts/make_labeled_samples.py` (乱数の種を固定)
- [x] 正解に合わせた参考閾値 (F1 最大) を閾値パネルに表示し、ワンクリックで適用。過学習の注意を併記
- [x] 保存していない変更の確認: 別のCSV・サンプル・プロジェクトを開く前、ウインドウを閉じる前、終了 (⌘Q) の前に「保存…/保存しない/キャンセル」を確認 (`src/lib/unsaved.ts`, `src-tauri/src/leave.rs`)
- [x] 大きなデータでの動作確認: 1特徴量の MLP オートエンコーダのスコアが n×n に広がる不具合を修正。KDE と One-Class SVM は学習点を5,000点まで間引き (`max_train_points`)、KDE は同じ値をまとめて計算。プロジェクトはラベルを保存せず読み込み時に再計算 (形式バージョン2)
- [x] Python エンジンから画面へ点ごとの判定を送らない (`compare --no-labels`、1手法あたりのデータ量が約半分)。画面はスコアと閾値から判定を求める
- [x] グラフの間引き描画: 5万点を超えると表示範囲を画面幅に合わせ、区間ごとの最小・最大と予兆・異常の点を残して描く (`drawIndices`)
- [x] Python パッケージのバージョン固定 (`methods/requirements.lock`、`make lock-py`)。`setup_python.sh`・`make setup-py`・CI で使用し、CI は Python 3.10 と 3.13 でテスト
- [x] データセット横断評価タブ: 正解ラベル付きの複数データで全手法を実行し、安定・データ依存・どれも低いを判定。自データで調整した閾値と別データの調整を流用した閾値の F1 を比べて過学習を示す (`src/lib/crossEval.ts`)

## Phase 3: DB 接続対応
- [ ] DB接続設定 UI (macOS Keychain 連携)
- [ ] PostgreSQL / TimescaleDB / SQLite アダプタ実装 (TDD)
- [ ] クエリ範囲指定での学習・検証

## Phase 4: リアルタイム予兆検知
- [ ] 定期ポーリング / ストリーミング取得ループ (Rust async)
- [ ] アラート通知（予兆 / 異常）
- [ ] ドリフト監視とモデル再学習ワークフロー
