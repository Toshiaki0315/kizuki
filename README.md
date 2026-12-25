# Kizuki (気づき)

工場の各種機械ログを読み込み、**教師なし機械学習**で正常状態を学習して**予兆検知・異常検知**を行う PoC・初心者教育用デスクトップアプリケーション（macOS / Tauri v2 + TypeScript + Rust + Python）。

Kizuki is a local-first desktop tool for factory predictive maintenance PoCs and beginner education. It trains unsupervised anomaly detection models on machine sensor logs, compares ~20 algorithms side-by-side, auto-computes warning/anomaly thresholds, and lets users interactively tune parameters.

## 主な特徴 / Key Features
- **20種類の教師なし検知手法** (`methods/`): 手法ごとに1ファイルで分離し、追加・差し替えが容易 (一覧は「[解析手法](#解析手法--detection-methods)」)
- **初心者向け解説表示**: 各手法の概要、アルゴリズム説明、メリット・デメリットを日英 (`ja` / `en`) で保持
- **閾値・学習範囲の自動設定＋手動調整**:
  - 正常データ学習範囲（開始〜終了）を CSV 読み込み時に自動推定 (`methods/train_range.py`)
    - 1%ごとの区間の中央値とばらつき (MAD) を比べ、持続的な変化の手前までを学習範囲にする。単発のスパイクでは止めない
    - 先頭の立ち上がり（ウォームアップ）は開始位置をずらして除外する（最大20%）
    - 範囲の長さは10〜50%。変化が見つからなければ既定の30%。推定の根拠を画面に表示
  - スライダー/数値で開始・終了を手動変更でき、「自動推定に戻す」でいつでも推定値に戻せる
  - 予兆閾値 (Warning) / 異常閾値 (Anomaly) を学習スコア分布から自動算出後に手動変更して影響を即時確認
- **正解と比べた評価 (任意)**: 異常の開始位置を指定するか、CSV に正解ラベル列 (`label` など) を入れると、各手法の検知遅れ・誤検知 (点数と誤報の回数)・見逃し・F1・区間 F1 を比較表に表示。正解に最もよく合う閾値も、点ごとの F1 と区間 F1 のそれぞれで参考値として示す
- **全手法の一括実行**: 進み具合を表示し、途中で中止できる。結果は終わった手法から順に表に出る
- **データセット横断評価**: 正解ラベル付きの複数のデータで全手法を実行し、どの手法がどのデータでも安定し、どれがデータに依存するかを比べる。あるデータに合わせて調整した閾値を別のデータに使うと成績が下がる「過学習」も数字で体験でき、正解を使わずに閾値を決める正しい手順 (一つ抜き交差検証) での成績も示し、そうして決めた閾値を開いているデータにそのまま適用できる。正解ラベル付きの自分の CSV も追加できる
- **プロジェクトの保存 (`.kizuki`)**: 学習範囲・閾値・パラメータ・正解・実行結果を保存し、あとで開いて続きから作業できる。保存していない変更があるときは、別のデータを開く前や終了する前に確認する。確認できずに終了したとき (Dock からの終了、ログアウト、強制終了など) は、次の起動時に復元できる
- **33種類のサンプルデータ** (`samples/`): `機器名-取得データ種別.csv` 形式、各10,000点（前半=正常、後半=劣化・異常パターン）。うち3種類は異常の位置が分かっている正解ラベル付き (`(正解付き)`)
- **段階的データ接続ロードマップ**: CSV一括読み込み → DB接続 (PostgreSQL / TimescaleDB / SQLite / MySQL) → リアルタイム取得
- **TDD & 高カバレッジ**: pytest / Vitest / cargo test (Python・TypeScript とも90%以上)、画面操作は Playwright で自動テスト

## ダウンロードとインストール / Download & Install
ビルド済みのアプリは [GitHub Releases](https://github.com/Toshiaki0315/kizuki/releases/latest) からダウンロードできます。開発環境は不要です。

動作環境: Apple Silicon の Mac (macOS 11 以降)、Python 3.10 以上または [uv](https://docs.astral.sh/uv/)、初回セットアップ時のインターネット接続。

1. [最新のリリース](https://github.com/Toshiaki0315/kizuki/releases/latest) の「Assets」から `Kizuki_<version>_aarch64.dmg` をダウンロードします。
2. (任意) ダウンロードしたファイルが壊れていないか、リリースノートに書かれた SHA-256 と照合します。
   ```bash
   shasum -a 256 ~/Downloads/Kizuki_0.3.6_aarch64.dmg
   ```
3. DMG を開き、`Kizuki` を `Applications` (アプリケーション) フォルダへドラッグします。
4. 初回起動: Apple の公証を受けていない (ad-hoc 署名) ため、そのままでは開けないと表示されます。
   - Finder で Kizuki を右クリックして「開く」を選びます。
   - それでも開けない場合 (macOS 15 以降など) は、一度起動を試したあと、「システム設定」→「プライバシーとセキュリティ」の下部にある「このまま開く」を押します。
5. 初回起動時に「Python 環境のセットアップが必要です」と表示されます。表示されたコマンドを「コピー」し、「ターミナル」で実行します。「完了しました」と出たら、アプリの「再確認」を押します (詳しくは「[配布版の Python 環境](#配布版の-python-環境--python-for-the-distributed-app)」)。

アンインストールするときは、`/Applications/Kizuki.app` と Python 環境のフォルダ `~/Library/Application Support/io.github.toshiaki0315.kizuki` を削除します。

**English:** Download `Kizuki_<version>_aarch64.dmg` from the [latest release](https://github.com/Toshiaki0315/kizuki/releases/latest), open it and drag Kizuki to Applications. The app is ad-hoc signed and not notarized: right-click it and choose **Open**, or on newer macOS use **System Settings → Privacy & Security → Open Anyway** after the first attempt. On first launch, copy the setup command shown in the app, run it in Terminal, then press **Check again**.

## 使い方 / Usage
### 画面の構成
| 場所 | 内容 |
| --- | --- |
| 上部バー | データ取得方法、「CSVを開く…」、サンプルCSVの選択、設定 (歯車ボタン) |
| 左側 | 正常学習範囲の設定、評価用の正解 (任意)、閾値とハイパーパラメータの調整、レポート出力、プロジェクトの保存と読み込み |
| 波形・スコア分析タブ | センサーデータのグラフと、選んだ1手法の異常スコアのグラフ |
| 手法比較マトリクスタブ | 全手法を同じデータ・同じ学習範囲で実行した比較表 |
| データセット横断評価タブ | 正解ラベル付きの複数のデータで全手法を実行した F1 の比較表 |
| 教育・手法解説タブ | 全20手法の概要・アルゴリズム・メリット・デメリット |

### 基本の流れ
1. **データを読み込む**
   - 起動するとサンプル `CNCフライス盤-振動.csv` が読み込まれます。上部のプルダウンで他のサンプル (33種類) に切り替えられます。名前に「(正解付き)」が付いた3つは正解ラベル列を持つので、すぐに評価を試せます (急な変化・断続的な異常・ゆっくりした劣化)。
   - 自分のデータは、データ取得方法を「CSV一括読み込み」にして「CSVを開く…」(またはメニューの「ファイル」→「CSVを開く…」、⌘O) で読み込みます。
   - CSV の形式: 1行目は列名です。文字コードは UTF-8 と Shift_JIS (CP932) を読めます。`timestamp` / `time` / `date` / `datetime` / `index` と、`時刻` / `日時` / `日付` / `時間` / `タイムスタンプ` / `測定日時` / `計測日時` / `測定時刻` / `計測時刻` という名前の列は時刻として扱い (日付と時刻の2列に分かれているときは、つなげて1つにします)、それ以外の数値列をすべて特徴量 (センサー値) として使います。
   - 名前のない行番号の列 (pandas が書き出すもの) と、文字の列 (機械名や備考など) は使いません。欠損値 (空欄) があると読み込めません。センサー値の列に `ERR` などの文字が混ざっているときも、列名と行を示すエラーになります。
     ```csv
     timestamp,value
     2026-12-01 00:00:00,1.1366
     2026-12-01 00:00:10,1.2197
     ```
   - 正解が分かっているデータでは、`label` / `is_anomaly` / `anomaly` / `ground_truth` という名前の列に 0 (正常) か 1 (異常) を入れておくと、評価の正解として使います (特徴量には使いません)。`true` / `false` も使えます。それ以外の値や空欄があると読み込めません。
2. **正常学習範囲を確認する** (左側の「正常データ学習範囲の設定」)
   - 教師なし学習なので、「この区間は正常」とみなす範囲だけでモデルを学習します。グラフの緑の帯がその範囲です。
   - CSV を読み込むと自動で推定され、「自動推定」の印と推定の根拠が表示されます。変化が見つからないときは「既定値」(先頭30%) になります。
   - 開始・終了はスライダーか数値で変更できます (「手動」になります)。「自動推定に戻す」で推定値に戻ります。
   - 範囲を変えたあとは、結果に「要再学習」と表示されます。もう一度「実行」してください。
3. **1つの手法を試す** (波形・スコア分析タブ)
   - 異常スコアの見出しの横で手法を選び、「▶ 実行」を押します。実行済みの手法には「✓」が付き、切り替えるとすぐ表示されます。
   - 異常スコアは「大きいほど異常」です。オレンジの破線が予兆閾値、赤の破線が異常閾値です。
   - センサーデータのグラフでは、予兆と判定された点と区間がオレンジ、異常が赤で色分けされます。
4. **閾値を調整する** (左側の「閾値の自動算出 & 手動調整」)
   - 閾値は学習範囲のスコア分布から自動で決まります (予兆: 平均+2σ と 95パーセンタイルの大きい方、異常: 平均+3.5σ と 99パーセンタイルの大きい方)。学習範囲の値がずっと同じとき (停止中の機械や設定値など) は、スコアも同じ値になるため、閾値をそのすぐ上に置きます。このとき「Isolation Forest」は一定値から離れた点を区別できず、「ロバスト共分散 (MCD)」はエラーになるので、ほかの手法を使ってください。
   - スライダーや数値で動かすと、再学習なしで判定と検知数がすぐに変わります。「自動値に戻す」で元に戻ります。
   - ハイパーパラメータを変えたときは「再計算 (Update)」で、その手法だけを再実行します。値の誤りで手法がエラーになったときも、その場で直して再計算できます。
   - 異常スコアが表示されていないときは、このパネルは操作できません。
5. **正解と比べて評価する** (左側の「評価用の正解 (任意)」)
   - 「異常の開始位置を指定する」にチェックを入れ、異常が始まる点を数値かスライダーで指定します。最初は読み込み時に見つかった変化の位置 (見つからなかったときはデータの中央) が入ります。グラフには、開始位置の紫の破線と、異常とみなす範囲を示す上端の紫の帯で表示されます。
   - 開始位置が正常学習範囲の中にあると、注意が表示されます。学習範囲より後ろに置いてください。
   - CSV に正解ラベル列があるときは、その列を自動で使います。
   - 開始位置より前 (正常学習範囲を除く) を正常、以降を異常として、次の値を計算します。正常学習範囲はモデルが学習に使ったので、評価には含めません。
     - **検知遅れ**: 異常が始まってから最初に検知するまでの点数 (時刻があれば時間も)。異常区間が複数あるときは、検知できた区間の平均。一度も検知しなければ「見逃し」
     - **誤検知**: 正常な点 (正常学習範囲を除く) を検知してしまった数
     - **誤報の回数**: 続けて出た誤検知を1回と数えた回数。現場で誤報が鳴る回数の目安です (誤検知の点数が多くても、ひと続きなら1回)
     - **検知した異常区間**: 異常区間のうち検知できた数 (CSV の正解ラベルでは区間が複数のこともあります)
     - **F1**: 点ごとの適合率と検知率 (再現率) の調和平均。1 に近いほど良い
     - **区間 F1**: 異常区間のどこかで検知できれば、その区間は見つけたとみなす F1 (点ごとの適合率と、区間単位の検知率の調和平均)。ゆっくり進む劣化を遅れて検知した手法は点ごとの F1 では低く出ますが、区間 F1 では正当に評価されます。誤検知は点ごとに数えるので、検知を乱発しても高くなりません
   - 「検知とみなす判定」で、予兆以上を検知とするか、異常だけを検知とするかを選べます。
   - 閾値を動かすと評価もすぐに変わります。表示中の手法の評価は閾値パネルにも出ます。
   - 閾値パネルには「正解に合わせた参考値」も出ます。F1 が最も高くなる閾値 (「検知とみなす判定」が予兆以上なら予兆閾値、異常だけなら異常閾値) で、「この値にする」で適用できます。ただし、この正解に合わせた値なので、別のデータでは外れることがあります (過学習)。自動閾値との違いを比べる教材として使ってください。
   - その下の「区間 F1 で選ぶと」は、区間 F1 が最も高くなる閾値です (こちらも「この値にする」で適用できます)。ゆっくりした劣化では、どちらの指標で選ぶかで閾値が大きく変わります (同梱の軸受の劣化サンプルの EWMA では、点ごとの F1 で 0.000、区間 F1 で 6.597)。
6. **全手法を比較する** (手法比較マトリクスタブ)
   - 「▶ すべての手法を実行」で20手法を順に実行し、予兆・異常の件数、学習・推論時間、自動閾値、スコア推移などを1つの表で比べられます。
   - 実行を始めると、それまでの各手法の結果 (波形・スコア分析で実行したものも含む) はいったん消え、実行中は進み具合 (何手法が終わったか、実行中の手法) が表示されて、終わった手法から表に出ます。「中止」で途中でやめられ、それまでに終わった手法の結果は残ります。
   - 正解を指定していると、検知遅れ・誤検知・誤報の回数・検知した異常区間・F1・区間 F1 の列が加わり、各列で最も良い値が太字になります (比べられる手法が2つ以上あるとき)。
   - 行をクリックすると、その手法を波形・スコア分析タブで表示します。
7. **データセットをまたいで比べる** (データセット横断評価タブ)
   - 評価に使うデータを2つ以上選び、「▶ 選んだデータで全手法を評価」を押します。最初は名前に「(正解付き)」が付いた3つのサンプルが選ばれています。
   - 「＋ 自分の CSV を追加…」で、正解ラベルの列 (`label`・`is_anomaly`・`anomaly`・`ground_truth` のいずれか) がある自分の CSV を一覧に加えられます。加えたデータは選ばれた状態で斜体で表示され、次に起動したときも残ります。「×」で一覧から外せます (ファイルは消えません)。読み込めないデータや正解ラベルがないデータは除外され、表の下に名前が出ます。
   - データごとに、読み込み時と同じ方法で正常学習範囲を自動で決め、全20手法を実行します。開いているCSVやその結果は変わりません。実行中は進み具合が表示され、「中止」でやめられます。
   - 表には、手法ごとに各データでの F1 (自動閾値のまま)、平均・最低・幅 (最高 − 最低) と判定が並び、平均の高い順に並びます。判定は「安定」(幅が0.2以下)、「データ依存」(幅が0.2より大きい)、「どれも低い」(どのデータでも0.5未満) です。
   - 「自データで調整」は、閾値をそのデータの正解に合わせたときの F1 の平均です。「別データの調整を流用」は、別のデータで合わせた閾値を、自動閾値の何倍の位置かを保ったまま持ってきたときの F1 の平均です。表の下に全手法の平均が出るので、調整に使ったデータでの成績がどれだけ楽観的かが分かります (過学習)。
   - 「他のデータで決めた値」は、ではどう決めればよいかの答えです。評価するデータの正解は使わず、残りのデータすべてで成績が最もよくなる閾値の位置 (自動閾値の何倍か) を1つ選び、除いたデータで試した F1 の平均です (一つ抜き交差検証)。新しいデータでの成績の正直な見込みとして、「自データで調整」との差を見てください。
   - 「決めた位置」は、選んだデータすべてで同じように選んだ位置です (×1.00 が自動閾値)。表の下の「開いているデータに適用」で、開いているデータで実行済みの各手法の閾値 (「検知とみなす判定」が予兆以上なら予兆閾値、異常だけなら異常閾値) をこの位置にします。開いているデータが評価に含まれているときは、その正解を使わないよう、そのデータを除いて選んだ位置を使います。
   - 「検知とみなす判定」(左側の「評価用の正解」) の設定が使われます。この結果はプロジェクトには保存されません。
8. **手法を学ぶ** (教育・手法解説タブ)
   - 全手法の解説を、系統ごとに常に表示します。波形・スコア分析で選んでいる手法は青い枠で強調され、タブを開くとその位置へ移動します。
9. **レポートを出力する** (左側の「レポート出力」、またはメニューの「ファイル」)
   - **HTMLレポート**: 条件、比較表、グラフ、手法の解説をまとめた1ファイル。ブラウザで開いたり印刷したりできます。
   - **サマリーCSV**: 手法ごとに1行 (予兆・異常の件数と割合、適用中と自動算出の閾値、処理時間、パラメータなど)。
   - **時系列CSV**: 全データ点のセンサー値と、手法ごとのスコア・判定。
   - 画面で調整中の閾値がそのまま反映されます。
   - 正解を指定していると、評価も入ります。HTMLレポートには評価の条件 (正解と、検知とみなす判定) と評価値、サマリーCSVには評価値 (検知遅れの点数、誤検知の数・誤報の回数・率、検知した異常区間、適合率、検知率、F1、区間 F1)、時系列CSVには正解の列 `truth` (0/1) が加わります。
10. **プロジェクトとして保存する** (左側の「プロジェクト」、またはメニューの「ファイル」)
    - 「プロジェクトを保存…」(⌘S) で、使ったCSVの場所、正常学習範囲、閾値の調整、ハイパーパラメータ、正解、実行結果を1つのファイル (`.kizuki`) に保存します。センサーデータそのものは入りません。上書きの途中で失敗しても、前のファイルは壊れません。256MB を超えるプロジェクトは開けないため、保存せずにエラーを表示します。
    - 「プロジェクトを開く…」(⇧⌘O) で、保存したときの状態に戻ります。CSV は保存時の場所から読み直します (サンプルはアプリを移動しても同じ名前で見つけます)。CSV が見つからないときは、その場所を示すエラーを表示します。
    - CSV の行数・列・値が保存時と違うときは (0.3.6 以前に保存したプロジェクトでは、行数と列だけを比べます)、実行結果と閾値の調整は読み込まず、そのことを表示します。
    - グラフの拡大位置や表示中のタブは保存しません。
    - 保存していない変更 (学習範囲・閾値・パラメータ・正解・実行結果) があるときに、別のCSVやサンプル・プロジェクトを開こうとしたり、ウインドウを閉じたり終了 (⌘Q) したりすると、「保存…」「保存しない」「キャンセル」を選ぶ確認が出ます。 手法の実行中に終了して「保存…」を選ぶと、そこまでに終わった結果を保存します。
    - Dock の「終了」、ログアウト、システム終了では macOS がアプリをすぐに終了させるため、この確認は出ません。強制終了や異常終了でも同じです。そのため、保存していない作業は少し遅れて一時フォルダ (`~/Library/Application Support/io.github.toshiaki0315.kizuki/recovery/`) にも書いておき、次の起動時に「復元する」「復元しない」を選べるようにしています。復元した作業はまだ保存されていないので、プロジェクトとして保存してください。書くのは変わった部分だけです (設定は変更のたび、手法の結果は実行したときに1回) 。大きなデータでも閾値の操作などが重くなることはありません。保存するか「保存しない」で終了すると、一時フォルダは消えます。復元するときに CSV が見つからない場合 (外付けドライブを外しているなど) は、前回の作業をそのまま残し、次の起動時にもう一度尋ねます。その起動中の作業は一時保存しないので、必要ならプロジェクトとして保存してください。

### グラフの操作
- 「＋」「－」で拡大・縮小、「全体表示」で元に戻します。拡大中は「◀」「▶」か、グラフのドラッグで左右に移動できます。
- センサーデータと異常スコアのグラフは、常に同じ時間範囲を表示します。縦軸は固定なので、移動してもグラフの高さは変わりません。

### 設定
- 歯車ボタン (またはメニューの「Kizuki」→「設定…」、⌘,) で表示言語 (日本語 / English) を切り替えられます。選んだ言語は次回の起動時も使われます。

### 大きなデータ
- 数十万点の CSV でも使えます。Apple Silicon の Mac で測った目安です。
  - 50万点: 読み込み約3秒、1手法の実行約2秒、20手法すべての実行約35秒、拡大・縮小は約0.1秒。プロジェクトファイルは約85MB
  - 100万点: 読み込み約5秒、1手法の実行約3秒。Python エンジンだけなら20手法すべてを約70秒で実行
- 学習の重さが学習点数の2乗で増える「カーネル密度推定 (KDE)」と「One-Class SVM」は、正常学習範囲が5,000点を超えると等間隔に間引いて学習します。上限はハイパーパラメータ `max_train_points` で変えられます。
- 5万点を超えるデータのグラフは、表示している範囲を画面の幅に合わせて間引いて描きます。細かい区間ごとに最小値と最大値、予兆・異常の点を残すので、短いスパイクや判定の印は消えません。拡大すると、その範囲を細かく描き直します。
- 各点の判定 (正常・予兆・異常) は画面側でスコアと閾値から求めるため、Python エンジンからはスコアだけを受け取ります。

**English:**
Pick a sample or open your own CSV (UTF-8 or Shift_JIS; time columns such as `timestamp` or `時刻` and unnamed row numbers are skipped; every other numeric column is a feature).
Check the normal training range, which is estimated automatically and can be changed by hand.
In **Signal & Score Analysis**, choose a method and press **Run**. Higher scores mean more anomalous.
Tune the warning and anomaly thresholds in the sidebar without retraining.
Optionally set where the anomaly starts (or add a 0/1 `label` column to the CSV, as the three “(正解付き)” samples do) to score each method's detection delay, false alarms (points, and runs counted once each), misses, F1 and F1 by period (a period flagged anywhere counts as found); the thresholds that fit the ground truth best, by F1 and by period F1, are offered as references (beware of overfitting).
In **Comparison Matrix**, run all 20 methods side by side, with progress and a **Cancel** button, and read about each one in **Method Guide**.
In **Across Datasets**, run every method on several labeled datasets to see which methods are stable and which depend on the data, how a threshold tuned on one dataset does on another (overfitting), and the honest way to choose one (leave-one-out), whose positions can be applied to the open data.
Export an HTML report or CSVs from the sidebar or the File menu.
Save your work as a `.kizuki` project (⌘S) and open it again later (⇧⌘O); unsaved work is never dropped without asking, and if macOS ends the app without asking (Dock → Quit, logging out) or it is force-quit, the work is offered back on the next launch.
Switch the language in Settings (gear button or ⌘,).

## 解析手法 / Detection Methods
20種類の教師なし異常検知手法を5つの系統に分けて収録しています。どの手法も正常学習範囲のデータだけで学習し、「大きいほど異常」なスコアを出します。各手法のアルゴリズム、メリット・デメリットはアプリの「教育・手法解説」タブで読めます。

The app ships 20 unsupervised methods in five groups. Each one learns only from the normal training range and outputs a score where higher means more anomalous. The **Method Guide** tab explains each algorithm with its pros and cons.

### 統計系 / Statistical

| 手法 / Method | 概要 | 特徴 |
| --- | --- | --- |
| **Zスコア法**<br>Z-Score | 平均と標準偏差からどれだけ離れているかで異常を判定する最も基本的な統計手法。 | 高速・解釈容易 |
| **中央値絶対偏差 (MAD)**<br>Median Absolute Deviation (MAD) | 外れ値に頑健な中央値ベースの統計的異常検知手法。 | 外れ値に頑健 |
| **四分位範囲法 (IQR)**<br>Interquartile Range (IQR) | 箱ひげ図でおなじみの第1・第3四分位数を用いた直感的な異常検知手法。 | 分布の仮定が不要 |

### 時系列・周波数系 / Time Series & Frequency

| 手法 / Method | 概要 | 特徴 |
| --- | --- | --- |
| **EWMA 移動平均残差**<br>EWMA Residual | 指数加重移動平均との差分から急変やドリフトを捉える時系列手法。 | 時系列トレンド追従 |
| **CUSUM 累積和法**<br>CUSUM Change Detection | 小さな平均値ドリフトの蓄積を鋭敏に検出する品質管理の定番手法。 | 緩やかなドリフト検知 |
| **スペクトル残差 (FFT)**<br>Spectral Residual (FFT) | 周波数領域で周期成分を取り除き、突出した周波数変化やスパイクを検知。 | 急なスパイク検知 |

### 線形・距離系 / Linear & Distance

| 手法 / Method | 概要 | 特徴 |
| --- | --- | --- |
| **PCA 再構成誤差**<br>PCA Reconstruction Error | 主成分分析で正常データを圧縮・復元し、復元誤差の大きさで異常を判定。 | 多変量の相関崩れ検知 |
| **マハラノビス距離 (T²)**<br>Mahalanobis Distance (Hotelling T²) | 変数間の相関を考慮して正常分布からの距離を測る多変量解析の基本手法。 | 相関を考慮した距離 |
| **ロバスト共分散 (MCD)**<br>Minimum Covariance Determinant (MCD) | 外れ値に強い共分散推定（EllipticEnvelope）に基づく異常検知。 | 汚れた学習データに頑健 |
| **One-Class SVM**<br>One-Class SVM | 正常データの周りにカーネル法で境界（超球・超平面）を引くノベルティ検知手法。 | 非線形な正常領域 |
| **SGD One-Class SVM**<br>SGD One-Class SVM | One-Class SVM を確率的勾配降下法で高速化した大規模データ向け手法。 | 大規模データ向け |

### アンサンブル・近傍系 / Ensemble & Proximity

| 手法 / Method | 概要 | 特徴 |
| --- | --- | --- |
| **Isolation Forest**<br>Isolation Forest | データをランダムに分割して「孤立しやすさ」から異常を見つける定番アンサンブル手法。 | 高速・多変量対応 |
| **局所外れ値因子 (LOF)**<br>Local Outlier Factor (LOF) | 近傍データとの局所的な密度差を比較して異常を検知する手法。 | 局所密度の変化に強い |
| **k近傍距離法 (kNN)**<br>k-Nearest Neighbors Distance | 学習データ中の最も近い k 個の正常点までの平均距離で異常を判定。 | 直感的な距離ベース |
| **k-means クラスタ距離**<br>k-Means Centroid Distance | 正常状態を複数クラスタで表現し、最も近い中心点からの距離を異常スコア化。 | 複数の運転モードに対応 |

### 確率・ニューラル系 / Probabilistic & Neural

| 手法 / Method | 概要 | 特徴 |
| --- | --- | --- |
| **混合ガウスモデル (GMM)**<br>Gaussian Mixture Model (GMM) | 複数の正規分布の重ね合わせで正常データの確率密度を推定する手法。 | 多峰分布を確率で表現 |
| **カーネル密度推定 (KDE)**<br>Kernel Density Estimation (KDE) | 分布形状を仮定せず滑らかな確率密度を推定して低密度領域を検出。 | 分布形状を柔軟に推定 |
| **ECOD (経験累積分布法)**<br>Empirical Cumulative Distribution (ECOD) | ハイパーパラメータ不要で高速な近年定番の確率的異常検知手法。 | パラメータ調整がほぼ不要 |
| **ヒストグラム法 (HBOS)**<br>Histogram-based Outlier Score (HBOS) | 特徴量ごとにヒストグラムを作り、出現頻度が低い点を高速に検知。 | 超高速なヒストグラム法 |
| **MLP オートエンコーダ**<br>MLP AutoEncoder | ニューラルネットで正常データを圧縮・復元し、復元誤差の大きさで異常を検知。 | 複雑なパターンを学習 |

- どの手法も、複数の数値列をまとめて入力でき、時点ごとに1つのスコアを出します。多変量データ (数値列が2つ以上) では、変数間の相関を使う手法 (マハラノビス距離、PCA、MCD など) が特に役立ちます。
- 手法は `methods/<手法名>.py` に1ファイルずつあり、ファイル名は上の表の日本語名です (例: `methods/Zスコア法.py`)。`AnomalyDetectorBase` (`methods/base.py`) を継承し、`METADATA` を持つクラスのファイルを `methods/` に追加すると、新しい手法として自動で読み込まれます (画面では「その他」の系統に表示されます)。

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
│   ├── requirements.txt      # 実行に必要なパッケージと許容するバージョン
│   ├── requirements.lock     # 動作確認済みの固定バージョン (配布先と CI で使用)
│   └── <手法名>.py            # 各手法スクリプト (例: Zスコア法.py)
├── scripts/setup_python.sh   # 利用者向け Python 環境セットアップ
├── scripts/check_licenses.py  # 依存パッケージのライセンス検査 (make check-licenses)
├── scripts/make_labeled_samples.py  # 正解ラベル付きサンプルの生成 (再現可能)
├── requirements-dev.txt      # 開発用 (実行用 + pytest)
├── samples/                  # 33種類の工場機器ログCSV (各10,000点、うち3種類は正解ラベル付き)
├── tests/                    # Python TDD テストスイート
├── e2e/                      # 画面操作の自動テスト (Playwright)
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
| `make check-licenses` | Python・Node・Rust の依存パッケージのライセンスを検査し、許可していないものがあれば失敗 |
| `make dmg` | `.app` を作成後、配布用ディスクイメージを APFS 形式で作成し、DMG からコピーした `.app` の署名と中身 (バージョン、手法スクリプト、requirements、サンプル、アイコン、Applications へのリンク) まで検証 (`scripts/make_dmg.sh`、`scripts/check_bundle.sh`) | `src-tauri/target/release/bundle/dmg/Kizuki_<version>_aarch64.dmg` |
| `make setup` | Python と Node の依存をまとめて導入 | — |
| `make test` | Python・TypeScript・Rust の単体テストをまとめて実行 (Python と TypeScript はカバレッジも測定。TypeScript は90%未満で失敗) | — |
| `make test-e2e` | 画面操作の自動テスト (下記) | — |
| `make clean-bundle` | ビルド済みバンドルを削除 | — |

**画面操作の自動テスト (`make test-e2e`)**: Vite で起動した画面を Chromium と WebKit (Mac アプリの画面と同じ描画エンジン) の両方で操作して確かめます。
- 操作の流れ: データ読み込み、手法の実行、閾値調整、拡大と移動、全手法の実行と中止、正解との評価 (区間 F1・誤報の回数を含む) と参考閾値 (点ごとの F1 と区間 F1)、データセット横断評価 (自分の CSV の追加、一つ抜き交差検証、決めた位置の適用) とその中止 (Python が止まること)、プロジェクトの保存と読み込み、保存していない変更の確認、終了後の作業の復元、レポート出力、言語切り替え、Python 環境がないときのセットアップ案内
- 見た目 (`e2e/layout.e2e.ts`): 最小のウインドウサイズ (1100×700) で、日本語と英語のすべてのタブと設定画面について、横にはみ出す・ボタンの文字が折り返す・切れるといった崩れがないこと。Retina 画面でグラフが画面の解像度で描かれること
- 配布するアプリと同じ制限 (`e2e/csp.e2e.ts`): ビルドした画面が、`tauri.conf.json` の CSP (画面で動くスクリプトの制限) のもとで動くこと

Tauri の呼び出しは `e2e/backend.ts` が受け、本物の Python エンジン (`.venv`) を動かします (Rust 側は `cargo test` で確認)。Chromium はインストール済みの Google Chrome を使います。ない場合や WebKit は `npx playwright install chromium webkit` で入れてください (CI ではこちらを使い、2つのブラウザを別のジョブで並行して実行します)。

**手で確かめること**: macOS が描くもの (ダイアログでの Esc・Return の効き方、メニューバー、ファイル選択画面、ライトモードでの見え方)、DMG からの初回起動、Dock とアイコン、大きなデータでの操作感とメモリは、リリース前に実機で確かめます。

**TypeScript のカバレッジ**: 画面部品と計算 (`src/lib/`・`src/ui/`)、アプリの状態・操作・作業の保存と復元 (`src/state.ts`・`src/actions.ts`・`src/work.ts`。Tauri の呼び出しは差し替えて確かめる) が対象です。画面の組み立てと描画、Tauri とのつなぎ込み (`src/render.ts`・`src/app.ts`・`src/api.ts`・`src/main.ts`) は画面操作の自動テストで確かめるため、対象から外しています。

**Python パッケージのバージョン**: `methods/requirements.txt` には使えるバージョンの範囲を書き、実際にインストールするのは `methods/requirements.lock` に固定したバージョンです (`make setup-py`、`setup_python.sh`、CI)。Python 3.10 / 3.11 / 3.12 以降でそれぞれ組み合わせが決まっています。`methods/requirements.txt` を変えたら `make lock-py` (uv が必要) で作り直し、テストしてから両方をコミットしてください。CI は Python 3.10 と 3.13 で Python のテストを実行します。

**正解ラベル付きサンプルの作り直し**: `.venv/bin/python scripts/make_labeled_samples.py` で `samples/` に書き出します。乱数の種を固定しているので、何度実行しても同じ内容になります (`--check` で一致を確認)。

GUI は Python エンジンを `python -m methods.<module>` で呼び出します。開発中 (`make dev`) はリポジトリ直下の `.venv/bin/python` を使うため、先に `make setup-py` を実行してください。場所を変える場合は環境変数 `KIZUKI_ROOT`（`methods/` と `samples/` がある場所）と `KIZUKI_PYTHON`（Python 実行ファイル）で指定できます。

### 配布版の Python 環境 / Python for the distributed app
配布用の `Kizuki.app` には Python 本体を同梱せず、スクリプト (`methods/*.py`)、`methods/requirements.txt` と `methods/requirements.lock`、`scripts/setup_python.sh`、サンプルCSVだけを `Contents/Resources` に入れています。Python 環境は利用者の Mac に用意します。

- Python 環境が見つからないと、アプリにセットアップ手順とコピー用のコマンドが表示されます。
- コマンドは `bash "/Applications/Kizuki.app/Contents/Resources/scripts/setup_python.sh"` です。`~/Library/Application Support/io.github.toshiaki0315.kizuki/python-env` に仮想環境を作り、依存パッケージ (numpy / pandas / scipy / scikit-learn、いずれも BSD-3-Clause) を、動作を確かめたバージョン (`methods/requirements.lock`) でインストールします。
- `uv` があれば使い、なければ Python 3.10 以上の `venv` + `pip` を使います。インターネット接続が必要で、作成後の環境は約 180MB です。
- オプション: `--python PATH`（使う Python を指定）、`--recreate`（作り直し）、`--dry-run`（内容の表示のみ）、引数で作成先を変更。
- Python は「`KIZUKI_PYTHON` → 開発用 `.venv`（開発ビルドのみ）→ 上記の環境」の順に探します。

手法スクリプトのファイル名は、画面に表示される手法名（`METADATA.name_ja`）に `.py` を付けた名前です（例: `Zスコア法.py`、`局所外れ値因子 (LOF).py`）。スクリプトだけを他で流用するときも、どの手法か分かります。

ad-hoc 署名のため Apple の公証は行っていません。他の Mac での初回起動方法は「[ダウンロードとインストール](#ダウンロードとインストール--download--install)」を参照してください。アプリアイコンの元画像は `src-tauri/icons/app-icon.svg` で、`npx tauri icon src-tauri/icons/app-icon.svg -o src-tauri/icons` を実行すると各サイズのアイコンを再生成できます。

## ライセンス / License
[MIT License](LICENSE)。各依存ライブラリのライセンス確認手順は `SECURITY_AND_LICENSES.md` を参照してください。

This project is licensed under the [MIT License](LICENSE).
