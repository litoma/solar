# EP VIEW

EP CUBE の PV1〜4・システム値・BMS（セル電圧/温度）を、BLE ゲートウェイ（M5Stack ATOMS3 Lite）の HTTP API から **Cloudflare Tunnel (`cloudflared`) + Workers VPC + Cloudflare Workers (Cron Trigger)** 経由で直接取得して **Cloudflare D1** に蓄積し、静的 JSON スナップショットを **Cloudflare R2 + CDN**（`https://r2.yusukesakai.com/dashboard.json`）経由で公開ダッシュボード（`https://solar.yusukesakai.com`）へ配信するリポジトリです。

## システム構成

```text
EP CUBE ⇄ ATOMS3 Lite (192.168.0.36:80)
              ▲
              │ (LAN内 HTTP)
         cloudflared (自宅サーバ上の Tunnel 中継のみ)
              ▲
              │ Workers VPC (EP_GATEWAY)
    Cloudflare Worker (Cron * * * * * / 毎分)
              │
              ├──▶ Cloudflare D1 (minute_samples / bms_snapshots / daily_summary / pv_health_daily)
              │
              └──▶ Cloudflare R2 (epcube-solar / dashboard.json)
                        │
                        ▼ (Cache Rule + CORS)
             https://r2.yusukesakai.com/dashboard.json ──▶ ブラウザ (EP VIEW)
             ※ R2 未生成(404)時・ローカル開発時のみ Worker (/api/dashboard) へフォールバック
```

※ ローカル SQLite や Python 常駐スクリプトは不要です。自宅サーバでは Tunnel 中継用の `cloudflared.service` のみを稼働させます。

## ディレクトリ構成

```text
~/solar/
├── README.md
├── package.json                       # Cloudflare (cf CLI + Vite + React + Recharts + model-viewer)
├── package-lock.json
├── cloudflare.config.ts               # cf CLI 設定 (Worker / Cron / D1 / R2 / Workers VPC / 環境変数)
├── tsconfig.json
├── vite.config.ts                     # Vite + @cloudflare/vite-plugin 設定
├── index.html                         # EP VIEW ダッシュボード HTML
├── esp32s3/                           # M5Stack ATOMS3 Lite (ESP32-S3) ファームウェア
│   ├── epcube-gw.ino                  # BLE ⇄ HTTP ゲートウェイ スケッチ (v1.5.0)
│   ├── secrets.example.h              # Wi-Fi / API_TOKEN 設定テンプレート
│   ├── ota_upload.sh                  # LAN HTTP OTA 更新スクリプト
│   └── README.md                      # ゲートウェイ設計・Modbus全レジスタ仕様書
├── web/
│   ├── worker.ts                      # Cloudflare Worker (Cron取り込み + 予熱検知・自動レジスタダンプ + R2書き出し + /api/dashboard)
│   ├── main.ts                        # フロントエンド描画ロジック (R2直接取得 + ブラウザ側 ONLINE/OFFLINE 判定)
│   ├── RoofModel3D.ts                 # PV STRINGS 1ページ目 3D屋根モデル生成 (model-viewer GLB)
│   ├── SummaryCharts.tsx              # SUMMARY 2ページ目 (DAILY INPUT/OUTPUT サンキー・1D/30D/365D推移)
│   ├── BmsHealthView.tsx              # BMS STATUS 3ページ (OVERVIEW / CELLS 48セルマップ / THERMAL & PRE-HEAT)
│   ├── bmsHealth.ts                   # BMS SOH・偏差統計・予熱レジスタ差分解析モデル
│   ├── PvHealthView.tsx               # PV STRINGS 3ページ目 (WEATHER vs PV TELEMETRY) + 30年保証カーブ + 用語集
│   ├── SimulationChart.tsx            # PV GENERATION 1ページ目 月別推定/実績グラフ
│   ├── PvCharts.tsx                   # PV GENERATION 2ページ目 PV別・方位別半円グラフ
│   ├── PaybackChart.tsx               # PAYBACK PLAN 投資回収計画・実績グラフ (面グラフ・単価設定)
│   ├── pvHealth.ts                    # POA+気温補正期待値・PR・30年保証・CanaTARO 減衰モデル
│   ├── tariff.ts                      # 東京電力3段階従量電灯料金計算ロジック
│   ├── model-viewer.d.ts              # <model-viewer> 型定義
│   └── style.css                      # EP VIEW ダッシュボード CSS
└── migrations/
    ├── 0001_init.sql                  # minute_samples / bms_snapshots 初期スキーマ
    ├── 0002_daily_summary.sql         # daily_summary (日次サマリー) テーブル
    ├── 0003_past_daily_summary.sql    # 記録開始前 (2026-10-28〜11-14) の日次実績データ
    ├── 0004_alert_state.sql           # alert_state (ゲートウェイ停止/復旧通知状態) テーブル
    ├── 0005_daily_checkpoints.sql     # daily_checkpoints (15分刻み同時刻平均用テーブル)
    ├── 0006_batt_kwh.sql              # minute_samples への蓄電池実測容量/残量カラム追加
    ├── 0007_daily_batt_flow.sql       # daily_summary への蓄電池充放電積算カラム追加
    ├── 0008_daily_pv_checkpoints.sql  # daily_checkpoints への PV1〜4 カラム追加
    ├── 0009_backfill_estimated_pv_daily.sql # 記録開始前後の PV1〜4 日別推定値バックフィル
    ├── 0010_pv_health_daily.sql       # pv_health_daily (日別期待発電量・日射/気温履歴) テーブル
    ├── 0011_backfill_batt_cap_13_3.sql # 蓄電池定格容量 13.3 kWh バックフィル
    ├── 0012_bms_health.sql            # BMS 劣化・セル統計・高ΔmVイベント記録テーブル
    ├── 0013_d1_read_optimization.sql  # D1 増分集計カラム・15分フローバケット最適化
    └── 0014_pcs_temps_and_preheat.sql # bms_snapshots.pcs_temps_json + bms_preheat_events (12/22予熱復元)
```

