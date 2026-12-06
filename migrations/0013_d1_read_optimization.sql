-- D1 rows_read 最適化マイグレーション:
-- 1) bms_daily_health に増分集計用カラムを追加し、毎分の minute_samples 全日スキャンを廃止
ALTER TABLE bms_daily_health ADD COLUMN last_ts INTEGER;
ALTER TABLE bms_daily_health ADD COLUMN delta_mv_sum REAL NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN delta_mv_cnt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN delta_mv_mid_sum REAL NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN delta_mv_mid_cnt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN implied_cap_sum REAL NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN implied_cap_cnt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN temp_sum_c REAL NOT NULL DEFAULT 0;
ALTER TABLE bms_daily_health ADD COLUMN temp_cnt INTEGER NOT NULL DEFAULT 0;

-- 2) 当日15分フローバケットの増分ロールアップテーブル (minute_samples 当日スキャン廃止)
CREATE TABLE IF NOT EXISTS daily_flow_buckets (
  jst_date TEXT NOT NULL,
  bkt INTEGER NOT NULL,
  cnt INTEGER NOT NULL DEFAULT 0,
  sol REAL NOT NULL DEFAULT 0,
  b_in REAL NOT NULL DEFAULT 0,
  buy REAL NOT NULL DEFAULT 0,
  use_w REAL NOT NULL DEFAULT 0,
  b_out REAL NOT NULL DEFAULT 0,
  sell REAL NOT NULL DEFAULT 0,
  last_ts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (jst_date, bkt)
);

-- 3) bms_cell_events ピーク偏差 TOP5 取得用の降順複合インデックス
CREATE INDEX IF NOT EXISTS idx_bms_cell_events_delta ON bms_cell_events(delta_mv DESC, ts DESC);
