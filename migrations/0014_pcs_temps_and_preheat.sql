-- 1) bms_snapshots に PCS 5ch 温度配列 (0x3018〜0x301C) を追加
ALTER TABLE bms_snapshots ADD COLUMN pcs_temps_json TEXT;

-- 2) EP CUBE 充電準備機能（早朝予熱・加温）検知イベントと生レジスタダンプ保存テーブル
CREATE TABLE IF NOT EXISTS bms_preheat_events (
  start_ts INTEGER PRIMARY KEY,
  end_ts INTEGER NOT NULL,
  jst_date TEXT NOT NULL,
  mode INTEGER,
  duration_min INTEGER NOT NULL,
  avg_excess_w REAL NOT NULL,
  avg_extra_w REAL NOT NULL,
  peak_extra_w INTEGER NOT NULL,
  temp_min_c INTEGER,
  temp_max_c INTEGER,
  pcs_temp_min_c INTEGER,
  outdoor_temp_c REAL,
  start_soc INTEGER,
  end_soc INTEGER,
  reg_dump_json TEXT,
  reg_captured_at INTEGER,
  note TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bms_preheat_ts ON bms_preheat_events(start_ts DESC);

-- 3) 2026-12-22 06:43〜07:00 JST の確認済み予熱エピソードをバックフィル
INSERT OR IGNORE INTO bms_preheat_events (
  start_ts, end_ts, jst_date, mode, duration_min,
  avg_excess_w, avg_extra_w, peak_extra_w,
  temp_min_c, temp_max_c, pcs_temp_min_c, outdoor_temp_c,
  start_soc, end_soc, reg_dump_json, reg_captured_at, note, updated_at
) VALUES (
  1797889380, 1797890400, '2026-12-22', 1, 18,
  547.9, 302.1, 459,
  3, 7, NULL, -0.6,
  11, 12, NULL, NULL, '2026-12-22 実測ログより復元（グリーンモード早朝予熱・T01等 +4°C上昇）', 1797890400
);