## 1. バインディング・環境変数 (Cloudflare Workers)

[cloudflare.config.ts](file:///home/litoma/solar/cloudflare.config.ts) または Cloudflare ダッシュボードの **Settings → Variables and Secrets** で設定します。

### 主なバインディング・動作設定

| 項目名 | 種別 | 内容 |
|---|---|---|
| `DB` | D1 Binding | `epcube-solar`（1分値・BMS・日次サマリー・期待値保存先） |
| `R2` | R2 Binding | `epcube-solar`（`dashboard.json` 書き出し先、カスタムドメイン `https://r2.yusukesakai.com` + CORS / CDN Cache Rule 連携） |
| `ASSETS` | Assets Binding | Vite でビルドした静的アセット配信 |
| `EP_GATEWAY` | Workers VPC Service | Tunnel 経由で自宅 LAN 内 `192.168.0.36:80` へプライベート接続 |
| `EMAIL` | Send Email Binding | Cloudflare Email Routing 経由でオフライン・復旧通知メールを送信 |
| `SOLAR_SITE_ORIGIN` | Text | Cron 取り込み後のエッジキャッシュ破棄対象オリジン（既定 `https://solar.yusukesakai.com`） |
| `GW_TOKEN` | Secret（任意） | ゲートウェイ側で `API_TOKEN` を有効化した場合に `X-Api-Token` として送信 |
| `ALERT_EMAIL_TO` | Secret / Text（通知先） | 通知先メールアドレス（Cloudflare Email Routing で検証済みのアドレスを指定。カンマ区切り可） |
| `ALERT_EMAIL_FROM` | Text | 送信元メールアドレス（既定 `alert@notify.yusukesakai.com`） |
| `ALERT_OFFLINE_MINUTES` | Text | オフライン検知しきい値・分（既定 `60` ＝ 1時間未更新で1回通知、復旧時に復旧メールを1回送信） |

### サイト設定用 環境変数

| 環境変数名 | コード初期値 | 今回のサイト設定値 | 説明 |
|---|---|---|---|
| `SOLAR_LOCATION` | `東京都中央区` | **`東京都練馬区`** | 太陽光パネルの設置場所（日の出・日の入り計算および Open-Meteo 天気/日射取得に使用） |
| `SOLAR_BASE_FEE_YEN` | `1991.56` | **`1991.56`** | 買電基本料金（円/月、削減額試算では導入有無で同額相殺） |
| `SOLAR_BUY_PRICE_TIER1_YEN` / `TIER2` / `TIER3` | `29.86` / `35.87` / `40.49` | **`29.86` / `35.87` / `40.49`** | 従量電灯3段階単価（〜120kWh / 121〜400kWh / 401kWh〜、円/kWh） |
| `SOLAR_SELL_PRICE_YEN` | `24` | **`24`** | 売電単価の基本値（円/kWh、下記スケジュール未設定時のフォールバック） |
| `SOLAR_SELL_PRICE_SCHEDULE` | `1-4:24,5-10:8.3,11+:8.5` | **`1-4:24,5-10:8.3,11+:8.5`** | 運転年数別の売電単価スケジュール（初期投資支援スキーム 1〜4年目24円 / 5〜10年目8.3円 / 11年目以降卒FIT 8.5円） |
| `SOLAR_START_YM` | `2026-10` | **`2026-10`** | 導入・発電開始年月 |
| `SOLAR_SELL_START_DATE` | `2027-04-01` | **`2027-04-01`** | 売電（FIT）開始日（この日より前は売電単価0円、この日からFIT年数カウント開始） |
| `SOLAR_SELF_CONSUME_RATIO` | `0.65` | **`0.65`** | 投資回収シミュレーション用の想定自家消費率（`0.65` ＝ 自家消費65% / 売電35%） |
| `SOLAR_REFRESH_MINUTES` | `1` | **`1`** | 公開サイトの情報更新頻度（分。秒指定の `SOLAR_REFRESH_SEC` も可） |
| `SOLAR_BATTERY_CAPACITY_KWH` | `13.3` | **`13.3`** | 蓄電池の定格容量（kWh、実測 `batt_cap_kwh` 取得時は実測値を優先） |
| `SOLAR_PAYBACK_TARGET_YEN` | `1100000` | **`1100000`** | 補助金控除後の実質自己負担・投資回収目標額（円、初期値110万円） |
| `SOLAR_INITIAL_COST_YEN` / `SOLAR_SUBSIDY_YEN` | `3500000` / `2400000` | **`3500000` / `2400000`** | 導入総額（350万円）および自治体補助金（240万円） |
| `SOLAR_LATITUDE` / `SOLAR_LONGITUDE` | 自動解決 | 自動解決 (`35.7356`, `139.6517`) | 緯度・経度を直接数値で上書きしたい場合のみ指定 |

## 2. データ取り込み・R2/CDN 配信・D1 読み取り削減の仕組み

- **毎分 Cron 取り込み (`* * * * *`) と R2 書き出し**:
  - Worker の `scheduled` ハンドラが `minute_samples` / `bms_snapshots` の最新 `ts` だけを取得し、VPC 経由で `/api/minutes?since=<max_ts>&limit=30` を取得して D1 へ UPSERT します（無料枠対策として1回30件上限、5秒タイムアウト・最大2回リトライ）。
  - 新規分があれば `daily_summary`・`daily_checkpoints` を更新し、前日までの完了日について Open-Meteo 履歴から `pv_health_daily`（POA+気温補正期待値）を同期します（Open-Meteo 天気・気温も `minute_samples` へ記録）。
  - 10分おき（585秒以上経過時）に `/api/latest?cells=1` を取得して 48セル・16温度センサー値を `bms_snapshots` へ保存します。
  - 更新があった場合（または R2 に `dashboard.json` が未存在の場合）、ダッシュボード用 JSON を生成して `epcube-solar` バケットの `dashboard.json` へ `Cache-Control: public, max-age=10..60` 付きで書き出します。
  - `minute_samples` の最終更新時刻から **`ALERT_OFFLINE_MINUTES`（既定 60分）** 以上経過すると `alert_state` テーブルで重複を抑止しつつ `EMAIL` (`send_email`) バインディングでオフライン通知を1回送信し、データ再開時に復旧通知を1回送信します（`ALERT_EMAIL_TO` 未設定時は通知をスキップ）。
- **ブラウザ直接取得 (`https://r2.yusukesakai.com/dashboard.json`) と `ONLINE`/`OFFLINE` 判定**:
  - 本番サイトではブラウザが R2 カスタムドメイン上の `dashboard.json` を `fetch(..., { cache: "no-store" })` で直接取得します（Cloudflare Cache Rule によりオリジン `Cache-Control` に従ってエッジキャッシュされるため、通常閲覧では Worker / D1 へのアクセスが発生しません。R2 未生成の `404` 時および `localhost` 開発時のみ `/api/dashboard` を参照します）。
  - `ONLINE` / `OFFLINE` 判定は静的配信にも対応できるようブラウザ側（[main.ts](file:///home/litoma/solar/web/main.ts)）へ統一しており、`Date.now()` と `latest.ts` の差分が **420秒（7分）以内** なら `ONLINE`、超過または `latest` 欠損時は `OFFLINE` と表示します（15秒ごとの定期チェック、取得失敗時、タブ復帰時に再評価。API の `gatewayOnline` フィールドは互換維持のため残存）。
  - 非表示タブ時は自動更新タイマーを停止し、再表示時（`visibilitychange`）にステータス再評価と再取得を即時実行します。

## 3. ビルド・デプロイ・運用コマンド

通常は `main` ブランチへのプッシュで Cloudflare Workers Builds が自動ビルド・デプロイを行います（`npm run build` → `npx cf deploy --prebuilt`）。

```bash
# 型チェック・本番ビルド
npx tsc --noEmit && npm run build

# 手動デプロイ / トリガー反映
npm run deploy
npx cf workers triggers deploy --prebuilt

# D1 データ確認
npx cf d1 query d85e2057-3eda-4fc8-bf60-f1e9195a5f60 --sql "SELECT jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh, samples FROM daily_summary ORDER BY jst_date DESC LIMIT 10"

# R2 バケットの CORS / カスタムドメイン確認
cf r2 buckets domains custom get r2.yusukesakai.com --bucket-name epcube-solar
cf r2 buckets cors get epcube-solar
```

自宅サーバでは `cloudflared.service` が稼働している必要があります。

## 4. EP VIEW ダッシュボードの構成とデータ対応表

### SUMMARY (1ページ目: フロー図 / 2ページ目: 当日収支 & 直近365日推移)

| 表示項目 | 取得元 | 内容・計算式 |
|---|---|---|
| `SOLAR` `kW` / `kWh/d` | ゲートウェイ | `solar_w / 1000`、`solar_day_kwh`（右に直近30日同時刻平均との比 `%` を表示） |
| `USE` `kW` / `kWh/d` | ゲートウェイ | `load_w / 1000`、`load_day_kwh`（右に直近30日同時刻平均との比 `%`） |
| `BATTERY` `%` / `kWh` / `MIN` / `MAX` | ゲートウェイ + 設定値 | `soc`、実測残電力量 `batt_kwh`、右上に運転モード（`GREEN MODE` / `TOU MODE` / `BACKUP MODE`）、放電下限 `MIN`、定格容量 `MAX` |
| `EST`（残り時間） | 計算 | `(蓄電池残量kWh - 下限kWh) ÷ 現在の使用電力kW`（無負荷時は充放電電力） |
| `BUY` / `SELL` `kW` / `kWh/d` | ゲートウェイ + 計算 | `grid_w` の正/負側、`buy_day_kwh`・`daily_summary.sell_kwh`（右に直近30日同時刻平均との比 `%`） |
| `SELF %` | 計算 | 自給率 `(load_day_kwh - buy_day_kwh) ÷ load_day_kwh × 100` |
| `VALUE` / `COST` / `REV` (`¥`) | 3段階料金 + 計算 | 月次積算買電位置に基づく3段階料金差額 (`tariff.ts`) で `VALUE` / `COST` を算出、`REV = 売電量 × 当該年売電単価` |
| 日の出・南中・日の入り・太陽位置 | 計算 | `SOLAR_LOCATION`（東京都練馬区）の緯度経度から天文計算（NOAA式） |
| 天気アイコン・気温 | Open-Meteo → D1 | Cron 取り込み時に `minute_samples` へ記録（欠損時はフォールバック取得） |
| 2ページ目 (`DAILY INPUT/OUTPUT` / `MONTHLY TOTAL`) | D1 + 計算 | 当日の15分バケット按分＋IPF整合によるエネルギー収支サンキー図、直近365日・12か月の月別推移 |

### その他セクション
- **PV STRINGS (3ページ構成)**:
  - 1ページ目: 3D屋根モデル（操作するまでゆっくり反時計回りに回転・クリックで面フォーカス）と PV1〜4 別の現在電力・当日積算発電量。
  - 2ページ目: Canadian Solar TOPHiKu6 仕様詳細（容量・枚数・面積・変換効率）・屋根面レイアウト図。
  - 3ページ目: `WEATHER vs PV TELEMETRY`（Open-Meteo 日射量＋気温モデルによる `POA+TEMP PR` 健全性判定と、西面ペア比較 `WEST MATCHED-PLANE`）。
- **PV GENERATION (2ページ構成)**:
  - 1ページ目: `ANNUAL TOTAL (ACTUAL / ESTIMATED)` と `MONTHLY GENERATION`（CanaTARO Ver2.46.0 に年 `-0.4%` 減衰を適用した月別推定と実績積み上げの比較）。
  - 2ページ目: `ANNUAL BY PV & DIRECTION` 半円グラフと `30-YEAR OUTPUT WARRANTY CURVE`（保証下限・実績維持率・`Simulated Pace`）。
- **PAYBACK PLAN (2ページ構成)**:
  - 1ページ目: `PAYBACK TOTAL (RECOVERED / TARGET)`（`Total ¥3.5M − Subsidy ¥2.4M` と進捗バー）および `CUMULATIVE PAYBACK` 面グラフ（実績=実線・計画=点線の累積回収/売電推移と年次マイルストーン）。
  - 2ページ目: 計画ペイ期間試算と3段階買電単価・売電単価スケジュール設定表示。
- **BMS STATUS (3ページ構成)**:
  - **1ページ目 (OVERVIEW)**: SOH・実容量 (`0x5046`)、累積充放電・等価サイクル・充放電効率、稼働サマリー
  - **2ページ目 (CELLS)**: `CAPACITY & IMBALANCE TREND`、`CELL LIFETIME DEVIATION MAP`（48セル `0x5050`〜 偏差ヒートマップ/分布図）、`HIGH-ΔmV ANOMALY LOG`
  - **3ページ目 (THERMAL & PRE-HEAT)**: `24H TEMPERATURE TREND`（電池 `T01`〜`T16` + PCS `P01`〜`P05` + 外気温）、`LIVE PACK & PCS TEMPERATURE`、`PRE-HEAT MONITOR (CHARGING PREP)`（低温充電準備の自動検知履歴・Modbus 8ブロック自動ダンプ差分表示）
  - 各所の `(?)` からサイト共通の用語集・図表解説ポップアップを参照できます。

## 5. Modbus レジスタ調査結果 (`2026-12-30` 実機スキャン反映)

ESP32-S3 ゲートウェイ経由（Modbus Function `0x03`・`0x0535〜0x053F` の端末シリアル/ID領域を除く）の実機スキャンで判明した主要レジスタ役割の総覧です。各ワードの詳細と確度は [esp32s3/README.md](file:///home/litoma/solar/esp32s3/README.md#L70) を参照してください。

| 領域 | アドレス範囲 | 主な判明内容・役割 | 本システムでの利用 |
|---|---|---|---|
| **索引テーブル** | `0x0100〜0x0113` | 機器が公開する主要 6 ブロック定義テーブル (`0x0500/3000/5000/5050/2A00/2A10`, `0x0101=6`) | レジスタ空間把握 |
| **系統・CT・フラグミラー** | `0x0400〜0x041F` | 動的系統/CT計測 (`0x0410..11, 0x0419`)、L1/L2電圧 (`0x0416..17`)、`0x051A..1D`/`0x0575..78` と連動変化するフラグ群 (`0x0412..15`) | 状態監視・クロスチェック |
| **システム制御・運転** | `0x0500〜0x05B2` | 運転モード (`0x0513`)、SOC (`0x0515`)、蓄電池残電力量 (`0x0516`)、系統電力 (`0x051F`)、負荷/太陽光/当日積算 (`0x0542..4A`)、充電予約枠 (`0x0568..6B`)、蓄電池/PCS電力 (`0x0582, 0x0586`)、モード別SOC上下限 (`0x0590..93`)、RTC時刻 (`0x0595..9A`) | 常時10秒取得 + 予熱時ダンプ (`0x0510/0x0540/0x0580`) |
| **定格・予定・LAN設定** | `0x0600〜0x080F`, `0x7000〜0x700F` | 上限電力等設定 (`0x0623..68`)、充電スケジュール (`0x0700..05`)、LAN IP/Mask/GW (`0x0800..0B`)、定格パラメータ候補 (`0x7000..0F`) | 設定状態把握 |
| **PCS・インバータ** | `0x3000〜0x303F` | AC線間・L1/L2電圧 (`0x3004, 0x3025..26`)、周波数 (`0x300B`)、**PCS内部温度 5ch (`0x3018〜0x301C`)**、PCS状態/制御フラグ候補 (`0x3012..13, 0x301D..24, 0x3027..29`)、当日積算ミラー (`0x3015, 0x303A..3B`) | **v1.5.0 で `0x3018〜0x301C` を60秒周期で常時取得** + 予熱時フラグ差分取得 (`0x3010/0x3020`) |
| **BMS・セル・電池温度** | `0x5000〜0x512F` | PV1〜4 V/A/W (`0x501B..26`)、パック電圧 (`0x5027`)、電力ミラー (`0x502B` 電池 / `0x503C` PV)、実容量 (`0x5046`)、48セル電圧 (`0x5050..7F`, `0x5080..8F`は未実装`3200mV`)、電池温度16ch (`0x50D0..DF`, `0x50E0..F7`は未実装`25°C`)、温度統計 (`0x5101/04/06`)、セルmax/min/ΔmV (`0x5110..16`) | 常時60秒取得 + 予熱時ダンプ (`0x5000/0x5020/0x5100`) |
