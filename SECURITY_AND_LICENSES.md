# セキュリティ & ライセンス確認チェックリスト

GitHub (`git@github.com:Toshiaki0315/kizuki.git`) へアップロードする前に必ず以下を確認してください。

## 1. セキュリティチェック
- [ ] `.env`、APIキー、DBパスワード、SSH秘密鍵がコミット対象に含まれていないこと
- [ ] 実工場の機密データ・顧客固有のCSVが `samples/` に混入していないこと（本リポジトリの `samples/` はすべて合成データ）
- [ ] GitHub リポジトリ設定で **Secret scanning** と **Push protection** を有効化すること

- 画面で動くのは、アプリに入っているスクリプトとスタイルだけです (`src-tauri/tauri.conf.json` の `csp`)。外部の読み込みや、画面に書き込まれたスクリプトの実行は止めます。`e2e/csp.e2e.ts` が、この設定のまま画面が動くことを確かめます

## 2. 主要ライブラリ ライセンス一覧（想定）
| 区分 | パッケージ | ライセンス | 商用利用 | 備考 |
|------|-----------|-----------|---------|------|
| Python | numpy | BSD-3-Clause | 可 | |
| Python | pandas | BSD-3-Clause | 可 | |
| Python | scipy | BSD-3-Clause | 可 | |
| Python | scikit-learn | BSD-3-Clause | 可 | |
| Python | pyod (任意) | BSD-2-Clause | 可 | 追加手法拡張用 |
| Python | pytest | MIT | 可 | 開発・テスト用 |
| Rust | tauri / serde | MIT / Apache-2.0 | 可 | |
| Frontend | typescript / vite / vitest | Apache-2.0 / MIT | 可 | |

`make check-licenses` (`scripts/check_licenses.py`) が、Python・Node・Rust のすべての依存パッケージを調べます。次のどれでもないライセンスがあると、名前を示して失敗します。

- 許可: MIT / BSD-3-Clause / Apache-2.0 / ISC と、同等以上に条件の緩い BSD-2-Clause / 0BSD / MIT-0 / Zlib / Unlicense / CC0-1.0 / Unicode-3.0 / PSF-2.0
- 例外: Tauri が使う Rust の5つ (`cssparser` / `cssparser-macros` / `dtoa-short` / `option-ext` / `selectors`) は MPL-2.0。これらのファイル自体を変更して配布するときに、その変更の公開を求めるライセンスで、Kizuki は変更せずに使っています

> **注意**: GPL / AGPL ライセンスのライブラリを導入する場合は、配布形態やライセンス義務を必ず確認してください。
