-- EP CUBE 蓄電池劣化・セル誤差履歴追跡テーブル
-- 1) 日別の実容量 (batt_cap_kwh)・SOH・平坦域/ピーク ΔmV・充放電積算
CREATE TABLE IF NOT EXISTS bms_daily_health (
  jst_date TEXT PRIMARY KEY,
  cap_kwh REAL,
  soh_pct REAL,
  implied_cap_kwh REAL,
  delta_mv_avg REAL,
  delta_mv_mid_avg REAL,
  delta_mv_max INTEGER,
  delta_mv_max_soc INTEGER,
  delta_mv_max_ts INTEGER,
  temp_min_c INTEGER,
  temp_max_c INTEGER,
  temp_avg_c REAL,
  chg_kwh REAL,
  dischg_kwh REAL,
  samples INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 2) 48セル (#1〜#48) ごとの生涯乖離統計 (常に最大48行)
CREATE TABLE IF NOT EXISTS bms_cell_stats (
  cell_idx INTEGER PRIMARY KEY,
  sample_count INTEGER NOT NULL DEFAULT 0,
  mid_dev_sum_mv REAL NOT NULL DEFAULT 0,
  mid_count INTEGER NOT NULL DEFAULT 0,
  knee_dev_sum_mv REAL NOT NULL DEFAULT 0,
  knee_count INTEGER NOT NULL DEFAULT 0,
  bias_sum_mv REAL NOT NULL DEFAULT 0,
  max_hit_count INTEGER NOT NULL DEFAULT 0,
  min_hit_count INTEGER NOT NULL DEFAULT 0,
  peak_diff_mv INTEGER NOT NULL DEFAULT 0,
  peak_mv INTEGER,
  peak_soc INTEGER,
  peak_batt_w REAL,
  peak_ts INTEGER,
  updated_at INTEGER NOT NULL
);

-- 3) 誤差が大きいセルイベントの永久記録 (3時間エピソード枠ごとにピーク ΔmV を保存)
CREATE TABLE IF NOT EXISTS bms_cell_events (
  bucket_key TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  jst_date TEXT NOT NULL,
  band TEXT NOT NULL,
  delta_mv INTEGER NOT NULL,
  soc INTEGER,
  batt_w REAL,
  temp_avg_c REAL,
  max_cell INTEGER NOT NULL,
  max_mv INTEGER NOT NULL,
  min_cell INTEGER NOT NULL,
  min_mv INTEGER NOT NULL,
  median_mv INTEGER NOT NULL,
  outliers_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_bms_cell_events_ts ON bms_cell_events(ts DESC);
