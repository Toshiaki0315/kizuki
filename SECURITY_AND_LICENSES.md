# セキュリティ & ライセンス確認チェックリスト

GitHub (`git@github.com:Toshiaki0315/kizuki.git`) へアップロードする前に必ず以下を確認してください。

## 1. セキュリティチェック
- [ ] `.env`、APIキー、DBパスワード、SSH秘密鍵がコミット対象に含まれていないこと
- [ ] 実工場の機密データ・顧客固有のCSVが `samples/` に混入していないこと（本リポジトリの `samples/` はすべて合成データ）
- [ ] GitHub リポジトリ設定で **Secret scanning** と **Push protection** を有効化すること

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

> **注意**: GPL / AGPL ライセンスのライブラリを導入する場合は、配布形態やライセンス義務を必ず確認してください。
