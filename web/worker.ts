import {
  DEFAULT_BUY_TARIFF,
  POST_SWITCH_UNIT_YEN_PER_KWH,
  calcMarginalPeriodEnergyYen,
  calcMonthlyBillSavingYen,
  getMarginalTierRate,
  isPostSwitchContractYm,
  type BuyTariffConfig,
} from "./tariff";
import {
  WARRANTY_START_DATE,
  computeDailyExpectedFromHourly,
  evaluatePvHealth,
  type OpenMeteoHourlyRadiation,
  type PvHealthDailyExpected,
} from "./pvHealth";
import {
  BMS_CELL_COUNT,
  BMS_EVENT_KNEE_MIN_DELTA_MV,
  BMS_EVENT_MID_MIN_DELTA_MV,
  BMS_HIT_MIN_DELTA_MV,
  BMS_PLATEAU_SOC_MAX,
  BMS_PLATEAU_SOC_MIN,
  BMS_SNAPSHOT_ANOMALY_COOLDOWN_SEC,
  analyzeBmsCellSnapshot,
  classifyBmsSohStatus,
  classifyMidDeltaStatus,
  getCellModuleNumber,
  type BmsCellAnomalyEvent,
  type BmsCellLifetimeStat,
  type BmsDailyHealthPoint,
  type BmsHealthPayload,
  type BmsPreheatEvent,
  type BmsTempHistoryPoint,
  type PreheatRegBlockDump,
  PREHEAT_REG_BLOCKS,
  computePreheatRegDiffs,
} from "./bmsHealth";

export interface SellPriceTier {
  startYear: number;
  endYear: number | null;
  priceYenPerKwh: number;
}

export interface SiteConfig {
  location: string;
  buyPriceYenPerKwh: number;
  buyTariff: BuyTariffConfig;
  sellPriceYenPerKwh: number;
  sellPriceSchedule: SellPriceTier[];
  sellPriceScheduleRaw: string;
  startYm: string;
  sellStartDate: string;
  selfConsumeRatio: number;
  refreshIntervalSec: number;
  batteryCapacityKwh: number;
  batteryReservePctByMode: Record<number, number>;
  paybackTargetYen: number;
  initialCostYen: number;
  subsidyYen: number;
  latitude: number;
  longitude: number;
  timezoneOffsetMinutes: number;
}

export interface Env {
  DB: D1Database;
  R2?: R2Bucket;
  ASSETS: Fetcher;
  EP_GATEWAY?: Fetcher;
  EMAIL?: SendEmail;
  SOLAR_SITE_ORIGIN?: string;
  GW_TOKEN?: string;
  ALERT_EMAIL_TO?: string;
  ALERT_EMAIL_FROM?: string;
  ALERT_OFFLINE_MINUTES?: string;
  // 太陽光発電・投資回収・システム設定用 環境変数 (未設定時は下記の初期値を使用)
  SOLAR_LOCATION?: string;
  SOLAR_LATITUDE?: string;
  SOLAR_LONGITUDE?: string;
  SOLAR_BASE_FEE_YEN?: string;
  SOLAR_BASELINE_BASE_FEE_YEN?: string;
  SOLAR_BUY_PRICE_TIER1_YEN?: string;
  SOLAR_BUY_PRICE_TIER2_YEN?: string;
  SOLAR_BUY_PRICE_TIER3_YEN?: string;
  SOLAR_BUY_PRICE_YEN?: string;
  SOLAR_SELL_PRICE_YEN?: string;
  SOLAR_SELL_PRICE_SCHEDULE?: string;
  SOLAR_START_YM?: string;
  SOLAR_SELL_START_DATE?: string;
  SOLAR_SELF_CONSUME_RATIO?: string;
  SOLAR_REFRESH_MINUTES?: string;
  SOLAR_REFRESH_SEC?: string;
  SOLAR_BATTERY_CAPACITY_KWH?: string;
  SOLAR_BATT_RESERVE_GREEN_PCT?: string;
  SOLAR_BATT_RESERVE_TOU_PCT?: string;
  SOLAR_BATT_RESERVE_BACKUP_PCT?: string;
  SOLAR_PAYBACK_TARGET_YEN?: string;
  SOLAR_INITIAL_COST_YEN?: string;
  SOLAR_SUBSIDY_YEN?: string;
}

// 初期値
const DEFAULT_LOCATION = "東京都中央区";
const DEFAULT_BUY_PRICE_YEN = 35;
const DEFAULT_SELL_PRICE_YEN = 24;
// 2025年度下半期〜 初期投資支援スキーム (1〜4年目: 24円, 5〜10年目: 8.3円) + 卒FIT (11年目以降: 8.5円)
const DEFAULT_SELL_PRICE_SCHEDULE = "1-4:24,5-10:8.3,11+:8.5";
const DEFAULT_START_YM = "2026-10";
const DEFAULT_SELL_START_DATE = "2027-04-01";
const DEFAULT_SELF_CONSUME_RATIO = 0.65;
const DEFAULT_REFRESH_MINUTES = 1;
const DEFAULT_BATTERY_CAPACITY_KWH = 13.3;
const DEFAULT_PAYBACK_TARGET_YEN = 1100000;
const DEFAULT_INITIAL_COST_YEN = 3500000;
const DEFAULT_SUBSIDY_YEN = 2400000;
const DEFAULT_TZ_OFFSET_MIN = 540; // JST (UTC+9)

// 主要地域の緯度・経度テーブル
const LOCATION_COORDS: Record<string, { lat: number; lon: number }> = {
  東京都中央区: { lat: 35.6707, lon: 139.772 },
  中央区: { lat: 35.6707, lon: 139.772 },
  東京都練馬区: { lat: 35.7356, lon: 139.6517 },
  練馬区: { lat: 35.7356, lon: 139.6517 },
  東京都千代田区: { lat: 35.694, lon: 139.7536 },
  東京都港区: { lat: 35.6581, lon: 139.7516 },
  東京都新宿区: { lat: 35.6938, lon: 139.7034 },
  東京都文京区: { lat: 35.7081, lon: 139.7522 },
  東京都台東区: { lat: 35.7126, lon: 139.78 },
  東京都墨田区: { lat: 35.7107, lon: 139.8015 },
  東京都江東区: { lat: 35.6729, lon: 139.8174 },
  東京都品川区: { lat: 35.6092, lon: 139.7302 },
  東京都目黒区: { lat: 35.6415, lon: 139.6982 },
  東京都大田区: { lat: 35.5614, lon: 139.716 },
  東京都世田谷区: { lat: 35.6466, lon: 139.6532 },
  東京都渋谷区: { lat: 35.6638, lon: 139.6977 },
  東京都中野区: { lat: 35.7074, lon: 139.6638 },
  東京都杉並区: { lat: 35.6995, lon: 139.6364 },
  東京都豊島区: { lat: 35.7261, lon: 139.7166 },
  東京都北区: { lat: 35.7528, lon: 139.7335 },
  東京都荒川区: { lat: 35.736, lon: 139.7834 },
  東京都板橋区: { lat: 35.7512, lon: 139.7092 },
  東京都足立区: { lat: 35.775, lon: 139.8044 },
  東京都葛飾区: { lat: 35.7435, lon: 139.8472 },
  東京都江戸川区: { lat: 35.7067, lon: 139.8683 },
  東京都: { lat: 35.6895, lon: 139.6917 },
};

const MINUTE_COLS = [
  "ts",
  "n",
  "pv1_p_avg_w",
  "pv1_p_min_w",
  "pv1_p_max_w",
  "pv1_v",
  "pv1_i",
  "pv2_p_avg_w",
  "pv2_p_min_w",
  "pv2_p_max_w",
  "pv2_v",
  "pv2_i",
  "pv3_p_avg_w",
  "pv3_p_min_w",
  "pv3_p_max_w",
  "pv3_v",
  "pv3_i",
  "pv4_p_avg_w",
  "pv4_p_min_w",
  "pv4_p_max_w",
  "pv4_v",
  "pv4_i",
  "solar_w",
  "grid_w",
  "load_w",
  "batt_w",
  "pcs_w",
  "soc",
  "mode",
  "solar_day_kwh",
  "buy_day_kwh",
  "load_day_kwh",
  "batt_kwh",
  "pack_v",
  "cell_max_mv",
  "cell_min_mv",
  "cell_avg_mv",
  "temp_max_c",
  "temp_min_c",
  "temp_avg_c",
  "batt_cap_kwh",
  "weather_code",
  "outdoor_temp_c",
] as const;

const CREATE_TABLES_SQL = [
  `CREATE TABLE IF NOT EXISTS minute_samples (
    ts INTEGER PRIMARY KEY, n INTEGER,
    pv1_p_avg_w REAL, pv1_p_min_w INTEGER, pv1_p_max_w INTEGER, pv1_v REAL, pv1_i REAL,
    pv2_p_avg_w REAL, pv2_p_min_w INTEGER, pv2_p_max_w INTEGER, pv2_v REAL, pv2_i REAL,
    pv3_p_avg_w REAL, pv3_p_min_w INTEGER, pv3_p_max_w INTEGER, pv3_v REAL, pv3_i REAL,
    pv4_p_avg_w REAL, pv4_p_min_w INTEGER, pv4_p_max_w INTEGER, pv4_v REAL, pv4_i REAL,
    solar_w REAL, grid_w REAL, load_w REAL, batt_w REAL, pcs_w REAL, soc INTEGER, mode INTEGER,
    solar_day_kwh REAL, buy_day_kwh REAL, load_day_kwh REAL, batt_kwh REAL,
    pack_v REAL, cell_max_mv INTEGER, cell_min_mv INTEGER, cell_avg_mv INTEGER,
    temp_max_c INTEGER, temp_min_c INTEGER, temp_avg_c REAL, batt_cap_kwh REAL,
    weather_code INTEGER, outdoor_temp_c REAL
  )`,
  `CREATE TABLE IF NOT EXISTS bms_snapshots (
    ts INTEGER PRIMARY KEY, cells_json TEXT, temps_json TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS daily_summary (
    jst_date TEXT PRIMARY KEY,
    solar_kwh REAL, sell_kwh REAL, buy_kwh REAL, load_kwh REAL,
    pv1_kwh REAL, pv2_kwh REAL, pv3_kwh REAL, pv4_kwh REAL,
    batt_chg_kwh REAL, batt_dischg_kwh REAL,
    samples INTEGER, last_ts INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS alert_state (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    offline_since_ts INTEGER,
    notified_at INTEGER,
    recovered_at INTEGER,
    last_sample_ts INTEGER,
    last_error TEXT,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS daily_checkpoints (
    slot_min INTEGER NOT NULL,
    jst_date TEXT NOT NULL,
    solar_kwh REAL,
    sell_kwh REAL,
    buy_kwh REAL,
    load_kwh REAL,
    pv1_kwh REAL,
    pv2_kwh REAL,
    pv3_kwh REAL,
    pv4_kwh REAL,
    PRIMARY KEY (slot_min, jst_date)
  )`,
  `CREATE TABLE IF NOT EXISTS pv_health_daily (
    jst_date TEXT PRIMARY KEY,
    pv1_exp_kwh REAL NOT NULL,
    pv2_exp_kwh REAL NOT NULL,
    pv3_exp_kwh REAL NOT NULL,
    pv4_exp_kwh REAL NOT NULL,
    ghi_kwh_m2 REAL NOT NULL,
    avg_day_temp_c REAL,
    source TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS bms_daily_health (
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
    updated_at INTEGER NOT NULL,
    last_ts INTEGER,
    delta_mv_sum REAL NOT NULL DEFAULT 0,
    delta_mv_cnt INTEGER NOT NULL DEFAULT 0,
    delta_mv_mid_sum REAL NOT NULL DEFAULT 0,
    delta_mv_mid_cnt INTEGER NOT NULL DEFAULT 0,
    implied_cap_sum REAL NOT NULL DEFAULT 0,
    implied_cap_cnt INTEGER NOT NULL DEFAULT 0,
    temp_sum_c REAL NOT NULL DEFAULT 0,
    temp_cnt INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS daily_flow_buckets (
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
  )`,
  `CREATE TABLE IF NOT EXISTS bms_cell_stats (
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
  )`,
  `CREATE TABLE IF NOT EXISTS bms_cell_events (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bms_cell_events_ts ON bms_cell_events(ts DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_bms_cell_events_delta ON bms_cell_events(delta_mv DESC, ts DESC)`,
  `CREATE TABLE IF NOT EXISTS bms_preheat_events (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bms_preheat_ts ON bms_preheat_events(start_ts DESC)`,
];

const UPSERT_PV_HEALTH_DAILY_SQL =
  `INSERT INTO pv_health_daily (jst_date, pv1_exp_kwh, pv2_exp_kwh, pv3_exp_kwh, pv4_exp_kwh, ghi_kwh_m2, avg_day_temp_c, source, updated_at) ` +
  `VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(jst_date) DO UPDATE SET ` +
  `pv1_exp_kwh = excluded.pv1_exp_kwh, pv2_exp_kwh = excluded.pv2_exp_kwh, ` +
  `pv3_exp_kwh = excluded.pv3_exp_kwh, pv4_exp_kwh = excluded.pv4_exp_kwh, ` +
  `ghi_kwh_m2 = excluded.ghi_kwh_m2, avg_day_temp_c = excluded.avg_day_temp_c, ` +
  `source = excluded.source, updated_at = excluded.updated_at`;

const CHECKPOINT_SLOT_MINUTES = 15;

const UPSERT_CHECKPOINT_SQL =
  `INSERT INTO daily_checkpoints (slot_min, jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh, pv1_kwh, pv2_kwh, pv3_kwh, pv4_kwh) ` +
  `VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(slot_min, jst_date) DO UPDATE SET ` +
  `solar_kwh = MAX(COALESCE(daily_checkpoints.solar_kwh, 0), excluded.solar_kwh), ` +
  `sell_kwh  = MAX(COALESCE(daily_checkpoints.sell_kwh, 0), excluded.sell_kwh), ` +
  `buy_kwh   = MAX(COALESCE(daily_checkpoints.buy_kwh, 0), excluded.buy_kwh), ` +
  `load_kwh  = MAX(COALESCE(daily_checkpoints.load_kwh, 0), excluded.load_kwh), ` +
  `pv1_kwh   = MAX(COALESCE(daily_checkpoints.pv1_kwh, 0), excluded.pv1_kwh), ` +
  `pv2_kwh   = MAX(COALESCE(daily_checkpoints.pv2_kwh, 0), excluded.pv2_kwh), ` +
  `pv3_kwh   = MAX(COALESCE(daily_checkpoints.pv3_kwh, 0), excluded.pv3_kwh), ` +
  `pv4_kwh   = MAX(COALESCE(daily_checkpoints.pv4_kwh, 0), excluded.pv4_kwh)`;

interface CheckpointRow {
  slot_min: number;
  jst_date: string;
  solar_kwh: number | null;
  sell_kwh: number | null;
  buy_kwh: number | null;
  load_kwh: number | null;
  pv1_kwh?: number | null;
  pv2_kwh?: number | null;
  pv3_kwh?: number | null;
  pv4_kwh?: number | null;
}

function getLocalMinuteOfDay(epochSec: number, tzSec: number): number {
  const d = new Date((epochSec + tzSec) * 1000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

const UPSERT_MINUTE_SQL =
  `INSERT INTO minute_samples (${MINUTE_COLS.join(", ")}) ` +
  `VALUES (${MINUTE_COLS.map(() => "?").join(", ")}) ` +
  `ON CONFLICT(ts) DO UPDATE SET ` +
  MINUTE_COLS.filter((c) => c !== "ts")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");

// 日別サマリー (Cron 取り込み時に当日分を増分・日積算更新する)
const DAILY_COLS = [
  "jst_date",
  "solar_kwh",
  "sell_kwh",
  "buy_kwh",
  "load_kwh",
  "pv1_kwh",
  "pv2_kwh",
  "pv3_kwh",
  "pv4_kwh",
  "batt_chg_kwh",
  "batt_dischg_kwh",
  "samples",
  "last_ts",
] as const;

const UPSERT_DAILY_SQL =
  `INSERT INTO daily_summary (${DAILY_COLS.join(", ")}) ` +
  `VALUES (${DAILY_COLS.map(() => "?").join(", ")}) ` +
  `ON CONFLICT(jst_date) DO UPDATE SET ` +
  DAILY_COLS.filter((c) => c !== "jst_date")
    .map((c) => `${c} = excluded.${c}`)
    .join(", ");

interface DailySummaryRow {
  jst_date: string;
  solar_kwh: number | null;
  sell_kwh: number | null;
  buy_kwh: number | null;
  load_kwh: number | null;
  pv1_kwh: number | null;
  pv2_kwh: number | null;
  pv3_kwh: number | null;
  pv4_kwh: number | null;
  batt_chg_kwh: number | null;
  batt_dischg_kwh: number | null;
  samples: number | null;
  last_ts: number | null;
}

// /api/dashboard のエッジキャッシュ (Cache API) および R2 JSON 配信用 Cache-Control TTL
const DASHBOARD_CACHE_MIN_SEC = 10;
const DASHBOARD_CACHE_MAX_SEC = 60;
const DASHBOARD_R2_KEY = "dashboard.json";
// 1分値 ts の分が確定し、毎分 Cron 取り込みで反映されるまでの目安秒数
const NEXT_DATA_ARRIVAL_SEC = 150;

const UPSERT_BMS_CELL_STAT_SQL =
  `INSERT INTO bms_cell_stats (` +
  `cell_idx, sample_count, mid_dev_sum_mv, mid_count, knee_dev_sum_mv, knee_count, ` +
  `bias_sum_mv, max_hit_count, min_hit_count, peak_diff_mv, peak_mv, peak_soc, peak_batt_w, peak_ts, updated_at` +
  `) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(cell_idx) DO UPDATE SET ` +
  `sample_count = bms_cell_stats.sample_count + 1, ` +
  `mid_dev_sum_mv = bms_cell_stats.mid_dev_sum_mv + excluded.mid_dev_sum_mv, ` +
  `mid_count = bms_cell_stats.mid_count + excluded.mid_count, ` +
  `knee_dev_sum_mv = bms_cell_stats.knee_dev_sum_mv + excluded.knee_dev_sum_mv, ` +
  `knee_count = bms_cell_stats.knee_count + excluded.knee_count, ` +
  `bias_sum_mv = bms_cell_stats.bias_sum_mv + excluded.bias_sum_mv, ` +
  `max_hit_count = bms_cell_stats.max_hit_count + excluded.max_hit_count, ` +
  `min_hit_count = bms_cell_stats.min_hit_count + excluded.min_hit_count, ` +
  `peak_diff_mv = CASE WHEN ABS(excluded.peak_diff_mv) > ABS(bms_cell_stats.peak_diff_mv) THEN excluded.peak_diff_mv ELSE bms_cell_stats.peak_diff_mv END, ` +
  `peak_mv = CASE WHEN ABS(excluded.peak_diff_mv) > ABS(bms_cell_stats.peak_diff_mv) THEN excluded.peak_mv ELSE bms_cell_stats.peak_mv END, ` +
  `peak_soc = CASE WHEN ABS(excluded.peak_diff_mv) > ABS(bms_cell_stats.peak_diff_mv) THEN excluded.peak_soc ELSE bms_cell_stats.peak_soc END, ` +
  `peak_batt_w = CASE WHEN ABS(excluded.peak_diff_mv) > ABS(bms_cell_stats.peak_diff_mv) THEN excluded.peak_batt_w ELSE bms_cell_stats.peak_batt_w END, ` +
  `peak_ts = CASE WHEN ABS(excluded.peak_diff_mv) > ABS(bms_cell_stats.peak_diff_mv) THEN excluded.peak_ts ELSE bms_cell_stats.peak_ts END, ` +
  `updated_at = excluded.updated_at`;

const UPSERT_BMS_CELL_EVENT_SQL =
  `INSERT INTO bms_cell_events (` +
  `bucket_key, ts, jst_date, band, delta_mv, soc, batt_w, temp_avg_c, max_cell, max_mv, min_cell, min_mv, median_mv, outliers_json` +
  `) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(bucket_key) DO UPDATE SET ` +
  `ts = excluded.ts, jst_date = excluded.jst_date, delta_mv = excluded.delta_mv, ` +
  `soc = excluded.soc, batt_w = excluded.batt_w, temp_avg_c = excluded.temp_avg_c, ` +
  `max_cell = excluded.max_cell, max_mv = excluded.max_mv, min_cell = excluded.min_cell, ` +
  `min_mv = excluded.min_mv, median_mv = excluded.median_mv, outliers_json = excluded.outliers_json ` +
  `WHERE excluded.delta_mv > bms_cell_events.delta_mv`;

const UPSERT_BMS_DAILY_HEALTH_SQL =
  `INSERT INTO bms_daily_health (` +
  `jst_date, cap_kwh, soh_pct, implied_cap_kwh, delta_mv_avg, delta_mv_mid_avg, ` +
  `delta_mv_max, delta_mv_max_soc, delta_mv_max_ts, temp_min_c, temp_max_c, temp_avg_c, ` +
  `chg_kwh, dischg_kwh, samples, updated_at, ` +
  `last_ts, delta_mv_sum, delta_mv_cnt, delta_mv_mid_sum, delta_mv_mid_cnt, ` +
  `implied_cap_sum, implied_cap_cnt, temp_sum_c, temp_cnt` +
  `) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(jst_date) DO UPDATE SET ` +
  `cap_kwh = excluded.cap_kwh, soh_pct = excluded.soh_pct, implied_cap_kwh = excluded.implied_cap_kwh, ` +
  `delta_mv_avg = excluded.delta_mv_avg, delta_mv_mid_avg = excluded.delta_mv_mid_avg, ` +
  `delta_mv_max = excluded.delta_mv_max, delta_mv_max_soc = excluded.delta_mv_max_soc, ` +
  `delta_mv_max_ts = excluded.delta_mv_max_ts, temp_min_c = excluded.temp_min_c, ` +
  `temp_max_c = excluded.temp_max_c, temp_avg_c = excluded.temp_avg_c, ` +
  `chg_kwh = excluded.chg_kwh, dischg_kwh = excluded.dischg_kwh, ` +
  `samples = excluded.samples, updated_at = excluded.updated_at, ` +
  `last_ts = excluded.last_ts, ` +
  `delta_mv_sum = excluded.delta_mv_sum, delta_mv_cnt = excluded.delta_mv_cnt, ` +
  `delta_mv_mid_sum = excluded.delta_mv_mid_sum, delta_mv_mid_cnt = excluded.delta_mv_mid_cnt, ` +
  `implied_cap_sum = excluded.implied_cap_sum, implied_cap_cnt = excluded.implied_cap_cnt, ` +
  `temp_sum_c = excluded.temp_sum_c, temp_cnt = excluded.temp_cnt`;

const UPSERT_FLOW_BUCKET_SQL =
  `INSERT INTO daily_flow_buckets (` +
  `jst_date, bkt, cnt, sol, b_in, buy, use_w, b_out, sell, last_ts` +
  `) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(jst_date, bkt) DO UPDATE SET ` +
  `cnt = excluded.cnt, sol = excluded.sol, b_in = excluded.b_in, ` +
  `buy = excluded.buy, use_w = excluded.use_w, b_out = excluded.b_out, ` +
  `sell = excluded.sell, last_ts = excluded.last_ts`;

const UPSERT_SNAPSHOT_SQL =
  `INSERT INTO bms_snapshots (ts, cells_json, temps_json, pcs_temps_json) VALUES (?, ?, ?, ?) ` +
  `ON CONFLICT(ts) DO UPDATE SET cells_json = excluded.cells_json, temps_json = excluded.temps_json, pcs_temps_json = COALESCE(excluded.pcs_temps_json, bms_snapshots.pcs_temps_json)`;

let schemaInitialized = false;

async function ensureSchema(db: D1Database): Promise<void> {
  if (schemaInitialized) return;
  await db.batch(CREATE_TABLES_SQL.map((sql) => db.prepare(sql)));
  try {
    await db.prepare("ALTER TABLE bms_snapshots ADD COLUMN pcs_temps_json TEXT").run();
  } catch {
    // 既存カラム時は無視
  }
  schemaInitialized = true;
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/dashboard" && request.method === "GET") {
      return handleDashboardCached(request, env, ctx);
    }
    if (url.pathname.startsWith("/api/")) {
      return jsonResponse({ error: "Not Found" }, 404);
    }

    return env.ASSETS.fetch(request);
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    await handleScheduledIngest(env, ctx);
  },
};

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseNonNegativeNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * "1-4:24,5-10:8.3,11+:8.5" のような年数別売電単価スケジュール文字列をパースする
 */
function parseSellPriceSchedule(
  raw: string | undefined,
  fallbackPrice: number,
): SellPriceTier[] {
  const src = (raw || DEFAULT_SELL_PRICE_SCHEDULE).trim();
  const tiers: SellPriceTier[] = [];
  for (const part of src.split(",")) {
    const token = part.trim();
    if (!token) continue;
    const [rangePart, pricePart] = token.split(":").map((s) => s.trim());
    if (!rangePart || !pricePart) continue;
    const price = Number(pricePart);
    if (!Number.isFinite(price) || price < 0) continue;

    const mRange = /^(\d+)\s*-\s*(\d+)$/.exec(rangePart);
    const mOpen = /^(\d+)\s*(?:\+|-)?$/.exec(rangePart);
    if (mRange) {
      const s = Number(mRange[1]);
      const e = Number(mRange[2]);
      if (s >= 1 && e >= s) {
        tiers.push({ startYear: s, endYear: e, priceYenPerKwh: price });
      }
    } else if (mOpen) {
      const s = Number(mOpen[1]);
      const isOpenEnded = rangePart.endsWith("+") || rangePart.endsWith("-");
      if (s >= 1) {
        tiers.push({
          startYear: s,
          endYear: isOpenEnded ? null : s,
          priceYenPerKwh: price,
        });
      }
    }
  }
  if (tiers.length === 0) {
    return [{ startYear: 1, endYear: null, priceYenPerKwh: fallbackPrice }];
  }
  tiers.sort((a, b) => a.startYear - b.startYear);
  return tiers;
}

function getSellPriceForYear(
  schedule: SellPriceTier[],
  yearOfOperation: number,
  fallbackPrice: number,
): number {
  const yr = Math.max(1, Math.floor(yearOfOperation));
  for (const t of schedule) {
    if (yr >= t.startYear && (t.endYear === null || yr <= t.endYear)) {
      return t.priceYenPerKwh;
    }
  }
  return schedule[schedule.length - 1]?.priceYenPerKwh ?? fallbackPrice;
}

function getOperationYearForYm(startYm: string, targetYm: string): number {
  const ms = /^(\d{4})-(\d{2})$/.exec(startYm);
  const mt = /^(\d{4})-(\d{2})$/.exec(targetYm);
  if (!ms || !mt) return 1;
  const startMonths = Number(ms[1]) * 12 + (Number(ms[2]) - 1);
  const targetMonths = Number(mt[1]) * 12 + (Number(mt[2]) - 1);
  const diff = Math.max(0, targetMonths - startMonths);
  return Math.floor(diff / 12) + 1;
}

async function resolveSiteConfig(env: Env): Promise<SiteConfig> {
  const location = (env.SOLAR_LOCATION || DEFAULT_LOCATION).trim() || DEFAULT_LOCATION;
  const legacyBuyPrice = parsePositiveNumber(
    env.SOLAR_BUY_PRICE_YEN,
    DEFAULT_BUY_PRICE_YEN,
  );
  const hasTierEnv = Boolean(
    env.SOLAR_BUY_PRICE_TIER1_YEN ||
      env.SOLAR_BUY_PRICE_TIER2_YEN ||
      env.SOLAR_BUY_PRICE_TIER3_YEN,
  );
  const baseFeeYen = parseNonNegativeNumber(
    env.SOLAR_BASE_FEE_YEN,
    DEFAULT_BUY_TARIFF.baseFeeYen,
  );
  // 比較基準の基本料金が未指定の場合は現行プランと同額扱い (将来 0円プランへ移行し差額比較する際にも対応可)
  const baselineBaseFeeYen = parseNonNegativeNumber(
    env.SOLAR_BASELINE_BASE_FEE_YEN,
    baseFeeYen,
  );
  const buyTariff: BuyTariffConfig = {
    baseFeeYen,
    baselineBaseFeeYen,
    tier1MaxKwh: DEFAULT_BUY_TARIFF.tier1MaxKwh,
    tier1YenPerKwh: parsePositiveNumber(
      env.SOLAR_BUY_PRICE_TIER1_YEN,
      hasTierEnv || !env.SOLAR_BUY_PRICE_YEN
        ? DEFAULT_BUY_TARIFF.tier1YenPerKwh
        : legacyBuyPrice,
    ),
    tier2MaxKwh: DEFAULT_BUY_TARIFF.tier2MaxKwh,
    tier2YenPerKwh: parsePositiveNumber(
      env.SOLAR_BUY_PRICE_TIER2_YEN,
      hasTierEnv || !env.SOLAR_BUY_PRICE_YEN
        ? DEFAULT_BUY_TARIFF.tier2YenPerKwh
        : legacyBuyPrice,
    ),
    tier3YenPerKwh: parsePositiveNumber(
      env.SOLAR_BUY_PRICE_TIER3_YEN,
      hasTierEnv || !env.SOLAR_BUY_PRICE_YEN
        ? DEFAULT_BUY_TARIFF.tier3YenPerKwh
        : legacyBuyPrice,
    ),
  };
  const buyPriceYenPerKwh = buyTariff.tier2YenPerKwh;
  const baseSellPriceYen = parsePositiveNumber(
    env.SOLAR_SELL_PRICE_YEN,
    DEFAULT_SELL_PRICE_YEN,
  );
  const sellPriceScheduleRaw =
    (env.SOLAR_SELL_PRICE_SCHEDULE || DEFAULT_SELL_PRICE_SCHEDULE).trim() ||
    DEFAULT_SELL_PRICE_SCHEDULE;
  const sellPriceSchedule = parseSellPriceSchedule(
    sellPriceScheduleRaw,
    baseSellPriceYen,
  );
  const startYmRaw = (env.SOLAR_START_YM || DEFAULT_START_YM).trim();
  const startYm = /^\d{4}-\d{2}$/.test(startYmRaw)
    ? startYmRaw
    : DEFAULT_START_YM;
  const sellStartRaw = (env.SOLAR_SELL_START_DATE || DEFAULT_SELL_START_DATE)
    .trim()
    .replace(/\//g, "-");
  const sellStartDate = /^\d{4}-\d{2}-\d{2}$/.test(sellStartRaw)
    ? sellStartRaw
    : DEFAULT_SELL_START_DATE;
  const rawSelfRatio = parsePositiveNumber(
    env.SOLAR_SELF_CONSUME_RATIO,
    DEFAULT_SELF_CONSUME_RATIO,
  );
  const selfConsumeRatio = Math.max(0.05, Math.min(1.0, rawSelfRatio));

  // 現在日付が売電開始日前なら売電単価0円、開始日以降なら売電開始日を起点に年数判定
  const nowJst = new Date(Date.now() + DEFAULT_TZ_OFFSET_MIN * 60 * 1000);
  const currentDate = `${nowJst.getUTCFullYear()}-${String(nowJst.getUTCMonth() + 1).padStart(2, "0")}-${String(nowJst.getUTCDate()).padStart(2, "0")}`;
  const currentYm = currentDate.slice(0, 7);
  const sellStartYm = sellStartDate.slice(0, 7);
  const sellPriceYenPerKwh =
    currentDate < sellStartDate
      ? 0
      : getSellPriceForYear(
          sellPriceSchedule,
          getOperationYearForYm(sellStartYm, currentYm),
          baseSellPriceYen,
        );

  const batteryCapacityKwh = parsePositiveNumber(
    env.SOLAR_BATTERY_CAPACITY_KWH,
    DEFAULT_BATTERY_CAPACITY_KWH,
  );
  const clampPct = (raw: string | undefined, fallback: number): number => {
    const n = raw ? Number(raw.trim()) : NaN;
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback;
  };
  const batteryReservePctByMode: Record<number, number> = {
    1: clampPct(env.SOLAR_BATT_RESERVE_GREEN_PCT, 10),
    2: clampPct(env.SOLAR_BATT_RESERVE_TOU_PCT, 10),
    3: clampPct(env.SOLAR_BATT_RESERVE_BACKUP_PCT, 100),
  };
  const paybackTargetYen = Math.round(
    parsePositiveNumber(env.SOLAR_PAYBACK_TARGET_YEN, DEFAULT_PAYBACK_TARGET_YEN),
  );
  const initialCostYen = Math.round(
    parsePositiveNumber(env.SOLAR_INITIAL_COST_YEN, DEFAULT_INITIAL_COST_YEN),
  );
  const subsidyYen = Math.round(
    parsePositiveNumber(env.SOLAR_SUBSIDY_YEN, DEFAULT_SUBSIDY_YEN),
  );

  let refreshIntervalSec = DEFAULT_REFRESH_MINUTES * 60;
  if (env.SOLAR_REFRESH_SEC) {
    refreshIntervalSec = Math.max(
      10,
      Math.round(parsePositiveNumber(env.SOLAR_REFRESH_SEC, 60)),
    );
  } else if (env.SOLAR_REFRESH_MINUTES) {
    refreshIntervalSec = Math.max(
      10,
      Math.round(parsePositiveNumber(env.SOLAR_REFRESH_MINUTES, DEFAULT_REFRESH_MINUTES) * 60),
    );
  }

  // 緯度・経度の解決 (直接指定 > 内蔵辞書 > Open-Meteo Geocoding > 初期値:東京都中央区)
  const explicitLat = env.SOLAR_LATITUDE ? Number(env.SOLAR_LATITUDE.trim()) : NaN;
  const explicitLon = env.SOLAR_LONGITUDE ? Number(env.SOLAR_LONGITUDE.trim()) : NaN;

  let coords: { lat: number; lon: number };
  if (Number.isFinite(explicitLat) && Number.isFinite(explicitLon)) {
    coords = { lat: explicitLat, lon: explicitLon };
  } else if (LOCATION_COORDS[location]) {
    coords = LOCATION_COORDS[location];
  } else {
    coords =
      (await geocodeOpenMeteo(location)) || LOCATION_COORDS[DEFAULT_LOCATION];
  }

  return {
    location,
    buyPriceYenPerKwh,
    buyTariff,
    sellPriceYenPerKwh,
    sellPriceSchedule,
    sellPriceScheduleRaw,
    startYm,
    sellStartDate,
    selfConsumeRatio,
    refreshIntervalSec,
    batteryCapacityKwh,
    batteryReservePctByMode,
    paybackTargetYen,
    initialCostYen,
    subsidyYen,
    latitude: coords.lat,
    longitude: coords.lon,
    timezoneOffsetMinutes: DEFAULT_TZ_OFFSET_MIN,
  };
}

async function geocodeOpenMeteo(
  name: string,
): Promise<{ lat: number; lon: number } | null> {
  const query = name.replace(/^東京都/, "").trim() || name;
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=ja&format=json`;
  try {
    const resp = await fetch(url, {
      cf: { cacheTtl: 86400, cacheEverything: true },
      signal: AbortSignal.timeout(2000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      results?: Array<{ latitude?: number; longitude?: number }>;
    };
    const first = data.results?.[0];
    if (
      first &&
      typeof first.latitude === "number" &&
      typeof first.longitude === "number"
    ) {
      return { lat: first.latitude, lon: first.longitude };
    }
    return null;
  } catch {
    return null;
  }
}

const GATEWAY_MINUTES_LIMIT = 30;
const GATEWAY_FETCH_TIMEOUT_MS = 5000;
const GATEWAY_FETCH_MAX_ATTEMPTS = 2;
const GATEWAY_FETCH_RETRY_DELAY_MS = 300;
const GATEWAY_ONLINE_MAX_AGE_SEC = 300;
const SNAPSHOT_INTERVAL_SEC = 600;
const SNAPSHOT_MAX_AGE_SEC = 120;
const GATEWAY_INTERNAL_ORIGIN = "http://192.168.0.36";
const DEFAULT_ALERT_OFFLINE_MINUTES = 60;
const DEFAULT_ALERT_EMAIL_FROM = "alert@notify.yusukesakai.com";
const ALERT_GATEWAY_ID = "epcube-gw";
const ALERT_SEND_ERROR_RETRY_SEC = 600;

interface AlertStateRow {
  id: string;
  status: string;
  offline_since_ts: number | null;
  notified_at: number | null;
  recovered_at: number | null;
  last_sample_ts: number | null;
  last_error: string | null;
  updated_at: number;
}

const UPSERT_ALERT_STATE_SQL =
  `INSERT INTO alert_state (id, status, offline_since_ts, notified_at, recovered_at, last_sample_ts, last_error, updated_at) ` +
  `VALUES (?, ?, ?, ?, ?, ?, ?, ?) ` +
  `ON CONFLICT(id) DO UPDATE SET ` +
  `status = excluded.status, offline_since_ts = excluded.offline_since_ts, ` +
  `notified_at = excluded.notified_at, recovered_at = excluded.recovered_at, ` +
  `last_sample_ts = excluded.last_sample_ts, last_error = excluded.last_error, ` +
  `updated_at = excluded.updated_at`;

type ParsedMinuteRow = Partial<Record<(typeof MINUTE_COLS)[number], number | null>> & {
  ts: number;
};

function toReal(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function toInt(value: unknown): number | null {
  const n = toReal(value);
  return n === null ? null : Math.round(n);
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function purgeDashboardCache(origin: string, ctx: ExecutionContext): void {
  const cache = (globalThis as unknown as { caches?: { default?: Cache } })
    .caches?.default;
  if (!cache) return;
  ctx.waitUntil(
    cache.delete(new Request(`${origin}/api/dashboard`, { method: "GET" })),
  );
}

async function execBatched(
  db: D1Database,
  stmts: D1PreparedStatement[],
): Promise<void> {
  const CHUNK_SIZE = 100;
  for (let i = 0; i < stmts.length; i += CHUNK_SIZE) {
    await db.batch(stmts.slice(i, i + CHUNK_SIZE));
  }
}

async function queryIngestWatermarks(
  db: D1Database,
): Promise<{
  maxMinuteTs: number | null;
  maxSnapTs: number | null;
  alertState: AlertStateRow | null;
}> {
  const stmts = [
    db.prepare("SELECT MAX(ts) AS max_ts FROM minute_samples"),
    db.prepare("SELECT MAX(ts) AS max_ts FROM bms_snapshots"),
    db
      .prepare(
        "SELECT id, status, offline_since_ts, notified_at, recovered_at, last_sample_ts, last_error, updated_at FROM alert_state WHERE id = ?",
      )
      .bind(ALERT_GATEWAY_ID),
  ];
  let results: D1Result<Record<string, unknown>>[];
  try {
    results = await db.batch<Record<string, unknown>>(stmts);
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureSchema(db);
      results = await db.batch<Record<string, unknown>>(stmts);
    } else {
      throw err;
    }
  }
  const m = results[0]?.results?.[0]?.max_ts;
  const s = results[1]?.results?.[0]?.max_ts;
  const rawAlert = results[2]?.results?.[0];
  const alertState: AlertStateRow | null =
    rawAlert && typeof rawAlert.status === "string"
      ? {
          id: String(rawAlert.id ?? ALERT_GATEWAY_ID),
          status: rawAlert.status,
          offline_since_ts:
            typeof rawAlert.offline_since_ts === "number"
              ? rawAlert.offline_since_ts
              : null,
          notified_at:
            typeof rawAlert.notified_at === "number"
              ? rawAlert.notified_at
              : null,
          recovered_at:
            typeof rawAlert.recovered_at === "number"
              ? rawAlert.recovered_at
              : null,
          last_sample_ts:
            typeof rawAlert.last_sample_ts === "number"
              ? rawAlert.last_sample_ts
              : null,
          last_error:
            typeof rawAlert.last_error === "string"
              ? rawAlert.last_error
              : null,
          updated_at:
            typeof rawAlert.updated_at === "number" ? rawAlert.updated_at : 0,
        }
      : null;
  return {
    maxMinuteTs: typeof m === "number" ? m : null,
    maxSnapTs: typeof s === "number" ? s : null,
    alertState,
  };
}

class GatewayHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function fetchGatewayJson(
  gateway: Fetcher,
  pathAndQuery: string,
  gwToken?: string,
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  const token = gwToken?.trim();
  if (token) {
    headers["X-Api-Token"] = token;
  }

  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= GATEWAY_FETCH_MAX_ATTEMPTS; attempt++) {
    try {
      const resp = await gateway.fetch(`${GATEWAY_INTERNAL_ORIGIN}${pathAndQuery}`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(GATEWAY_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) {
        throw new GatewayHttpError(
          resp.status,
          `Gateway HTTP ${resp.status} for ${pathAndQuery}`,
        );
      }
      return await resp.json();
    } catch (err) {
      lastErr = err;
      // 4xx (認証エラー等) は再試行しても回復しないため即座に失敗させる
      if (err instanceof GatewayHttpError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (attempt < GATEWAY_FETCH_MAX_ATTEMPTS) {
        await new Promise((resolve) =>
          setTimeout(resolve, GATEWAY_FETCH_RETRY_DELAY_MS),
        );
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function parseGatewayMinutes(
  raw: unknown,
  sinceTs: number | null,
  serverNowSec: number,
): ParsedMinuteRow[] {
  if (!raw || typeof raw !== "object") return [];
  const obj = raw as Record<string, unknown>;
  if (obj.time_valid !== true || !Array.isArray(obj.minutes)) {
    return [];
  }
  const gwNow = toInt(obj.now);
  const limitTs = Math.max(serverNowSec, gwNow ?? 0) + 60;
  const byTs = new Map<number, ParsedMinuteRow>();

  for (const item of obj.minutes) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawTs = rec.ts;
    if (
      typeof rawTs !== "number" ||
      !Number.isInteger(rawTs) ||
      rawTs <= 0 ||
      rawTs % 60 !== 0
    ) {
      continue;
    }
    if ((sinceTs !== null && rawTs <= sinceTs) || rawTs > limitTs) {
      continue;
    }
    const nVal = toInt(rec.n);
    const row: ParsedMinuteRow = {
      ts: rawTs,
      n: nVal !== null && nVal >= 0 ? nVal : null,
    };

    const pvArr = Array.isArray(rec.pv) ? rec.pv : [];
    const dyn = row as Record<string, number | null>;
    for (let idx = 1; idx <= 4; idx++) {
      const pv = pvArr[idx - 1];
      const pObj =
        pv && typeof pv === "object" ? (pv as Record<string, unknown>) : null;
      dyn[`pv${idx}_p_avg_w`] = pObj ? toReal(pObj.p_avg) : null;
      dyn[`pv${idx}_p_min_w`] = pObj ? toInt(pObj.p_min) : null;
      dyn[`pv${idx}_p_max_w`] = pObj ? toInt(pObj.p_max) : null;
      dyn[`pv${idx}_v`] = pObj ? toReal(pObj.v) : null;
      dyn[`pv${idx}_i`] = pObj ? toReal(pObj.i) : null;
    }

    const sys =
      rec.sys && typeof rec.sys === "object"
        ? (rec.sys as Record<string, unknown>)
        : {};
    row.solar_w = toReal(sys.solar_w);
    row.grid_w = toReal(sys.grid_w);
    row.load_w = toReal(sys.load_w);
    row.batt_w = toReal(sys.batt_w);
    row.pcs_w = toReal(sys.pcs_w);
    row.soc = toInt(sys.soc);
    row.mode = toInt(sys.mode);
    row.solar_day_kwh = toReal(sys.solar_day_kwh);
    row.buy_day_kwh = toReal(sys.buy_day_kwh);
    row.load_day_kwh = toReal(sys.load_day_kwh);
    row.batt_kwh = toReal(sys.batt_kwh);

    const bms =
      rec.bms && typeof rec.bms === "object"
        ? (rec.bms as Record<string, unknown>)
        : {};
    row.pack_v = toReal(bms.pack_v);
    row.cell_max_mv = toInt(bms.cell_max_mv);
    row.cell_min_mv = toInt(bms.cell_min_mv);
    row.cell_avg_mv = toInt(bms.cell_avg_mv);
    row.temp_max_c = toInt(bms.temp_max_c);
    row.temp_min_c = toInt(bms.temp_min_c);
    row.temp_avg_c = toReal(bms.temp_avg_c);
    row.batt_cap_kwh = toReal(bms.batt_cap_kwh);

    byTs.set(rawTs, row);
  }

  return Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
}

interface ParsedGatewaySnapshot {
  ts: number;
  cellsJson: string;
  tempsJson: string | null;
  pcsTempsJson: string | null;
  cellsMv: number[];
  pcsTemps: number[];
}

function parseGatewaySnapshot(
  raw: unknown,
  prevSnapTs: number | null,
): ParsedGatewaySnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (obj.time_valid !== true) return null;
  const gwNow = toInt(obj.now);
  const slow =
    obj.slow && typeof obj.slow === "object"
      ? (obj.slow as Record<string, unknown>)
      : null;
  if (!slow || gwNow === null) return null;
  const ageS = toInt(slow.age_s);
  if (ageS === null || ageS < 0 || ageS > SNAPSHOT_MAX_AGE_SEC) return null;
  if (!Array.isArray(slow.cells_mv) || slow.cells_mv.length === 0) return null;

  const cellsMv = slow.cells_mv
    .map((v) => toInt(v))
    .filter((v): v is number => v !== null);
  if (cellsMv.length === 0) return null;

  const snapTs = Math.floor((gwNow - ageS) / 60) * 60;
  if (prevSnapTs !== null && snapTs <= prevSnapTs) return null;

  let tempsJson: string | null = null;
  if (Array.isArray(slow.temps_c) && slow.temps_c.length > 0) {
    const tempsC = slow.temps_c
      .map((v) => toInt(v))
      .filter((v): v is number => v !== null);
    if (tempsC.length > 0) {
      tempsJson = JSON.stringify(tempsC);
    }
  }
  const pcsTemps = Array.isArray(slow.pcs_temps_c)
    ? slow.pcs_temps_c
        .map((v) => toInt(v))
        .filter((v): v is number => v !== null && v >= -40 && v <= 100)
    : [];
  const pcsTempsJson = pcsTemps.length > 0 ? JSON.stringify(pcsTemps) : null;
  return {
    ts: snapTs,
    cellsJson: JSON.stringify(cellsMv),
    tempsJson,
    pcsTempsJson,
    cellsMv,
    pcsTemps,
  };
}

async function buildBmsCellStatAndEventStmts(
  db: D1Database,
  snapshot: ParsedGatewaySnapshot,
  parsedMinutes: ParsedMinuteRow[],
  tzSec: number,
  nowSec: number,
): Promise<D1PreparedStatement[]> {
  // まず今回同時取得した分値から最も近い行を探し、なければ DB から取得する
  let bestMinute: {
    soc: number | null;
    batt_w: number | null;
    temp_avg_c: number | null;
  } | null = null;
  let bestDist = Infinity;
  for (const m of parsedMinutes) {
    const dist = Math.abs(m.ts - snapshot.ts);
    if (dist <= 120 && dist < bestDist) {
      bestDist = dist;
      bestMinute = {
        soc: typeof m.soc === "number" ? m.soc : null,
        batt_w: typeof m.batt_w === "number" ? m.batt_w : null,
        temp_avg_c: typeof m.temp_avg_c === "number" ? m.temp_avg_c : null,
      };
    }
  }
  if (!bestMinute) {
    const row = await db
      .prepare(
        "SELECT soc, batt_w, temp_avg_c FROM minute_samples WHERE ts BETWEEN ? AND ? ORDER BY ABS(ts - ?) ASC LIMIT 1",
      )
      .bind(snapshot.ts - 120, snapshot.ts + 120, snapshot.ts)
      .first<{ soc: number | null; batt_w: number | null; temp_avg_c: number | null }>();
    if (row) bestMinute = row;
  }

  const analyzed = analyzeBmsCellSnapshot({
    ts: snapshot.ts,
    cellsMv: snapshot.cellsMv,
    soc: bestMinute?.soc ?? null,
    battW: bestMinute?.batt_w ?? null,
    tempAvgC: bestMinute?.temp_avg_c ?? null,
    tzSec,
  });
  if (!analyzed) return [];

  const stmts: D1PreparedStatement[] = [];
  const isMid = analyzed.band === "MID";
  const countHits = analyzed.deltaMv >= BMS_HIT_MIN_DELTA_MV;
  for (let i = 0; i < BMS_CELL_COUNT; i++) {
    const cellIdx = i + 1;
    const diff = analyzed.diffs[i];
    const absDiff = Math.abs(diff);
    const isMax = cellIdx === analyzed.maxCell && countHits ? 1 : 0;
    const isMin = cellIdx === analyzed.minCell && countHits ? 1 : 0;
    stmts.push(
      db
        .prepare(UPSERT_BMS_CELL_STAT_SQL)
        .bind(
          cellIdx,
          isMid ? absDiff : 0,
          isMid ? 1 : 0,
          isMid ? 0 : absDiff,
          isMid ? 0 : 1,
          diff,
          isMax,
          isMin,
          diff,
          snapshot.cellsMv[i],
          analyzed.soc,
          analyzed.battW,
          analyzed.ts,
          nowSec,
        ),
    );
  }

  if (analyzed.isRecordableEvent) {
    stmts.push(
      db
        .prepare(UPSERT_BMS_CELL_EVENT_SQL)
        .bind(
          analyzed.bucketKey,
          analyzed.ts,
          analyzed.jstDate,
          analyzed.band,
          analyzed.deltaMv,
          analyzed.soc,
          analyzed.battW,
          analyzed.tempAvgC,
          analyzed.maxCell,
          analyzed.maxMv,
          analyzed.minCell,
          analyzed.minMv,
          analyzed.medianMv,
          JSON.stringify(analyzed.outliers),
        ),
    );
  }
  return stmts;
}

interface BmsDailyHealthAccumulatorRow {
  jst_date: string;
  cap_kwh: number | null;
  soh_pct: number | null;
  delta_mv_max: number | null;
  delta_mv_max_soc: number | null;
  delta_mv_max_ts: number | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  chg_kwh: number | null;
  dischg_kwh: number | null;
  samples: number | null;
  last_ts: number | null;
  delta_mv_sum: number | null;
  delta_mv_cnt: number | null;
  delta_mv_mid_sum: number | null;
  delta_mv_mid_cnt: number | null;
  implied_cap_sum: number | null;
  implied_cap_cnt: number | null;
  temp_sum_c: number | null;
  temp_cnt: number | null;
}

async function buildBmsDailyHealthStmts(
  db: D1Database,
  minutes: ParsedMinuteRow[],
  dailyFlowByDate: Map<
    string,
    { battChgKwh: number; battDischgKwh: number; prevSamples: number }
  >,
  ratedCapKwh: number,
  tzSec: number,
  nowSec: number,
): Promise<D1PreparedStatement[]> {
  if (minutes.length === 0) return [];
  const byDate = new Map<string, ParsedMinuteRow[]>();
  for (const m of minutes) {
    const jstDate = new Date((m.ts + tzSec) * 1000).toISOString().slice(0, 10);
    const list = byDate.get(jstDate) ?? [];
    list.push(m);
    byDate.set(jstDate, list);
  }
  const dates = Array.from(byDate.keys()).sort();
  if (dates.length === 0) return [];

  const placeholders = dates.map(() => "?").join(", ");
  const existingRes = await db
    .prepare(
      `SELECT jst_date, cap_kwh, soh_pct, delta_mv_max, delta_mv_max_soc, delta_mv_max_ts, ` +
        `temp_min_c, temp_max_c, chg_kwh, dischg_kwh, samples, last_ts, ` +
        `delta_mv_sum, delta_mv_cnt, delta_mv_mid_sum, delta_mv_mid_cnt, ` +
        `implied_cap_sum, implied_cap_cnt, temp_sum_c, temp_cnt ` +
        `FROM bms_daily_health WHERE jst_date IN (${placeholders})`,
    )
    .bind(...dates)
    .all<BmsDailyHealthAccumulatorRow>();

  const existingByDate = new Map<string, BmsDailyHealthAccumulatorRow>();
  for (const r of existingRes.results || []) {
    existingByDate.set(r.jst_date, r);
  }

  const stmts: D1PreparedStatement[] = [];
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const round1 = (v: number) => Math.round(v * 10) / 10;

  for (const jstDate of dates) {
    const cur = existingByDate.get(jstDate);
    const dailyFlow = dailyFlowByDate.get(jstDate);

    // O(1) 増分更新が利用可能かチェック (既存行の last_ts があるか、前日履歴なしの完全に新規の日)
    const canIncrement =
      cur !== undefined
        ? typeof cur.last_ts === "number"
        : (dailyFlow?.prevSamples ?? 0) === 0;

    let capKwh = cur?.cap_kwh ?? null;
    let sohPct = cur?.soh_pct ?? null;
    let deltaMvMax = cur?.delta_mv_max ?? null;
    let deltaMvMaxSoc = cur?.delta_mv_max_soc ?? null;
    let deltaMvMaxTs = cur?.delta_mv_max_ts ?? null;
    let tempMinC = cur?.temp_min_c ?? null;
    let tempMaxC = cur?.temp_max_c ?? null;
    let samples = cur?.samples ?? 0;
    let lastTs = typeof cur?.last_ts === "number" ? cur.last_ts : -1;
    let deltaMvSum = cur?.delta_mv_sum ?? 0;
    let deltaMvCnt = cur?.delta_mv_cnt ?? 0;
    let deltaMvMidSum = cur?.delta_mv_mid_sum ?? 0;
    let deltaMvMidCnt = cur?.delta_mv_mid_cnt ?? 0;
    let impliedCapSum = cur?.implied_cap_sum ?? 0;
    let impliedCapCnt = cur?.implied_cap_cnt ?? 0;
    let tempSumC = cur?.temp_sum_c ?? 0;
    let tempCnt = cur?.temp_cnt ?? 0;

    if (canIncrement) {
      const dayMins = [...(byDate.get(jstDate) ?? [])].sort((a, b) => a.ts - b.ts);
      let updated = false;
      for (const m of dayMins) {
        if (m.ts <= lastTs) continue;
        updated = true;
        lastTs = m.ts;

        if (typeof m.batt_cap_kwh === "number" && m.batt_cap_kwh > 0) {
          capKwh = round2(m.batt_cap_kwh);
          sohPct = ratedCapKwh > 0 ? round2((capKwh / ratedCapKwh) * 100) : null;
        }
        if (typeof m.cell_max_mv === "number" && typeof m.cell_min_mv === "number") {
          const deltaMv = m.cell_max_mv - m.cell_min_mv;
          samples += 1;
          deltaMvSum += deltaMv;
          deltaMvCnt += 1;
          if (
            typeof m.soc === "number" &&
            m.soc >= BMS_PLATEAU_SOC_MIN &&
            m.soc <= BMS_PLATEAU_SOC_MAX &&
            Math.abs(m.batt_w ?? 0) <= 400
          ) {
            deltaMvMidSum += deltaMv;
            deltaMvMidCnt += 1;
          }
          if (
            deltaMvMax === null ||
            deltaMv > deltaMvMax ||
            (deltaMv === deltaMvMax && m.ts >= (deltaMvMaxTs ?? -1))
          ) {
            deltaMvMax = Math.round(deltaMv);
            deltaMvMaxSoc = typeof m.soc === "number" ? Math.round(m.soc) : null;
            deltaMvMaxTs = m.ts;
          }
        }
        if (
          typeof m.batt_kwh === "number" &&
          typeof m.soc === "number" &&
          m.soc >= 25 &&
          m.soc <= 95 &&
          Math.abs(m.batt_w ?? 0) <= 150
        ) {
          impliedCapSum += (m.batt_kwh * 100.0) / m.soc;
          impliedCapCnt += 1;
        }
        if (typeof m.temp_min_c === "number") {
          const tMin = Math.round(m.temp_min_c);
          tempMinC = tempMinC === null ? tMin : Math.min(tempMinC, tMin);
        }
        if (typeof m.temp_max_c === "number") {
          const tMax = Math.round(m.temp_max_c);
          tempMaxC = tempMaxC === null ? tMax : Math.max(tempMaxC, tMax);
        }
        if (typeof m.temp_avg_c === "number") {
          tempSumC += m.temp_avg_c;
          tempCnt += 1;
        }
      }
      if (!updated && cur) continue;
    } else {
      // 未初期化の既存日のみ1度だけ当日集計してアキュムレータを初期化する
      const dayStartUtc = Math.floor(Date.parse(`${jstDate}T00:00:00Z`) / 1000);
      if (!Number.isFinite(dayStartUtc)) continue;
      const dayStartTs = dayStartUtc - tzSec;
      const dayEndTs = dayStartTs + 86400;

      const [aggRow, capRow, maxRow] = await Promise.all([
        db
          .prepare(
            `SELECT ` +
              `SUM(CASE WHEN cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL THEN cell_max_mv - cell_min_mv ELSE 0 END) AS delta_mv_sum, ` +
              `COUNT(CASE WHEN cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL THEN 1 END) AS delta_mv_cnt, ` +
              `SUM(CASE WHEN cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL AND soc BETWEEN ? AND ? AND ABS(COALESCE(batt_w, 0)) <= 400 THEN cell_max_mv - cell_min_mv ELSE 0 END) AS delta_mv_mid_sum, ` +
              `COUNT(CASE WHEN cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL AND soc BETWEEN ? AND ? AND ABS(COALESCE(batt_w, 0)) <= 400 THEN 1 END) AS delta_mv_mid_cnt, ` +
              `MAX(CASE WHEN cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL THEN cell_max_mv - cell_min_mv END) AS delta_mv_max, ` +
              `SUM(CASE WHEN batt_kwh IS NOT NULL AND soc BETWEEN 25 AND 95 AND ABS(COALESCE(batt_w, 0)) <= 150 THEN batt_kwh * 100.0 / soc ELSE 0 END) AS implied_cap_sum, ` +
              `COUNT(CASE WHEN batt_kwh IS NOT NULL AND soc BETWEEN 25 AND 95 AND ABS(COALESCE(batt_w, 0)) <= 150 THEN 1 END) AS implied_cap_cnt, ` +
              `MIN(temp_min_c) AS temp_min_c, MAX(temp_max_c) AS temp_max_c, ` +
              `SUM(CASE WHEN temp_avg_c IS NOT NULL THEN temp_avg_c ELSE 0 END) AS temp_sum_c, ` +
              `COUNT(temp_avg_c) AS temp_cnt, ` +
              `COUNT(cell_max_mv) AS bms_samples, MAX(ts) AS max_ts ` +
              `FROM minute_samples WHERE ts >= ? AND ts < ?`,
          )
          .bind(
            BMS_PLATEAU_SOC_MIN,
            BMS_PLATEAU_SOC_MAX,
            BMS_PLATEAU_SOC_MIN,
            BMS_PLATEAU_SOC_MAX,
            dayStartTs,
            dayEndTs,
          )
          .first<{
            delta_mv_sum: number | null;
            delta_mv_cnt: number | null;
            delta_mv_mid_sum: number | null;
            delta_mv_mid_cnt: number | null;
            delta_mv_max: number | null;
            implied_cap_sum: number | null;
            implied_cap_cnt: number | null;
            temp_min_c: number | null;
            temp_max_c: number | null;
            temp_sum_c: number | null;
            temp_cnt: number | null;
            bms_samples: number | null;
            max_ts: number | null;
          }>(),
        db
          .prepare(
            `SELECT batt_cap_kwh FROM minute_samples WHERE ts >= ? AND ts < ? AND batt_cap_kwh IS NOT NULL AND batt_cap_kwh > 0 ORDER BY ts DESC LIMIT 1`,
          )
          .bind(dayStartTs, dayEndTs)
          .first<{ batt_cap_kwh: number | null }>(),
        db
          .prepare(
            `SELECT ts, soc FROM minute_samples WHERE ts >= ? AND ts < ? AND cell_max_mv IS NOT NULL AND cell_min_mv IS NOT NULL ORDER BY (cell_max_mv - cell_min_mv) DESC, ts DESC LIMIT 1`,
          )
          .bind(dayStartTs, dayEndTs)
          .first<{ ts: number | null; soc: number | null }>(),
      ]);

      capKwh =
        typeof capRow?.batt_cap_kwh === "number" && capRow.batt_cap_kwh > 0
          ? round2(capRow.batt_cap_kwh)
          : null;
      sohPct =
        capKwh !== null && ratedCapKwh > 0
          ? round2((capKwh / ratedCapKwh) * 100)
          : null;
      deltaMvSum = aggRow?.delta_mv_sum ?? 0;
      deltaMvCnt = aggRow?.delta_mv_cnt ?? 0;
      deltaMvMidSum = aggRow?.delta_mv_mid_sum ?? 0;
      deltaMvMidCnt = aggRow?.delta_mv_mid_cnt ?? 0;
      deltaMvMax =
        typeof aggRow?.delta_mv_max === "number"
          ? Math.round(aggRow.delta_mv_max)
          : null;
      deltaMvMaxSoc = typeof maxRow?.soc === "number" ? Math.round(maxRow.soc) : null;
      deltaMvMaxTs = typeof maxRow?.ts === "number" ? maxRow.ts : null;
      impliedCapSum = aggRow?.implied_cap_sum ?? 0;
      impliedCapCnt = aggRow?.implied_cap_cnt ?? 0;
      tempMinC =
        typeof aggRow?.temp_min_c === "number" ? Math.round(aggRow.temp_min_c) : null;
      tempMaxC =
        typeof aggRow?.temp_max_c === "number" ? Math.round(aggRow.temp_max_c) : null;
      tempSumC = aggRow?.temp_sum_c ?? 0;
      tempCnt = aggRow?.temp_cnt ?? 0;
      samples = aggRow?.bms_samples ?? 0;
      lastTs = typeof aggRow?.max_ts === "number" ? aggRow.max_ts : -1;
    }

    const chgKwh = round2(Math.max(0, dailyFlow?.battChgKwh ?? cur?.chg_kwh ?? 0));
    const dischgKwh = round2(
      Math.max(0, dailyFlow?.battDischgKwh ?? cur?.dischg_kwh ?? 0),
    );
    const deltaMvAvg = deltaMvCnt > 0 ? round2(deltaMvSum / deltaMvCnt) : null;
    const deltaMvMidAvg =
      deltaMvMidCnt > 0 ? round2(deltaMvMidSum / deltaMvMidCnt) : null;
    const impliedCapKwh =
      impliedCapCnt > 0 ? round2(impliedCapSum / impliedCapCnt) : null;
    const tempAvgC = tempCnt > 0 ? round1(tempSumC / tempCnt) : null;

    stmts.push(
      db
        .prepare(UPSERT_BMS_DAILY_HEALTH_SQL)
        .bind(
          jstDate,
          capKwh,
          sohPct,
          impliedCapKwh,
          deltaMvAvg,
          deltaMvMidAvg,
          deltaMvMax,
          deltaMvMaxSoc,
          deltaMvMaxTs,
          tempMinC,
          tempMaxC,
          tempAvgC,
          chgKwh,
          dischgKwh,
          samples,
          nowSec,
          lastTs >= 0 ? lastTs : null,
          deltaMvSum,
          deltaMvCnt,
          deltaMvMidSum,
          deltaMvMidCnt,
          impliedCapSum,
          impliedCapCnt,
          tempSumC,
          tempCnt,
        ),
    );
  }
  return stmts;
}

interface DailyFlowBucketRow extends TodayFlowBucket {
  jst_date: string;
  last_ts: number | null;
}

async function buildDailyFlowBucketStmts(
  db: D1Database,
  minutes: ParsedMinuteRow[],
  tzSec: number,
): Promise<D1PreparedStatement[]> {
  if (minutes.length === 0) return [];
  const grouped = new Map<
    string,
    { jstDate: string; bkt: number; mins: ParsedMinuteRow[] }
  >();
  for (const m of minutes) {
    const jstDate = new Date((m.ts + tzSec) * 1000).toISOString().slice(0, 10);
    const bkt = Math.floor((m.ts + tzSec) / 900);
    const key = `${jstDate}:${bkt}`;
    const entry = grouped.get(key) ?? { jstDate, bkt, mins: [] };
    entry.mins.push(m);
    grouped.set(key, entry);
  }
  const entries = Array.from(grouped.values());
  if (entries.length === 0) return [];

  const conds = entries.map(() => "(jst_date = ? AND bkt = ?)").join(" OR ");
  const bindParams: Array<string | number> = [];
  for (const e of entries) {
    bindParams.push(e.jstDate, e.bkt);
  }

  const existingRes = await db
    .prepare(
      `SELECT jst_date, bkt, cnt, sol, b_in, buy, use_w, b_out, sell, last_ts ` +
        `FROM daily_flow_buckets WHERE ${conds}`,
    )
    .bind(...bindParams)
    .all<DailyFlowBucketRow>();

  const existingMap = new Map<string, DailyFlowBucketRow>();
  for (const r of existingRes.results || []) {
    existingMap.set(`${r.jst_date}:${r.bkt}`, r);
  }

  const stmts: D1PreparedStatement[] = [];
  const touchedDatesForPrune = new Set<string>();
  for (const entry of entries) {
    const cur = existingMap.get(`${entry.jstDate}:${entry.bkt}`);
    let cnt = cur?.cnt ?? 0;
    let sol = cur?.sol ?? 0;
    let bIn = cur?.b_in ?? 0;
    let buy = cur?.buy ?? 0;
    let useW = cur?.use_w ?? 0;
    let bOut = cur?.b_out ?? 0;
    let sell = cur?.sell ?? 0;
    let lastTs = cur?.last_ts ?? -1;

    const sorted = [...entry.mins].sort((a, b) => a.ts - b.ts);
    let updated = false;
    for (const m of sorted) {
      if (m.ts <= lastTs) continue;
      updated = true;
      lastTs = m.ts;
      cnt += 1;
      sol += Math.max(0, m.solar_w ?? 0) / 60000;
      if (typeof m.batt_w === "number") {
        if (m.batt_w >= 15) bIn += m.batt_w / 60000;
        else if (m.batt_w <= -15) bOut += -m.batt_w / 60000;
      }
      if (typeof m.grid_w === "number") {
        if (m.grid_w > 0) buy += m.grid_w / 60000;
        else if (m.grid_w < 0) sell += -m.grid_w / 60000;
      }
      useW += Math.max(0, m.load_w ?? 0) / 60000;
    }
    if (!updated) continue;

    if (!cur && entry.bkt % 96 <= 2) {
      touchedDatesForPrune.add(entry.jstDate);
    }

    stmts.push(
      db
        .prepare(UPSERT_FLOW_BUCKET_SQL)
        .bind(entry.jstDate, entry.bkt, cnt, sol, bIn, buy, useW, bOut, sell, lastTs),
    );
  }

  // 日替わり直後のみ7日以上前の古いバケットを削除してテーブルを極小に保つ
  for (const dt of touchedDatesForPrune) {
    const ms = Date.parse(`${dt}T00:00:00Z`);
    if (Number.isFinite(ms)) {
      const cutoff = new Date(ms - 7 * 86400000).toISOString().slice(0, 10);
      stmts.push(
        db.prepare("DELETE FROM daily_flow_buckets WHERE jst_date < ?").bind(cutoff),
      );
    }
  }
  return stmts;
}

async function buildDailyUpsertStmts(
  db: D1Database,
  minutes: ParsedMinuteRow[],
  tzOffsetMin: number,
): Promise<{
  stmts: D1PreparedStatement[];
  flowByDate: Map<
    string,
    { battChgKwh: number; battDischgKwh: number; prevSamples: number }
  >;
}> {
  const flowByDate = new Map<
    string,
    { battChgKwh: number; battDischgKwh: number; prevSamples: number }
  >();
  if (minutes.length === 0) return { stmts: [], flowByDate };
  const tzSec = tzOffsetMin * 60;
  const byDate = new Map<string, ParsedMinuteRow[]>();
  for (const m of minutes) {
    const jstDate = new Date((m.ts + tzSec) * 1000).toISOString().slice(0, 10);
    const list = byDate.get(jstDate) ?? [];
    list.push(m);
    byDate.set(jstDate, list);
  }

  const dates = Array.from(byDate.keys()).sort();
  const placeholders = dates.map(() => "?").join(", ");
  const existingRes = await db
    .prepare(
      `SELECT ${DAILY_COLS.join(", ")} FROM daily_summary WHERE jst_date IN (${placeholders})`,
    )
    .bind(...dates)
    .all<DailySummaryRow>();

  const existingByDate = new Map<string, DailySummaryRow>();
  for (const r of existingRes.results || []) {
    existingByDate.set(r.jst_date, r);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const jstDate of dates) {
    const dayMins = [...(byDate.get(jstDate) ?? [])].sort(
      (a, b) => a.ts - b.ts,
    );
    const cur = existingByDate.get(jstDate);
    let lastTs = cur?.last_ts ?? -1;
    let samples = cur?.samples ?? 0;
    let solarKwh = cur?.solar_kwh ?? 0;
    let sellKwh = cur?.sell_kwh ?? 0;
    let buyKwh = cur?.buy_kwh ?? 0;
    let loadKwh = cur?.load_kwh ?? 0;
    let pv1Kwh = cur?.pv1_kwh ?? 0;
    let pv2Kwh = cur?.pv2_kwh ?? 0;
    let pv3Kwh = cur?.pv3_kwh ?? 0;
    let pv4Kwh = cur?.pv4_kwh ?? 0;
    let battChgKwh = cur?.batt_chg_kwh ?? 0;
    let battDischgKwh = cur?.batt_dischg_kwh ?? 0;
    let prevSlot: number | null =
      lastTs >= 0
        ? Math.floor(
            getLocalMinuteOfDay(lastTs, tzSec) / CHECKPOINT_SLOT_MINUTES,
          ) * CHECKPOINT_SLOT_MINUTES
        : null;
    const slotSnapshots = new Map<
      number,
      {
        solar: number;
        sell: number;
        buy: number;
        load: number;
        pv1: number;
        pv2: number;
        pv3: number;
        pv4: number;
      }
    >();
    let updated = false;

    for (const m of dayMins) {
      if (m.ts <= lastTs) continue;
      updated = true;
      const prevSnap = {
        solar: round4(solarKwh),
        sell: round4(sellKwh),
        buy: round4(buyKwh),
        load: round4(loadKwh),
        pv1: round4(pv1Kwh),
        pv2: round4(pv2Kwh),
        pv3: round4(pv3Kwh),
        pv4: round4(pv4Kwh),
      };
      const curSlot =
        Math.floor(
          getLocalMinuteOfDay(m.ts, tzSec) / CHECKPOINT_SLOT_MINUTES,
        ) * CHECKPOINT_SLOT_MINUTES;
      if (prevSlot !== null && curSlot > prevSlot + CHECKPOINT_SLOT_MINUTES) {
        for (
          let s = prevSlot + CHECKPOINT_SLOT_MINUTES;
          s < curSlot;
          s += CHECKPOINT_SLOT_MINUTES
        ) {
          slotSnapshots.set(s, prevSnap);
        }
      }

      lastTs = m.ts;
      samples += 1;

      if (m.solar_day_kwh !== null && m.solar_day_kwh !== undefined) {
        solarKwh = Math.max(solarKwh, m.solar_day_kwh);
      } else if (m.solar_w && m.solar_w > 0) {
        solarKwh += m.solar_w / 60000;
      }

      if (m.buy_day_kwh !== null && m.buy_day_kwh !== undefined) {
        buyKwh = Math.max(buyKwh, m.buy_day_kwh);
      } else if (m.grid_w && m.grid_w > 0) {
        buyKwh += m.grid_w / 60000;
      }

      if (m.load_day_kwh !== null && m.load_day_kwh !== undefined) {
        loadKwh = Math.max(loadKwh, m.load_day_kwh);
      } else if (m.load_w && m.load_w > 0) {
        loadKwh += m.load_w / 60000;
      }

      if (m.grid_w && m.grid_w < 0) sellKwh += -m.grid_w / 60000;
      if (m.batt_w && m.batt_w <= -15) battChgKwh += -m.batt_w / 60000;
      if (m.batt_w && m.batt_w >= 15) battDischgKwh += m.batt_w / 60000;
      if (m.pv1_p_avg_w && m.pv1_p_avg_w > 0) pv1Kwh += m.pv1_p_avg_w / 60000;
      if (m.pv2_p_avg_w && m.pv2_p_avg_w > 0) pv2Kwh += m.pv2_p_avg_w / 60000;
      if (m.pv3_p_avg_w && m.pv3_p_avg_w > 0) pv3Kwh += m.pv3_p_avg_w / 60000;
      if (m.pv4_p_avg_w && m.pv4_p_avg_w > 0) pv4Kwh += m.pv4_p_avg_w / 60000;

      slotSnapshots.set(curSlot, {
        solar: round4(solarKwh),
        sell: round4(sellKwh),
        buy: round4(buyKwh),
        load: round4(loadKwh),
        pv1: round4(pv1Kwh),
        pv2: round4(pv2Kwh),
        pv3: round4(pv3Kwh),
        pv4: round4(pv4Kwh),
      });
      prevSlot = curSlot;
    }

    flowByDate.set(jstDate, {
      battChgKwh,
      battDischgKwh,
      prevSamples: cur?.samples ?? 0,
    });
    if (!updated) continue;
    stmts.push(
      db
        .prepare(UPSERT_DAILY_SQL)
        .bind(
          jstDate,
          round4(solarKwh),
          round4(sellKwh),
          round4(buyKwh),
          round4(loadKwh),
          round4(pv1Kwh),
          round4(pv2Kwh),
          round4(pv3Kwh),
          round4(pv4Kwh),
          round4(battChgKwh),
          round4(battDischgKwh),
          samples,
          lastTs,
        ),
    );
    for (const [slotMin, snap] of slotSnapshots) {
      stmts.push(
        db
          .prepare(UPSERT_CHECKPOINT_SQL)
          .bind(
            slotMin,
            jstDate,
            snap.solar,
            snap.sell,
            snap.buy,
            snap.load,
            snap.pv1,
            snap.pv2,
            snap.pv3,
            snap.pv4,
          ),
      );
    }
  }
  return { stmts, flowByDate };
}

/**
 * Cron Trigger (毎分) により Workers VPC 経由でゲートウェイから直接データを取得して D1 へ保存する。
 * 無料プラン上限 (50クエリ/実行・CPU 10ms) に収まるよう、1回の取得は最大30件に制限する。
 */
async function handleScheduledIngest(
  env: Env,
  ctx: ExecutionContext,
): Promise<void> {
  if (!env.EP_GATEWAY) {
    console.error("EP_GATEWAY VPC binding is not configured");
    return;
  }

  const cfg = await resolveSiteConfig(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const { maxMinuteTs, maxSnapTs, alertState } = await queryIngestWatermarks(
    env.DB,
  );

  let parsedMinutes: ParsedMinuteRow[] = [];
  let gatewayFetchError: string | null = null;
  try {
    const minutesQuery =
      `/api/minutes?limit=${GATEWAY_MINUTES_LIMIT}` +
      (maxMinuteTs !== null ? `&since=${maxMinuteTs}` : "");
    const rawMinutes = await fetchGatewayJson(
      env.EP_GATEWAY,
      minutesQuery,
      env.GW_TOKEN,
    );
    parsedMinutes = parseGatewayMinutes(rawMinutes, maxMinuteTs, nowSec);
  } catch (err) {
    gatewayFetchError = err instanceof Error ? err.message : String(err);
    console.error("Scheduled /api/minutes fetch failed:", err);
  }

  if (parsedMinutes.length > 0) {
    const weather = await fetchWeather(cfg.latitude, cfg.longitude, 300);
    if (weather) {
      for (const m of parsedMinutes) {
        m.weather_code = weather.code;
        m.outdoor_temp_c = weather.tempC;
      }
    }
  }

  const hasHighDeltaMinute = parsedMinutes.some((m) => {
    if (typeof m.cell_max_mv !== "number" || typeof m.cell_min_mv !== "number") {
      return false;
    }
    const delta = m.cell_max_mv - m.cell_min_mv;
    const isMid =
      typeof m.soc === "number" &&
      m.soc >= BMS_PLATEAU_SOC_MIN &&
      m.soc <= BMS_PLATEAU_SOC_MAX;
    return isMid
      ? delta >= BMS_EVENT_MID_MIN_DELTA_MV
      : delta >= BMS_EVENT_KNEE_MIN_DELTA_MV;
  });

  let snapshot: ParsedGatewaySnapshot | null = null;
  if (
    maxSnapTs === null ||
    nowSec - maxSnapTs >= SNAPSHOT_INTERVAL_SEC - 15 ||
    (hasHighDeltaMinute && nowSec - maxSnapTs >= BMS_SNAPSHOT_ANOMALY_COOLDOWN_SEC)
  ) {
    try {
      const rawLatest = await fetchGatewayJson(
        env.EP_GATEWAY,
        "/api/latest?cells=1",
        env.GW_TOKEN,
      );
      snapshot = parseGatewaySnapshot(rawLatest, maxSnapTs);
    } catch (err) {
      console.error("Scheduled /api/latest fetch failed:", err);
    }
  }

  const tzSec = (cfg.timezoneOffsetMinutes ?? 540) * 60;
  if (parsedMinutes.length > 0 || snapshot) {
    const stmts: D1PreparedStatement[] = [];
    for (const row of parsedMinutes) {
      const values = MINUTE_COLS.map((col) => row[col] ?? null);
      stmts.push(env.DB.prepare(UPSERT_MINUTE_SQL).bind(...values));
    }
    if (snapshot) {
      stmts.push(
        env.DB.prepare(UPSERT_SNAPSHOT_SQL).bind(
          snapshot.ts,
          snapshot.cellsJson,
          snapshot.tempsJson,
          snapshot.pcsTempsJson,
        ),
      );
      const cellHealthStmts = await buildBmsCellStatAndEventStmts(
        env.DB,
        snapshot,
        parsedMinutes,
        tzSec,
        nowSec,
      );
      stmts.push(...cellHealthStmts);
    }
    const { stmts: dailyStmts, flowByDate } = await buildDailyUpsertStmts(
      env.DB,
      parsedMinutes,
      cfg.timezoneOffsetMinutes,
    );
    stmts.push(...dailyStmts);

    if (parsedMinutes.length > 0) {
      const [flowBucketStmts, bmsDailyStmts] = await Promise.all([
        buildDailyFlowBucketStmts(env.DB, parsedMinutes, tzSec),
        buildBmsDailyHealthStmts(
          env.DB,
          parsedMinutes,
          flowByDate,
          cfg.batteryCapacityKwh,
          tzSec,
          nowSec,
        ),
      ]);
      stmts.push(...flowBucketStmts, ...bmsDailyStmts);
    }

    await execBatched(env.DB, stmts);

    // 通常の毎分取り込みではこの後の writeDashboardToR2 -> buildDashboard で既にロード済みの行を使って
    // syncMissingPvHealthDaily が走るため、ここでの重複フルクエリはスキップする
    if (!env.R2) {
      const todayJst = new Date((nowSec + tzSec) * 1000).toISOString().slice(0, 10);
      await syncMissingPvHealthDaily(env.DB, cfg, todayJst, nowSec, null);
    }

    if (parsedMinutes.length > 0 || dailyStmts.length > 0) {
      const siteOrigin = (env.SOLAR_SITE_ORIGIN || "").trim();
      if (siteOrigin) {
        purgeDashboardCache(siteOrigin, ctx);
      }
    }
  }

  let latestMinuteTs = maxMinuteTs;
  for (const row of parsedMinutes) {
    if (latestMinuteTs === null || row.ts > latestMinuteTs) {
      latestMinuteTs = row.ts;
    }
  }

  try {
    await syncPreheatEventsAndDump(
      env,
      parsedMinutes,
      snapshot,
      nowSec,
      cfg.timezoneOffsetMinutes,
    );
  } catch (err) {
    console.error("Failed to sync preheat events:", err);
  }

  await evaluateGatewayAlert(
    env,
    latestMinuteTs,
    alertState,
    nowSec,
    cfg.timezoneOffsetMinutes,
    gatewayFetchError,
  );

  if (env.R2) {
    let shouldPublishR2 = parsedMinutes.length > 0 || Boolean(snapshot);
    if (!shouldPublishR2) {
      try {
        shouldPublishR2 = (await env.R2.head(DASHBOARD_R2_KEY)) === null;
      } catch (err) {
        console.error("Failed to check R2 dashboard snapshot:", err);
      }
    }
    if (shouldPublishR2) {
      try {
        await writeDashboardToR2(env);
      } catch (err) {
        console.error("Failed to write dashboard.json to R2:", err);
      }
    }
  }
}

const PREHEAT_EPISODE_GAP_SEC = 240;

interface PreheatSampleRow {
  ts: number;
  solar_w: number | null;
  grid_w: number | null;
  load_w: number | null;
  batt_w: number | null;
  soc: number | null;
  mode: number | null;
  temp_min_c: number | null;
  temp_max_c: number | null;
  outdoor_temp_c: number | null;
}

interface ExistingPreheatRow {
  start_ts: number;
  end_ts: number;
  pcs_temp_min_c: number | null;
  reg_dump_json: string | null;
  reg_captured_at: number | null;
}

function hasPreheatPowerSignature(
  m: PreheatSampleRow,
  tzOffsetMinutes: number,
): boolean {
  if (
    m.solar_w === null ||
    m.grid_w === null ||
    m.load_w === null ||
    m.batt_w === null ||
    m.mode === null
  ) {
    return false;
  }
  const d = new Date((m.ts + tzOffsetMinutes * 60) * 1000);
  const minOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  const inWindow =
    m.mode === 1
      ? minOfDay >= 4 * 60 + 55 && minOfDay <= 7 * 60 + 5
      : m.mode === 2 || m.mode === 3
        ? minOfDay >= 20 * 60 || minOfDay <= 8 * 60
        : false;
  if (!inWindow) return false;
  if (m.solar_w >= 50) return false;
  const excessW = m.grid_w - m.load_w;
  if (excessW < 300 || excessW > 850) return false;
  if (m.batt_w <= -600 || m.batt_w > 100) return false;
  const extraW = m.solar_w + m.grid_w + m.batt_w - m.load_w;
  return extraW >= 150 && extraW <= 700;
}

function isColdPreheatTrigger(
  m: PreheatSampleRow,
  pcsTempMin: number | null,
): boolean {
  return (
    (m.temp_min_c !== null && m.temp_min_c <= 4) ||
    (pcsTempMin !== null && pcsTempMin <= 1) ||
    (m.outdoor_temp_c !== null && m.outdoor_temp_c <= 1.5)
  );
}

async function capturePreheatRegDump(
  env: Env,
  nowSec: number,
  pcsTempsC: number[],
): Promise<string | null> {
  if (!env.EP_GATEWAY) return null;
  const blocks: PreheatRegBlockDump[] = [];
  for (const blk of PREHEAT_REG_BLOCKS) {
    try {
      const raw = (await fetchGatewayJson(
        env.EP_GATEWAY,
        `/api/regs?addr=${blk.addrHex}&count=${blk.count}`,
        env.GW_TOKEN,
      )) as { values?: unknown } | null;
      if (raw && Array.isArray(raw.values)) {
        const values = raw.values
          .map((v) => toInt(v))
          .filter((v): v is number => v !== null);
        if (values.length > 0) {
          blocks.push({ addrHex: blk.addrHex, addr: blk.addr, values });
        }
      }
    } catch (err) {
      console.error(`Failed to read reg block ${blk.addrHex}:`, err);
    }
  }
  if (blocks.length === 0) return null;
  const diffs = computePreheatRegDiffs(blocks);
  return JSON.stringify({
    capturedAt: nowSec,
    pcsTempsC: pcsTempsC.length > 0 ? pcsTempsC : undefined,
    blocks,
    diffs,
  });
}

async function syncPreheatEventsAndDump(
  env: Env,
  parsedMinutes: ParsedMinuteRow[],
  snapshot: ParsedGatewaySnapshot | null,
  nowSec: number,
  tzOffsetMinutes: number,
): Promise<void> {
  if (parsedMinutes.length === 0) return;
  const incomingCandidates = parsedMinutes.filter((r) =>
    hasPreheatPowerSignature(r as unknown as PreheatSampleRow, tzOffsetMinutes),
  );
  if (incomingCandidates.length === 0) return;

  const minInTs = incomingCandidates[0].ts;
  const maxInTs = incomingCandidates[incomingCandidates.length - 1].ts;
  const livePcsTemps = snapshot?.pcsTemps ?? [];
  const livePcsMin =
    livePcsTemps.length > 0 ? Math.min(...livePcsTemps) : null;

  const activeRes = await env.DB.prepare(
    "SELECT start_ts, end_ts, pcs_temp_min_c, reg_dump_json, reg_captured_at FROM bms_preheat_events ORDER BY start_ts DESC LIMIT 1",
  ).first<ExistingPreheatRow>();

  const queryStart =
    activeRes && minInTs - activeRes.end_ts <= PREHEAT_EPISODE_GAP_SEC
      ? Math.min(activeRes.start_ts, minInTs - PREHEAT_EPISODE_GAP_SEC)
      : minInTs - PREHEAT_EPISODE_GAP_SEC;

  const winRes = await env.DB.prepare(
    "SELECT ts, solar_w, grid_w, load_w, batt_w, soc, mode, temp_min_c, temp_max_c, outdoor_temp_c FROM minute_samples WHERE ts BETWEEN ? AND ? ORDER BY ts ASC",
  )
    .bind(queryStart, maxInTs)
    .all<PreheatSampleRow>();

  const rows = (winRes.results || []).filter((r) =>
    hasPreheatPowerSignature(r, tzOffsetMinutes),
  );
  if (rows.length === 0) return;

  const clusters: PreheatSampleRow[][] = [];
  for (const row of rows) {
    const cur = clusters[clusters.length - 1];
    if (!cur || row.ts - cur[cur.length - 1].ts > PREHEAT_EPISODE_GAP_SEC) {
      clusters.push([row]);
    } else {
      cur.push(row);
    }
  }

  for (const cluster of clusters) {
    const matchesActive =
      Boolean(activeRes) &&
      activeRes!.start_ts <= cluster[cluster.length - 1].ts &&
      cluster[0].ts <= activeRes!.end_ts + PREHEAT_EPISODE_GAP_SEC;
    if (!matchesActive && cluster.length < 2) continue;

    if (!matchesActive) {
      const anyCold = cluster.some((m) =>
        isColdPreheatTrigger(
          m,
          snapshot && Math.abs(m.ts - snapshot.ts) <= 240 ? livePcsMin : null,
        ),
      );
      if (!anyCold) continue;
    }

    const startTs = matchesActive
      ? Math.min(activeRes!.start_ts, cluster[0].ts)
      : cluster[0].ts;
    const endTs = Math.max(
      matchesActive ? activeRes!.end_ts : 0,
      cluster[cluster.length - 1].ts,
    );
    const jstDate = new Date((startTs + tzOffsetMinutes * 60) * 1000)
      .toISOString()
      .slice(0, 10);

    let sumExcess = 0;
    let sumExtra = 0;
    let peakExtra = 0;
    let tempMin: number | null = null;
    let tempMax: number | null = null;
    let outSum = 0;
    let outCnt = 0;
    for (const m of cluster) {
      const excessW = (m.grid_w ?? 0) - (m.load_w ?? 0);
      const extraW =
        (m.solar_w ?? 0) + (m.grid_w ?? 0) + (m.batt_w ?? 0) - (m.load_w ?? 0);
      sumExcess += excessW;
      sumExtra += extraW;
      if (extraW > peakExtra) peakExtra = Math.round(extraW);
      if (m.temp_min_c !== null && (tempMin === null || m.temp_min_c < tempMin)) {
        tempMin = m.temp_min_c;
      }
      if (m.temp_max_c !== null && (tempMax === null || m.temp_max_c > tempMax)) {
        tempMax = m.temp_max_c;
      }
      if (m.outdoor_temp_c !== null) {
        outSum += m.outdoor_temp_c;
        outCnt++;
      }
    }

    const avgExcessW = Math.round((sumExcess / cluster.length) * 10) / 10;
    const avgExtraW = Math.round((sumExtra / cluster.length) * 10) / 10;
    const durationMin = Math.max(cluster.length, Math.round((endTs - startTs) / 60) + 1);
    const outdoorTempC =
      outCnt > 0 ? Math.round((outSum / outCnt) * 10) / 10 : null;
    const startSoc = cluster[0].soc;
    const endSoc = cluster[cluster.length - 1].soc;
    const mode = cluster[0].mode;
    const pcsTempMinC =
      snapshot && endTs >= snapshot.ts - 240 ? livePcsMin : null;

    let regDumpJson = matchesActive ? activeRes!.reg_dump_json : null;
    let regCapturedAt = matchesActive ? activeRes!.reg_captured_at : null;
    if (!regDumpJson && durationMin >= 2 && endTs >= nowSec - 300) {
      regDumpJson = await capturePreheatRegDump(env, nowSec, livePcsTemps);
      if (regDumpJson) regCapturedAt = nowSec;
    }

    const tempNote =
      tempMin !== null && tempMax !== null
        ? `電池温度 ${tempMin}→${tempMax}°C`
        : "低温充電準備作動";
    const note = regDumpJson ? `${tempNote}（レジスタ取得済）` : tempNote;

    await env.DB.prepare(
      `INSERT INTO bms_preheat_events (
        start_ts, end_ts, jst_date, mode, duration_min,
        avg_excess_w, avg_extra_w, peak_extra_w,
        temp_min_c, temp_max_c, pcs_temp_min_c, outdoor_temp_c,
        start_soc, end_soc, reg_dump_json, reg_captured_at, note, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(start_ts) DO UPDATE SET
        end_ts = MAX(bms_preheat_events.end_ts, excluded.end_ts),
        duration_min = MAX(bms_preheat_events.duration_min, excluded.duration_min),
        avg_excess_w = excluded.avg_excess_w,
        avg_extra_w = excluded.avg_extra_w,
        peak_extra_w = MAX(bms_preheat_events.peak_extra_w, excluded.peak_extra_w),
        temp_min_c = COALESCE(MIN(bms_preheat_events.temp_min_c, excluded.temp_min_c), bms_preheat_events.temp_min_c, excluded.temp_min_c),
        temp_max_c = COALESCE(MAX(bms_preheat_events.temp_max_c, excluded.temp_max_c), bms_preheat_events.temp_max_c, excluded.temp_max_c),
        pcs_temp_min_c = COALESCE(MIN(bms_preheat_events.pcs_temp_min_c, excluded.pcs_temp_min_c), bms_preheat_events.pcs_temp_min_c, excluded.pcs_temp_min_c),
        outdoor_temp_c = COALESCE(excluded.outdoor_temp_c, bms_preheat_events.outdoor_temp_c),
        end_soc = COALESCE(excluded.end_soc, bms_preheat_events.end_soc),
        reg_dump_json = COALESCE(bms_preheat_events.reg_dump_json, excluded.reg_dump_json),
        reg_captured_at = COALESCE(bms_preheat_events.reg_captured_at, excluded.reg_captured_at),
        note = excluded.note,
        updated_at = excluded.updated_at`,
    )
      .bind(
        startTs,
        endTs,
        jstDate,
        mode,
        durationMin,
        avgExcessW,
        avgExtraW,
        peakExtra,
        tempMin,
        tempMax,
        pcsTempMinC,
        outdoorTempC,
        startSoc,
        endSoc,
        regDumpJson,
        regCapturedAt,
        note,
        nowSec,
      )
      .run();
  }
}

function parseEmailList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s;]+/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s));
}

function formatLocalDateTime(epochSec: number, tzOffsetMinutes: number): string {
  const d = new Date((epochSec + tzOffsetMinutes * 60) * 1000);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  const label = tzOffsetMinutes === 540 ? "JST" : `UTC${tzOffsetMinutes >= 0 ? "+" : ""}${tzOffsetMinutes / 60}`;
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} ${label}`;
}

function formatDurationJa(totalSec: number): string {
  const sec = Math.max(0, Math.round(totalSec));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}日`);
  if (hours > 0) parts.push(`${hours}時間`);
  parts.push(`${mins}分`);
  return parts.join("");
}

async function saveAlertState(
  db: D1Database,
  state: Omit<AlertStateRow, "id">,
): Promise<void> {
  await db
    .prepare(UPSERT_ALERT_STATE_SQL)
    .bind(
      ALERT_GATEWAY_ID,
      state.status,
      state.offline_since_ts,
      state.notified_at,
      state.recovered_at,
      state.last_sample_ts,
      state.last_error,
      state.updated_at,
    )
    .run();
}

async function sendAlertEmail(
  binding: SendEmail,
  fromAddr: string,
  toList: string[],
  subject: string,
  text: string,
): Promise<void> {
  for (const toAddr of toList) {
    await binding.send({
      from: { email: fromAddr, name: "EP VIEW" },
      to: toAddr,
      subject,
      text,
    });
  }
}

/**
 * minute_samples の最終更新時刻を監視し、しきい値時間(既定60分)以上の停止検知・復旧時に
 * 1回ずつ Email Routing (send_email バインディング) で通知メールを送る。
 */
async function evaluateGatewayAlert(
  env: Env,
  latestMinuteTs: number | null,
  alertState: AlertStateRow | null,
  nowSec: number,
  tzOffsetMinutes: number,
  gatewayFetchError: string | null,
): Promise<void> {
  if (latestMinuteTs === null) return;

  const offlineMinutes = Math.max(
    1,
    Math.round(
      parsePositiveNumber(
        env.ALERT_OFFLINE_MINUTES,
        DEFAULT_ALERT_OFFLINE_MINUTES,
      ),
    ),
  );
  const offlineThresholdSec = offlineMinutes * 60;
  const staleSec = Math.max(0, nowSec - latestMinuteTs);
  const siteOrigin =
    (env.SOLAR_SITE_ORIGIN || "https://solar.yusukesakai.com").trim() ||
    "https://solar.yusukesakai.com";
  const fromAddr =
    (env.ALERT_EMAIL_FROM || DEFAULT_ALERT_EMAIL_FROM).trim() ||
    DEFAULT_ALERT_EMAIL_FROM;
  const toList = parseEmailList(env.ALERT_EMAIL_TO);

  if (staleSec >= offlineThresholdSec) {
    if (alertState?.status === "offline" && alertState.notified_at !== null) {
      return;
    }
    if (!env.EMAIL || toList.length === 0) {
      return;
    }
    if (
      alertState?.last_error &&
      nowSec - alertState.updated_at < ALERT_SEND_ERROR_RETRY_SEC
    ) {
      return;
    }

    const subject = `[EP VIEW] ESP32-S3 ゲートウェイが${formatDurationJa(staleSec)}オフラインです`;
    const text = [
      "EP VIEW 監視アラート（オフライン検知）",
      "",
      `ESP32-S3 ゲートウェイ (epcube-gw) からのデータ更新が ${offlineMinutes}分 以上停止しています。`,
      "",
      `- 最終データ時刻: ${formatLocalDateTime(latestMinuteTs, tzOffsetMinutes)}`,
      `- 現在の経過時間: ${formatDurationJa(staleSec)}`,
      `- 検知時刻: ${formatLocalDateTime(nowSec, tzOffsetMinutes)}`,
      `- 直近の通信状態: ${gatewayFetchError || "応答あり・新規1分データなし"}`,
      "",
      "確認ポイント:",
      "1. 自宅サーバの cloudflared.service が稼働しているか",
      "2. ATOMS3 Lite (192.168.0.36) の電源・Wi-Fi 接続",
      "3. EP CUBE 本体との BLE 接続状態",
      "",
      `ダッシュボード: ${siteOrigin}`,
    ].join("\n");

    try {
      await sendAlertEmail(env.EMAIL, fromAddr, toList, subject, text);
      await saveAlertState(env.DB, {
        status: "offline",
        offline_since_ts: latestMinuteTs,
        notified_at: nowSec,
        recovered_at: alertState?.recovered_at ?? null,
        last_sample_ts: latestMinuteTs,
        last_error: null,
        updated_at: nowSec,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Failed to send offline alert email:", err);
      await saveAlertState(env.DB, {
        status: alertState?.status ?? "online",
        offline_since_ts: alertState?.offline_since_ts ?? latestMinuteTs,
        notified_at: alertState?.notified_at ?? null,
        recovered_at: alertState?.recovered_at ?? null,
        last_sample_ts: latestMinuteTs,
        last_error: msg.slice(0, 500),
        updated_at: nowSec,
      });
    }
    return;
  }

  // 正常範囲内に復帰した場合
  if (!alertState) return;
  if (alertState.status === "online") {
    if (alertState.last_error) {
      await saveAlertState(env.DB, {
        status: "online",
        offline_since_ts: null,
        notified_at: null,
        recovered_at: alertState.recovered_at,
        last_sample_ts: latestMinuteTs,
        last_error: null,
        updated_at: nowSec,
      });
    }
    return;
  }

  // status === "offline" -> 復旧
  if (alertState.notified_at !== null && env.EMAIL && toList.length > 0) {
    if (
      alertState.last_error &&
      nowSec - alertState.updated_at < ALERT_SEND_ERROR_RETRY_SEC
    ) {
      return;
    }

    const offlineBaseTs = alertState.offline_since_ts ?? alertState.notified_at;
    const outageSec = Math.max(0, nowSec - offlineBaseTs);
    const subject = "[EP VIEW] ESP32-S3 ゲートウェイが復旧しました";
    const text = [
      "EP VIEW 監視アラート（復旧通知）",
      "",
      "ESP32-S3 ゲートウェイ (epcube-gw) からのデータ受信が再開されました。",
      "",
      `- 最新データ時刻: ${formatLocalDateTime(latestMinuteTs, tzOffsetMinutes)}`,
      `- 復旧検知時刻: ${formatLocalDateTime(nowSec, tzOffsetMinutes)}`,
      `- 停止の継続時間 (目安): ${formatDurationJa(outageSec)}`,
      "",
      `ダッシュボード: ${siteOrigin}`,
    ].join("\n");

    try {
      await sendAlertEmail(env.EMAIL, fromAddr, toList, subject, text);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Failed to send recovery alert email:", err);
      await saveAlertState(env.DB, {
        status: "offline",
        offline_since_ts: alertState.offline_since_ts,
        notified_at: alertState.notified_at,
        recovered_at: alertState.recovered_at,
        last_sample_ts: latestMinuteTs,
        last_error: msg.slice(0, 500),
        updated_at: nowSec,
      });
      return;
    }
  }

  await saveAlertState(env.DB, {
    status: "online",
    offline_since_ts: null,
    notified_at: null,
    recovered_at: nowSec,
    last_sample_ts: latestMinuteTs,
    last_error: null,
    updated_at: nowSec,
  });
}

/**
 * ダッシュボード用 JSON スナップショットを R2 (r2.yusukesakai.com/dashboard.json) へ書き出す
 */
async function writeDashboardToR2(
  env: Env,
  prebuilt?: { body: Record<string, unknown>; ttlSec: number },
): Promise<void> {
  if (!env.R2) return;
  const { body, ttlSec } = prebuilt ?? (await buildDashboard(env));
  await env.R2.put(DASHBOARD_R2_KEY, JSON.stringify(body), {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: `public, max-age=${ttlSec}`,
    },
  });
}

/**
 * /api/dashboard を Cache API で短時間キャッシュする。
 * データ更新は毎分1回なので、閲覧者やタブの数に関係なく D1 へのアクセスは最大で約1分に1回になる。
 */
async function handleDashboardCached(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const cacheKey = new Request(`${url.origin}/api/dashboard`, { method: "GET" });
  // Cache API は独自ドメインでのみ有効 (workers.dev やローカル開発では素通りする)
  const cache = (globalThis as unknown as { caches?: { default?: Cache } }).caches
    ?.default;

  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) {
      const resp = new Response(hit.body, hit);
      resp.headers.set("cache-control", "no-store");
      resp.headers.set("x-dashboard-cache", "HIT");
      return resp;
    }
  }

  const { body, ttlSec } = await buildDashboard(env);
  if (env.R2) {
    ctx.waitUntil(
      writeDashboardToR2(env, { body, ttlSec }).catch((err) => {
        console.error("Failed to backfill dashboard.json to R2:", err);
      }),
    );
  }
  const json = JSON.stringify(body);
  if (cache) {
    // Cache API に保存するコピーには max-age を設定し、確実にエッジで ttlSec 秒保持させる
    const cacheResp = new Response(json, {
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": `public, max-age=${ttlSec}`,
      },
    });
    ctx.waitUntil(cache.put(cacheKey, cacheResp));
  }
  return new Response(json, {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-dashboard-cache": "MISS",
    },
  });
}

async function queryDashboardRows(env: Env) {
  const tempSinceTs = Math.floor(Date.now() / 1000) - 86400;
  const stmts = [
    env.DB.prepare("SELECT * FROM minute_samples ORDER BY ts DESC LIMIT 1"),
    env.DB.prepare("SELECT * FROM bms_snapshots ORDER BY ts DESC LIMIT 1"),
    env.DB.prepare(
      "SELECT jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh, pv1_kwh, pv2_kwh, pv3_kwh, pv4_kwh, batt_chg_kwh, batt_dischg_kwh, samples FROM daily_summary",
    ),
    env.DB.prepare(
      "SELECT jst_date, pv1_exp_kwh, pv2_exp_kwh, pv3_exp_kwh, pv4_exp_kwh, ghi_kwh_m2, avg_day_temp_c FROM pv_health_daily",
    ),
    env.DB.prepare(
      "SELECT jst_date, cap_kwh, soh_pct, implied_cap_kwh, delta_mv_avg, delta_mv_mid_avg, delta_mv_max, delta_mv_max_soc, temp_min_c, temp_max_c, chg_kwh, dischg_kwh FROM bms_daily_health ORDER BY jst_date ASC",
    ),
    env.DB.prepare(
      "SELECT cell_idx, sample_count, mid_dev_sum_mv, mid_count, knee_dev_sum_mv, knee_count, bias_sum_mv, max_hit_count, min_hit_count, peak_diff_mv, peak_mv, peak_soc, peak_batt_w, peak_ts FROM bms_cell_stats ORDER BY cell_idx ASC",
    ),
    env.DB.prepare(
      "SELECT bucket_key, ts, jst_date, band, delta_mv, soc, batt_w, temp_avg_c, max_cell, max_mv, min_cell, min_mv, median_mv, outliers_json FROM bms_cell_events ORDER BY ts DESC LIMIT 25",
    ),
    env.DB.prepare(
      "SELECT bucket_key, ts, jst_date, band, delta_mv, soc, batt_w, temp_avg_c, max_cell, max_mv, min_cell, min_mv, median_mv, outliers_json FROM bms_cell_events ORDER BY delta_mv DESC, ts DESC LIMIT 5",
    ),
    env.DB.prepare("SELECT COUNT(*) AS cnt FROM bms_cell_events"),
    env.DB.prepare(
      "SELECT s.ts, s.temps_json, s.pcs_temps_json, COALESCE(m0.outdoor_temp_c, m1.outdoor_temp_c, m2.outdoor_temp_c) AS outdoor_temp_c FROM bms_snapshots s LEFT JOIN minute_samples m0 ON m0.ts = s.ts LEFT JOIN minute_samples m1 ON m1.ts = s.ts - 60 LEFT JOIN minute_samples m2 ON m2.ts = s.ts + 60 WHERE s.ts >= ? AND s.temps_json IS NOT NULL ORDER BY s.ts ASC",
    ).bind(tempSinceTs),
    env.DB.prepare(
      "SELECT start_ts, end_ts, jst_date, mode, duration_min, avg_excess_w, avg_extra_w, peak_extra_w, temp_min_c, temp_max_c, pcs_temp_min_c, outdoor_temp_c, start_soc, end_soc, reg_dump_json, reg_captured_at, note FROM bms_preheat_events ORDER BY start_ts DESC LIMIT 20",
    ),
  ];
  try {
    return await env.DB.batch<Record<string, unknown>>(stmts);
  } catch (err) {
    // 初回デプロイ直後など新規テーブル未作成時のみスキーマ初期化して再試行する
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureSchema(env.DB);
      return await env.DB.batch<Record<string, unknown>>(stmts);
    }
    throw err;
  }
}

async function buildDashboard(
  env: Env,
): Promise<{ body: Record<string, unknown>; ttlSec: number }> {
  const cfg = await resolveSiteConfig(env);
  const tzSec = (cfg.timezoneOffsetMinutes ?? 540) * 60;
  const nowSec = Math.floor(Date.now() / 1000);

  // D1 の読み取りは「最新1分値1行」「最新BMS 1行」「日別サマリー」「POA期待発電量」「蓄電池劣化履歴」だけ
  const [
    latestResult,
    snapResult,
    dailyResult,
    healthResult,
    bmsDailyResult,
    bmsCellStatsResult,
    bmsRecentEventsResult,
    bmsPeakEventsResult,
    bmsEventCountResult,
    bmsTempHistoryResult,
    bmsPreheatResult,
  ] = await queryDashboardRows(env);
  const latest =
    (latestResult.results?.[0] as Record<string, number | null> | undefined) ??
    null;
  const latestSnap =
    (snapResult.results?.[0] as
      | {
          ts: number;
          cells_json: string | null;
          temps_json: string | null;
          pcs_temps_json: string | null;
        }
      | undefined) ?? null;
  const dailyRows = (dailyResult.results || []) as unknown as DailySummaryRow[];
  let healthRows = (healthResult?.results ||
    []) as unknown as PvHealthDailyExpected[];

  const refTs =
    typeof latest?.ts === "number" ? latest.ts : Math.floor(Date.now() / 1000);
  const gatewayOnline = Boolean(
    latest &&
      typeof latest.ts === "number" &&
      nowSec - latest.ts <= GATEWAY_ONLINE_MAX_AGE_SEC,
  );

  const jstDate = new Date((refTs + tzSec) * 1000);
  const jstYear = jstDate.getUTCFullYear();
  const todayJst = jstDate.toISOString().slice(0, 10);
  const round2 = (v: number) => Math.round(v * 100) / 100;

  // 当日の売電電力量 / 蓄電池充放電電力量 (kWh) と PV1〜4別の1日発電量 (kWh/d)
  const today = dailyRows.find((d) => d.jst_date === todayJst);
  const sellDayKwhFromSeries = round2(Math.max(0, today?.sell_kwh ?? 0));
  const todayBatteryChgKwh = round2(Math.max(0, today?.batt_chg_kwh ?? 0));
  const todayBatteryDischgKwh = round2(Math.max(0, today?.batt_dischg_kwh ?? 0));
  const pvDayKwh = {
    pv1: round2(Math.max(0, today?.pv1_kwh ?? 0)),
    pv2: round2(Math.max(0, today?.pv2_kwh ?? 0)),
    pv3: round2(Math.max(0, today?.pv3_kwh ?? 0)),
    pv4: round2(Math.max(0, today?.pv4_kwh ?? 0)),
  };

  // 直近1年間 (365日・12か月分) の月別実績合計電力量 (横軸は JAN〜DEC 固定順) と、
  // 年別・月別の実績発電量 (kWh)、および全期間の投資回収実績
  const monthlyActualKwh: Record<number, number> = {};
  const monthlyActualByYear: Record<number, Record<number, number>> = {
    [jstYear]: {},
  };
  const pvByYearMonthAcc: Record<
    number,
    Record<
      number,
      { pv1: number; pv2: number; pv3: number; pv4: number; pvDays: number }
    >
  > = {
    [jstYear]: {},
  };
  const rollingMonths: Array<{ month: number; ym: string; label: string }> = [];
  const rollingMap = new Map<
    string,
    {
      solar: number;
      use: number;
      buy: number;
      sell: number;
      days: number;
    }
  >();
  const MONTH_LABELS = [
    "JAN",
    "FEB",
    "MAR",
    "APR",
    "MAY",
    "JUN",
    "JUL",
    "AUG",
    "SEP",
    "OCT",
    "NOV",
    "DEC",
  ];
  const refDayStartSec = Math.floor((refTs + tzSec) / 86400) * 86400;
  const cutoffDate365 = new Date((refDayStartSec - 364 * 86400) * 1000)
    .toISOString()
    .slice(0, 10);
  const jstMonth = jstDate.getUTCMonth() + 1;
  for (let offset = 11; offset >= 0; offset--) {
    const totalMonths = jstYear * 12 + (jstMonth - 1) - offset;
    const y = Math.floor(totalMonths / 12);
    const m = (totalMonths % 12) + 1;
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    rollingMonths.push({ month: m, ym, label: MONTH_LABELS[m - 1] });
    rollingMap.set(ym, {
      solar: 0,
      use: 0,
      buy: 0,
      sell: 0,
      days: 0,
    });
  }
  rollingMonths.sort((a, b) => a.month - b.month);

  let totalSolarKwh = 0;
  let totalSellKwh = 0;
  let totalBuyKwh = 0;
  let totalSelfKwh = 0;
  let totalSellYen = 0;
  let totalBenefitYen = 0;
  let activeDays = 0;
  let firstDate: string | null = null;
  const monthAcc: Record<
    string,
    {
      solarKwh: number;
      sellKwh: number;
      buyKwh: number;
      selfKwh: number;
      sellYen: number;
      days: number;
    }
  > = {};
  const dailyByDate = new Map<string, DailySummaryRow>();
  const byYearMonth: Record<
    string,
    {
      solarKwh: number;
      sellKwh: number;
      buyKwh: number;
      selfKwh: number;
      sellYen: number;
      benefitYen: number;
      days: number;
    }
  > = {};

  const sellStartYm = cfg.sellStartDate.slice(0, 7);
  for (const d of dailyRows) {
    if (!d.jst_date) continue;
    dailyByDate.set(d.jst_date, d);
    const ym = d.jst_date.slice(0, 7);
    const sKwh = Math.max(0, d.solar_kwh ?? 0);
    const eKwh = Math.max(0, d.sell_kwh ?? 0);
    const bKwh = Math.max(0, d.buy_kwh ?? 0);
    const lKwh = Math.max(0, d.load_kwh ?? 0);

    const rowYear = Number(d.jst_date.slice(0, 4));
    const rowMonth = Number(d.jst_date.slice(5, 7));
    if (rowYear > 0 && rowMonth >= 1 && rowMonth <= 12) {
      if (!monthlyActualByYear[rowYear]) {
        monthlyActualByYear[rowYear] = {};
      }
      monthlyActualByYear[rowYear][rowMonth] =
        (monthlyActualByYear[rowYear][rowMonth] ?? 0) + sKwh;
      if (rowYear === jstYear) {
        monthlyActualKwh[rowMonth] = (monthlyActualKwh[rowMonth] ?? 0) + sKwh;
      }
      if (
        d.pv1_kwh !== null &&
        d.pv2_kwh !== null &&
        d.pv3_kwh !== null &&
        d.pv4_kwh !== null
      ) {
        if (!pvByYearMonthAcc[rowYear]) {
          pvByYearMonthAcc[rowYear] = {};
        }
        const pvBucket = pvByYearMonthAcc[rowYear][rowMonth] ?? {
          pv1: 0,
          pv2: 0,
          pv3: 0,
          pv4: 0,
          pvDays: 0,
        };
        pvBucket.pv1 += Math.max(0, d.pv1_kwh);
        pvBucket.pv2 += Math.max(0, d.pv2_kwh);
        pvBucket.pv3 += Math.max(0, d.pv3_kwh);
        pvBucket.pv4 += Math.max(0, d.pv4_kwh);
        pvBucket.pvDays += 1;
        pvByYearMonthAcc[rowYear][rowMonth] = pvBucket;
      }
    }

    if (d.jst_date >= cutoffDate365 && d.jst_date <= todayJst) {
      const bucket = rollingMap.get(ym);
      if (bucket) {
        bucket.solar += sKwh;
        bucket.use += lKwh;
        bucket.buy += bKwh;
        bucket.sell += eKwh;
        bucket.days += 1;
      }
    }

    const selfKwh = Math.max(0, sKwh - eKwh);
    let sellPriceForDay = 0;
    if (d.jst_date >= cfg.sellStartDate) {
      const opYear = getOperationYearForYm(sellStartYm, ym);
      sellPriceForDay = getSellPriceForYear(
        cfg.sellPriceSchedule,
        opYear,
        cfg.sellPriceYenPerKwh,
      );
    }
    totalSolarKwh += sKwh;
    totalSellKwh += eKwh;
    totalBuyKwh += bKwh;
    totalSelfKwh += selfKwh;
    activeDays += 1;
    if (!firstDate || d.jst_date < firstDate) firstDate = d.jst_date;
    const cur = monthAcc[ym] || {
      solarKwh: 0,
      sellKwh: 0,
      buyKwh: 0,
      selfKwh: 0,
      sellYen: 0,
      days: 0,
    };
    cur.solarKwh += sKwh;
    cur.sellKwh += eKwh;
    cur.buyKwh += bKwh;
    cur.selfKwh += selfKwh;
    cur.sellYen += eKwh * sellPriceForDay;
    cur.days += 1;
    monthAcc[ym] = cur;
  }

  // 月別の累計 kWh (買電量 〜 買電量 + 自家消費量) を基準に契約切替(2027/10〜)含め回収額を算出
  for (const [ym, acc] of Object.entries(monthAcc)) {
    const ymYear = Number(ym.slice(0, 4)) || 2026;
    const ymMonth = Number(ym.slice(5, 7)) || 1;
    const daysInYm = new Date(Date.UTC(ymYear, ymMonth, 0)).getUTCDate() || 30;
    const monthFrac = Math.min(1, acc.days / daysInYm);
    const selfBenefit = calcMonthlyBillSavingYen(
      acc.buyKwh,
      acc.selfKwh,
      ym,
      cfg.buyTariff,
      monthFrac,
    );
    const monthBenefit = selfBenefit + acc.sellYen;
    totalSellYen += acc.sellYen;
    totalBenefitYen += monthBenefit;
    byYearMonth[ym] = {
      solarKwh: round2(acc.solarKwh),
      sellKwh: round2(acc.sellKwh),
      buyKwh: round2(acc.buyKwh),
      selfKwh: round2(acc.selfKwh),
      sellYen: Math.round(acc.sellYen),
      benefitYen: Math.round(monthBenefit),
      days: acc.days,
    };
  }
  for (const m of Object.keys(monthlyActualKwh)) {
    const k = Number(m);
    monthlyActualKwh[k] = round2(monthlyActualKwh[k]);
  }
  for (const yrKey of Object.keys(monthlyActualByYear)) {
    const yrMap = monthlyActualByYear[Number(yrKey)];
    if (!yrMap) continue;
    for (const mKey of Object.keys(yrMap)) {
      const m = Number(mKey);
      yrMap[m] = round2(yrMap[m]);
    }
  }

  /**
   * 各月の PV1〜PV4 合計値を月別実績トータル (solar_kwh 合計) と厳密一致させるため、
   * 比率を維持したまま小数2桁 (0.01 kWh 単位) で最大剰余配分する
   */
  const allocatePvCentsToTotal = (
    raw: [number, number, number, number],
    targetKwh: number,
  ): [number, number, number, number] => {
    const targetCents = Math.max(0, Math.round(targetKwh * 100));
    const sum = raw[0] + raw[1] + raw[2] + raw[3];
    if (targetCents === 0 || sum <= 0) {
      return [round2(raw[0]), round2(raw[1]), round2(raw[2]), round2(raw[3])];
    }
    const floats = raw.map((v) => (Math.max(0, v) / sum) * targetCents);
    const ints = floats.map((f) => Math.floor(f));
    const rem = targetCents - (ints[0] + ints[1] + ints[2] + ints[3]);
    const order = floats
      .map((f, idx) => ({ idx, frac: f - ints[idx] }))
      .sort((a, b) => b.frac - a.frac);
    for (let i = 0; i < rem; i++) {
      ints[order[i % 4].idx] += 1;
    }
    return [ints[0] / 100, ints[1] / 100, ints[2] / 100, ints[3] / 100];
  };

  const allPvYears = new Set<number>([
    jstYear,
    ...Object.keys(monthlyActualByYear).map(Number),
    ...Object.keys(pvByYearMonthAcc).map(Number),
  ]);
  const pvMonthlyByYear: Record<
    number,
    Array<{
      ym: string;
      month: number;
      label: string;
      hasData: boolean;
      pv1: number | null;
      pv2: number | null;
      pv3: number | null;
      pv4: number | null;
    }>
  > = {};
  for (const yr of allPvYears) {
    if (!Number.isInteger(yr) || yr <= 0) continue;
    const yrAcc = pvByYearMonthAcc[yr] || {};
    const yrSolarMap = monthlyActualByYear[yr] || {};
    pvMonthlyByYear[yr] = MONTH_LABELS.map((label, idx) => {
      const month = idx + 1;
      const ym = `${yr}-${String(month).padStart(2, "0")}`;
      const src = yrAcc[month];
      if (!src || src.pvDays <= 0) {
        return {
          ym,
          month,
          label,
          hasData: false,
          pv1: null,
          pv2: null,
          pv3: null,
          pv4: null,
        };
      }
      const targetSolar = yrSolarMap[month];
      const [pv1, pv2, pv3, pv4] =
        typeof targetSolar === "number" && targetSolar > 0
          ? allocatePvCentsToTotal(
              [src.pv1, src.pv2, src.pv3, src.pv4],
              targetSolar,
            )
          : [round2(src.pv1), round2(src.pv2), round2(src.pv3), round2(src.pv4)];
      return {
        ym,
        month,
        label,
        hasData: true,
        pv1,
        pv2,
        pv3,
        pv4,
      };
    });
  }

  const dailyTotals = {
    days: Array.from({ length: 30 }, (_, idx) => {
      const offset = 29 - idx;
      const dayIso = new Date((refDayStartSec - offset * 86400) * 1000)
        .toISOString()
        .slice(0, 10);
      const label = dayIso.slice(5).replace("-", "/");
      const src = dailyByDate.get(dayIso);
      const hasData = Boolean(
        src &&
          ((src.samples ?? 0) > 0 ||
            (src.solar_kwh ?? 0) > 0 ||
            (src.load_kwh ?? 0) > 0 ||
            (src.buy_kwh ?? 0) > 0 ||
            (src.sell_kwh ?? 0) > 0),
      );
      if (!src || !hasData) {
        return {
          ym: dayIso,
          detailLabel: dayIso,
          label,
          hasData: false,
          solar: null,
          use: null,
          buy: null,
          sell: null,
          loss: null,
        };
      }
      const sKwh = Math.max(0, src.solar_kwh ?? 0);
      const lKwh = Math.max(0, src.load_kwh ?? 0);
      const bKwh = Math.max(0, src.buy_kwh ?? 0);
      const eKwh = Math.max(0, src.sell_kwh ?? 0);
      const battChg = Math.max(0, src.batt_chg_kwh ?? 0);
      const battDischg = Math.max(0, src.batt_dischg_kwh ?? 0);
      return {
        ym: dayIso,
        detailLabel: dayIso,
        label,
        hasData: true,
        solar: round2(sKwh),
        use: round2(lKwh),
        buy: round2(bKwh),
        sell: round2(eKwh),
        loss: round2(
          Math.max(0, sKwh + battDischg + bKwh - lKwh - battChg - eKwh),
        ),
      };
    }),
  };

  const monthlyTotals = {
    months: rollingMonths.map(({ ym, label }) => {
      const src = rollingMap.get(ym);
      if (!src || src.days <= 0) {
        return {
          ym,
          label,
          hasData: false,
          solar: null,
          use: null,
          buy: null,
          sell: null,
          loss: null,
        };
      }
      return {
        ym,
        label,
        hasData: true,
        solar: round2(src.solar),
        use: round2(src.use),
        buy: round2(src.buy),
        sell: round2(src.sell),
        loss: round2(Math.max(0, src.solar + src.buy - src.use - src.sell)),
      };
    }),
  };

  const payback = {
    targetYen: cfg.paybackTargetYen,
    initialCostYen: cfg.initialCostYen,
    subsidyYen: cfg.subsidyYen,
    sellPriceSchedule: cfg.sellPriceSchedule,
    buyTariff: cfg.buyTariff,
    startYm: cfg.startYm,
    sellStartDate: cfg.sellStartDate,
    selfConsumeRatio: cfg.selfConsumeRatio,
    totalSolarKwh: Math.round(totalSolarKwh * 10) / 10,
    totalSellKwh: Math.round(totalSellKwh * 10) / 10,
    totalBuyKwh: round2(totalBuyKwh),
    totalSelfKwh: round2(totalSelfKwh),
    totalSellYen: Math.round(totalSellYen),
    totalBenefitYen: Math.round(totalBenefitYen),
    activeDays,
    firstDate,
    byYearMonth,
  };

  // SUMMARY 当日金額表示用: 今月の累計段階位置を反映した買電コスト・発電価値を算出
  const currentYmKey = todayJst.slice(0, 7);
  const curMonthAcc = monthAcc[currentYmKey];
  const curMonthBuyKwh = curMonthAcc?.buyKwh ?? Math.max(0, today?.buy_kwh ?? 0);
  const curMonthSelfKwh =
    curMonthAcc?.selfKwh ??
    Math.max(0, (today?.solar_kwh ?? 0) - sellDayKwhFromSeries);
  const todaySelfEffectiveRate =
    curMonthSelfKwh > 0.01
      ? calcMonthlyBillSavingYen(
          curMonthBuyKwh,
          curMonthSelfKwh,
          currentYmKey,
          cfg.buyTariff,
          0,
        ) / curMonthSelfKwh
      : getMarginalTierRate(curMonthBuyKwh, cfg.buyTariff);

  // 次の1分値が届く頃までキャッシュする (10〜60秒)
  const ttlSec =
    latest && typeof latest.ts === "number"
      ? Math.max(
          DASHBOARD_CACHE_MIN_SEC,
          Math.min(
            DASHBOARD_CACHE_MAX_SEC,
            latest.ts + NEXT_DATA_ARRIVAL_SEC - nowSec,
          ),
        )
      : DASHBOARD_CACHE_MIN_SEC;

  const sun = computeSunTimes(
    refTs,
    cfg.latitude,
    cfg.longitude,
    cfg.timezoneOffsetMinutes,
  );

  // DB(minute_samples)に1分ごとの天気・気温が記録されていればそれを優先し、未記録時のみOpen-Meteoから取得
  let weather: {
    code: number;
    condition: string;
    tempC: number | null;
    text: string;
  } | null = null;
  if (
    latest &&
    (typeof latest.weather_code === "number" ||
      typeof latest.outdoor_temp_c === "number")
  ) {
    const code =
      typeof latest.weather_code === "number" ? latest.weather_code : 0;
    const cond = WMO_LABELS[code] || "CLEAR";
    const temp =
      typeof latest.outdoor_temp_c === "number"
        ? Math.round(latest.outdoor_temp_c * 10) / 10
        : null;
    weather = {
      code,
      condition: cond,
      tempC: temp,
      text: temp !== null ? `${cond} ${Math.round(temp)}°C` : cond,
    };
  } else {
    weather = await fetchWeather(cfg.latitude, cfg.longitude);
  }

  const [monthlyAvgKwh, recentBuckets] = await Promise.all([
    queryCheckpointMonthlyAvg(env.DB, refTs, tzSec, todayJst),
    queryRecentFlowBuckets(
      env.DB,
      refTs,
      tzSec,
      todayJst,
      Boolean(today && (today.samples ?? 0) > 0),
    ),
  ]);
  const todayBuckets = recentBuckets.filter((b) => b.jst_date === todayJst);
  const hourlyTotals = buildHourly24Totals(recentBuckets, refTs, tzSec);

  const solarTodayTarget = round2(
    Math.max(0, Number(latest?.solar_day_kwh ?? today?.solar_kwh ?? 0)),
  );
  const buyTodayTarget = round2(
    Math.max(0, Number(latest?.buy_day_kwh ?? today?.buy_kwh ?? 0)),
  );
  const useTodayTarget = round2(
    Math.max(0, Number(latest?.load_day_kwh ?? today?.load_kwh ?? 0)),
  );
  const todayBuyCostYen = Math.round(
    isPostSwitchContractYm(currentYmKey)
      ? buyTodayTarget * POST_SWITCH_UNIT_YEN_PER_KWH
      : calcMarginalPeriodEnergyYen(curMonthBuyKwh, buyTodayTarget, cfg.buyTariff),
  );
  const todaySelfSolar = Math.max(0, solarTodayTarget - sellDayKwhFromSeries);
  const todaySolarValueYen = Math.round(
    todaySelfSolar * todaySelfEffectiveRate +
      sellDayKwhFromSeries * cfg.sellPriceYenPerKwh,
  );
  const todayFlows = computeTodayFlows(todayBuckets, {
    solar: solarTodayTarget,
    battIn: todayBatteryDischgKwh,
    buy: buyTodayTarget,
    use: useTodayTarget,
    battOut: todayBatteryChgKwh,
    sell: sellDayKwhFromSeries,
  });

  // 未計算の実測完了日があれば Open-Meteo 日射量+気温から日別期待値を算出・保存
  const syncedHealthRows = await syncMissingPvHealthDaily(
    env.DB,
    cfg,
    todayJst,
    nowSec,
    { dailyRows, existingHealthRows: healthRows },
  );
  if (syncedHealthRows.length > 0) {
    healthRows = syncedHealthRows;
  }
  const pvHealth = evaluatePvHealth({
    dailyRows,
    healthExpectedRows: healthRows,
    todayJst,
  });

  // EP CUBE 蓄電池劣化・セル誤差履歴ペイロード組み立て
  const bmsDailyRaw = (bmsDailyResult?.results || []) as Array<{
    jst_date: string;
    cap_kwh: number | null;
    soh_pct: number | null;
    implied_cap_kwh: number | null;
    delta_mv_avg: number | null;
    delta_mv_mid_avg: number | null;
    delta_mv_max: number | null;
    delta_mv_max_soc: number | null;
    temp_min_c: number | null;
    temp_max_c: number | null;
    chg_kwh: number | null;
    dischg_kwh: number | null;
  }>;
  const bmsDailyHistory: BmsDailyHealthPoint[] = bmsDailyRaw.map((r) => ({
    date: r.jst_date,
    capKwh: r.cap_kwh,
    sohPct: r.soh_pct,
    impliedCapKwh: r.implied_cap_kwh,
    deltaAvgMv: r.delta_mv_avg,
    deltaMidAvgMv: r.delta_mv_mid_avg,
    deltaMaxMv: r.delta_mv_max,
    deltaMaxSoc: r.delta_mv_max_soc,
    tempMinC: r.temp_min_c,
    tempMaxC: r.temp_max_c,
    chgKwh: round2(Math.max(0, r.chg_kwh ?? 0)),
    dischgKwh: round2(Math.max(0, r.dischg_kwh ?? 0)),
  }));

  const capPoints = bmsDailyHistory.filter(
    (d): d is BmsDailyHealthPoint & { capKwh: number } =>
      typeof d.capKwh === "number" && d.capKwh > 0,
  );
  const firstCapKwh = capPoints.length > 0 ? capPoints[0].capKwh : null;
  const latestCapFromDaily =
    capPoints.length > 0 ? capPoints[capPoints.length - 1].capKwh : null;
  const latestCapFromSample =
    typeof latest?.batt_cap_kwh === "number" && latest.batt_cap_kwh > 0
      ? round2(latest.batt_cap_kwh)
      : null;
  const latestCapKwh = latestCapFromSample ?? latestCapFromDaily;
  const ratedCapKwh = cfg.batteryCapacityKwh;
  const sohPct =
    latestCapKwh !== null && ratedCapKwh > 0
      ? round2((latestCapKwh / ratedCapKwh) * 100)
      : null;

  const recentImplied = bmsDailyHistory
    .filter((d) => typeof d.impliedCapKwh === "number" && d.impliedCapKwh > 0)
    .slice(-7);
  const impliedCapKwh =
    recentImplied.length > 0
      ? round2(
          recentImplied.reduce((s, d) => s + (d.impliedCapKwh ?? 0), 0) /
            recentImplied.length,
        )
      : null;

  let totalChargeKwh = 0;
  let totalDischargeKwh = 0;
  if (bmsDailyHistory.length > 0) {
    for (const d of bmsDailyHistory) {
      totalChargeKwh += d.chgKwh;
      totalDischargeKwh += d.dischgKwh;
    }
  } else {
    for (const d of dailyRows) {
      totalChargeKwh += Math.max(0, d.batt_chg_kwh ?? 0);
      totalDischargeKwh += Math.max(0, d.batt_dischg_kwh ?? 0);
    }
  }
  totalChargeKwh = round2(totalChargeKwh);
  totalDischargeKwh = round2(totalDischargeKwh);
  const equivalentCycles =
    ratedCapKwh > 0 ? Math.round((totalDischargeKwh / ratedCapKwh) * 10) / 10 : 0;
  const roundTripEffPct =
    totalChargeKwh >= 20
      ? Math.round((totalDischargeKwh / totalChargeKwh) * 1000) / 10
      : null;

  const recentMidDays = bmsDailyHistory
    .filter((d) => typeof d.deltaMidAvgMv === "number")
    .slice(-7);
  const midPlateauAvgDeltaMv =
    recentMidDays.length > 0
      ? Math.round(
          (recentMidDays.reduce((s, d) => s + (d.deltaMidAvgMv ?? 0), 0) /
            recentMidDays.length) *
            10,
        ) / 10
      : null;

  const rawCellStats = (bmsCellStatsResult?.results || []) as Array<{
    cell_idx: number;
    sample_count: number;
    mid_dev_sum_mv: number;
    mid_count: number;
    knee_dev_sum_mv: number;
    knee_count: number;
    bias_sum_mv: number;
    max_hit_count: number;
    min_hit_count: number;
    peak_diff_mv: number;
    peak_mv: number | null;
    peak_soc: number | null;
    peak_batt_w: number | null;
    peak_ts: number | null;
  }>;
  const cellStatsByIdx = new Map<number, (typeof rawCellStats)[number]>();
  for (const row of rawCellStats) {
    cellStatsByIdx.set(row.cell_idx, row);
  }
  let maxSnapCount = 0;
  const cellStats: BmsCellLifetimeStat[] = [];
  for (let i = 1; i <= BMS_CELL_COUNT; i++) {
    const r = cellStatsByIdx.get(i);
    if (!r) {
      cellStats.push({
        cell: i,
        module: getCellModuleNumber(i),
        sampleCount: 0,
        midAvgAbsDevMv: 0,
        kneeAvgAbsDevMv: 0,
        biasAvgMv: 0,
        maxHits: 0,
        minHits: 0,
        peakDiffMv: 0,
        peakMv: null,
        peakSoc: null,
        peakBattW: null,
        peakTs: null,
      });
      continue;
    }
    if (r.sample_count > maxSnapCount) maxSnapCount = r.sample_count;
    cellStats.push({
      cell: i,
      module: getCellModuleNumber(i),
      sampleCount: r.sample_count,
      midAvgAbsDevMv:
        r.mid_count > 0 ? Math.round((r.mid_dev_sum_mv / r.mid_count) * 10) / 10 : 0,
      kneeAvgAbsDevMv:
        r.knee_count > 0 ? Math.round((r.knee_dev_sum_mv / r.knee_count) * 10) / 10 : 0,
      biasAvgMv:
        r.sample_count > 0
          ? Math.round((r.bias_sum_mv / r.sample_count) * 10) / 10
          : 0,
      maxHits: r.max_hit_count,
      minHits: r.min_hit_count,
      peakDiffMv: r.peak_diff_mv,
      peakMv: r.peak_mv,
      peakSoc: r.peak_soc,
      peakBattW: r.peak_batt_w,
      peakTs: r.peak_ts,
    });
  }

  type RawEventRow = {
    bucket_key: string;
    ts: number;
    jst_date: string;
    band: string;
    delta_mv: number;
    soc: number | null;
    batt_w: number | null;
    temp_avg_c: number | null;
    max_cell: number;
    max_mv: number;
    min_cell: number;
    min_mv: number;
    median_mv: number;
    outliers_json: string | null;
  };
  const mergedEventsMap = new Map<string, RawEventRow>();
  for (const r of (bmsRecentEventsResult?.results || []) as RawEventRow[]) {
    mergedEventsMap.set(r.bucket_key, r);
  }
  for (const r of (bmsPeakEventsResult?.results || []) as RawEventRow[]) {
    mergedEventsMap.set(r.bucket_key, r);
  }
  const events: BmsCellAnomalyEvent[] = Array.from(mergedEventsMap.values())
    .sort((a, b) => b.ts - a.ts)
    .map((r) => {
      let outliers: Array<{ cell: number; diffMv: number; mv: number }> = [];
      if (r.outliers_json) {
        try {
          const parsed = JSON.parse(r.outliers_json);
          if (Array.isArray(parsed)) outliers = parsed;
        } catch {
          outliers = [];
        }
      }
      return {
        ts: r.ts,
        jstDate: r.jst_date,
        band: r.band === "MID" ? "MID" : "KNEE",
        deltaMv: r.delta_mv,
        soc: r.soc,
        battW: r.batt_w,
        tempAvgC: r.temp_avg_c,
        maxCell: r.max_cell,
        maxMv: r.max_mv,
        minCell: r.min_cell,
        minMv: r.min_mv,
        medianMv: r.median_mv,
        outliers,
      };
    });

  let midPlateauMaxDeltaMv: number | null = null;
  let kneeMaxDeltaMv: number | null = null;
  for (const ev of events) {
    if (ev.band === "MID") {
      if (midPlateauMaxDeltaMv === null || ev.deltaMv > midPlateauMaxDeltaMv) {
        midPlateauMaxDeltaMv = ev.deltaMv;
      }
    } else if (kneeMaxDeltaMv === null || ev.deltaMv > kneeMaxDeltaMv) {
      kneeMaxDeltaMv = ev.deltaMv;
    }
  }
  if (kneeMaxDeltaMv === null) {
    for (const d of bmsDailyHistory) {
      if (typeof d.deltaMaxMv === "number") {
        kneeMaxDeltaMv =
          kneeMaxDeltaMv === null ? d.deltaMaxMv : Math.max(kneeMaxDeltaMv, d.deltaMaxMv);
      }
    }
  }
  const eventCountRow = (bmsEventCountResult?.results?.[0] ?? null) as
    | { cnt?: number }
    | null;
  const tempHistory: BmsTempHistoryPoint[] = (
    (bmsTempHistoryResult?.results || []) as Array<{
      ts: number;
      temps_json: string | null;
      pcs_temps_json: string | null;
      outdoor_temp_c?: number | null;
    }>
  )
    .map((r) => {
      const pcsTemps = safeJsonArray(r.pcs_temps_json);
      return {
        ts: r.ts,
        temps: safeJsonArray(r.temps_json),
        ...(pcsTemps.length > 0 ? { pcsTemps } : {}),
        outdoorTempC:
          typeof r.outdoor_temp_c === "number" && Number.isFinite(r.outdoor_temp_c)
            ? Math.round(r.outdoor_temp_c * 10) / 10
            : null,
      };
    })
    .filter((p) => p.temps.length > 0);
  const bmsHealth: BmsHealthPayload = {
    ratedCapKwh,
    latestCapKwh,
    firstCapKwh,
    sohPct,
    impliedCapKwh,
    sohStatus: classifyBmsSohStatus(sohPct, latestCapKwh !== null),
    midDeltaStatus: classifyMidDeltaStatus(midPlateauAvgDeltaMv),
    totalChargeKwh,
    totalDischargeKwh,
    equivalentCycles,
    roundTripEffPct,
    midPlateauAvgDeltaMv,
    midPlateauMaxDeltaMv,
    kneeMaxDeltaMv,
    totalSnapshotsAnalyzed: maxSnapCount,
    eventCount: Number(eventCountRow?.cnt ?? events.length),
    dailyHistory: bmsDailyHistory,
    cellStats,
    events,
    tempHistory,
    preheatEvents: ((bmsPreheatResult?.results || []) as Array<{
      start_ts: number;
      end_ts: number;
      jst_date: string;
      mode: number | null;
      duration_min: number;
      avg_excess_w: number;
      avg_extra_w: number;
      peak_extra_w: number;
      temp_min_c: number | null;
      temp_max_c: number | null;
      pcs_temp_min_c: number | null;
      outdoor_temp_c: number | null;
      start_soc: number | null;
      end_soc: number | null;
      reg_dump_json: string | null;
      reg_captured_at: number | null;
      note: string | null;
    }>).map((r) => ({
      startTs: Number(r.start_ts),
      endTs: Number(r.end_ts),
      jstDate: String(r.jst_date),
      mode: r.mode !== null && r.mode !== undefined ? Number(r.mode) : null,
      durationMin: Number(r.duration_min ?? 0),
      avgExcessW: Number(r.avg_excess_w ?? 0),
      avgExtraW: Number(r.avg_extra_w ?? 0),
      peakExtraW: Number(r.peak_extra_w ?? 0),
      tempMinC: r.temp_min_c !== null && r.temp_min_c !== undefined ? Number(r.temp_min_c) : null,
      tempMaxC: r.temp_max_c !== null && r.temp_max_c !== undefined ? Number(r.temp_max_c) : null,
      pcsTempMinC:
        r.pcs_temp_min_c !== null && r.pcs_temp_min_c !== undefined
          ? Number(r.pcs_temp_min_c)
          : null,
      outdoorTempC:
        r.outdoor_temp_c !== null && r.outdoor_temp_c !== undefined
          ? Number(r.outdoor_temp_c)
          : null,
      startSoc: r.start_soc !== null && r.start_soc !== undefined ? Number(r.start_soc) : null,
      endSoc: r.end_soc !== null && r.end_soc !== undefined ? Number(r.end_soc) : null,
      regDumpJson: typeof r.reg_dump_json === "string" ? r.reg_dump_json : null,
      regCapturedAt:
        r.reg_captured_at !== null && r.reg_captured_at !== undefined
          ? Number(r.reg_captured_at)
          : null,
      note: typeof r.note === "string" ? r.note : null,
    })),
  };

  const body = {
    hasData: Boolean(latest),
    gatewayOnline,
    config: cfg,
    sun,
    weather,
    latest: latest || null,
    sellDayKwhComputed: sellDayKwhFromSeries,
    todaySummary: {
      buyCostYen: todayBuyCostYen,
      solarValueYen: todaySolarValueYen,
    },
    pvDayKwh,
    pvMonthlyByYear,
    todayBatteryChgKwh,
    todayBatteryDischgKwh,
    todayFlows,
    monthlyAvgKwh,
    hourlyTotals,
    dailyTotals,
    monthlyTotals,
    monthlyActualKwh,
    monthlyActualByYear,
    payback,
    pvHealth,
    bmsHealth,
    snapshot: latestSnap
      ? {
          ts: latestSnap.ts,
          cells_mv: safeJsonArray(latestSnap.cells_json),
          temps_c: safeJsonArray(latestSnap.temps_json),
          pcs_temps_c: safeJsonArray(latestSnap.pcs_temps_json),
        }
      : null,
  };
  return { body, ttlSec };
}

type FlowSource = "solar" | "battIn" | "buy" | "other";
type FlowTarget = "use" | "battOut" | "sell" | "loss";

interface TodayFlowBucket {
  bkt: number;
  cnt: number;
  sol: number;
  b_in: number;
  buy: number;
  use_w: number;
  b_out: number;
  sell: number;
}

interface DailyFlowEdge {
  source: FlowSource;
  target: FlowTarget;
  kwh: number;
}

interface RecentFlowBucket extends TodayFlowBucket {
  jst_date: string;
}

function buildHourly24Totals(
  buckets: TodayFlowBucket[],
  refTs: number,
  tzSec: number,
) {
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const curHourIdx = Math.floor((refTs + tzSec) / 3600);
  const startHourIdx = curHourIdx - 23;
  const byHour = new Map<
    number,
    {
      cnt: number;
      sol: number;
      bIn: number;
      buy: number;
      useW: number;
      bOut: number;
      sell: number;
    }
  >();

  for (const b of buckets) {
    const h = Math.floor(b.bkt / 4);
    if (h < startHourIdx || h > curHourIdx) continue;
    const acc = byHour.get(h) ?? {
      cnt: 0,
      sol: 0,
      bIn: 0,
      buy: 0,
      useW: 0,
      bOut: 0,
      sell: 0,
    };
    acc.cnt += Math.max(0, b.cnt ?? 0);
    acc.sol += Math.max(0, b.sol ?? 0);
    acc.bIn += Math.max(0, b.b_in ?? 0);
    acc.buy += Math.max(0, b.buy ?? 0);
    acc.useW += Math.max(0, b.use_w ?? 0);
    acc.bOut += Math.max(0, b.b_out ?? 0);
    acc.sell += Math.max(0, b.sell ?? 0);
    byHour.set(h, acc);
  }

  const hours = [];
  for (let h = startHourIdx; h <= curHourIdx; h++) {
    const d = new Date(h * 3600 * 1000);
    const dateIso = d.toISOString().slice(0, 10);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const nextHh = String((d.getUTCHours() + 1) % 24).padStart(2, "0");
    const label = `${hh}:00`;
    const detailLabel = `${dateIso.slice(5).replace("-", "/")} ${hh}:00–${nextHh}:00`;
    const ym = `${dateIso} ${label}`;
    const acc = byHour.get(h);
    if (!acc || acc.cnt <= 0) {
      hours.push({
        ym,
        detailLabel,
        label,
        hasData: false,
        solar: null,
        use: null,
        buy: null,
        sell: null,
        loss: null,
      });
      continue;
    }
    hours.push({
      ym,
      detailLabel,
      label,
      hasData: true,
      solar: round2(acc.sol),
      use: round2(acc.useW),
      buy: round2(acc.buy),
      sell: round2(acc.sell),
      loss: round2(
        Math.max(0, acc.sol + acc.bIn + acc.buy - acc.useW - acc.bOut - acc.sell),
      ),
    });
  }
  return { hours };
}

async function queryRecentFlowBuckets(
  db: D1Database,
  refTs: number,
  tzSec: number,
  todayJst: string,
  hasTodaySamples: boolean,
): Promise<RecentFlowBucket[]> {
  const curHourIdx = Math.floor((refTs + tzSec) / 3600);
  const startHourIdx = curHourIdx - 23;
  const minBkt24h = startHourIdx * 4;
  const maxBkt24h = curHourIdx * 4 + 3;
  const refDayStartSec = Math.floor((refTs + tzSec) / 86400) * 86400;
  const todayBktStart = Math.floor(refDayStartSec / 900);
  const minBkt = Math.min(minBkt24h, todayBktStart);
  const startDateJst = new Date(startHourIdx * 3600 * 1000)
    .toISOString()
    .slice(0, 10);
  const dateKeys =
    startDateJst === todayJst ? [todayJst] : [startDateJst, todayJst];
  const placeholders = dateKeys.map(() => "?").join(", ");

  try {
    const res = await db
      .prepare(
        `SELECT jst_date, bkt, cnt, sol, b_in, buy, use_w, b_out, sell FROM daily_flow_buckets WHERE jst_date IN (${placeholders}) AND bkt >= ? AND bkt <= ? ORDER BY bkt`,
      )
      .bind(...dateKeys, minBkt, maxBkt24h)
      .all<RecentFlowBucket>();
    if (res.results && res.results.length > 0) {
      return res.results;
    }
    if (!hasTodaySamples) {
      return [];
    }
  } catch (err) {
    if (!(err instanceof Error && /no such table/i.test(err.message))) {
      throw err;
    }
  }

  // 初回デプロイ直後など daily_flow_buckets 未初期化時のみ minute_samples にフォールバック
  const startUtc = Math.min(minBkt24h * 900, refDayStartSec) - tzSec;
  const endUtc = (maxBkt24h + 1) * 900 - tzSec;
  const sql =
    "SELECT date(ts + ?, 'unixepoch') AS jst_date, " +
    "CAST((ts + ?) / 900 AS INTEGER) AS bkt, COUNT(*) AS cnt, " +
    "SUM(MAX(0.0, COALESCE(solar_w, 0))) / 60000.0 AS sol, " +
    "SUM(CASE WHEN COALESCE(batt_w, 0) >= 15 THEN batt_w ELSE 0.0 END) / 60000.0 AS b_in, " +
    "SUM(CASE WHEN COALESCE(grid_w, 0) > 0 THEN grid_w ELSE 0.0 END) / 60000.0 AS buy, " +
    "SUM(MAX(0.0, COALESCE(load_w, 0))) / 60000.0 AS use_w, " +
    "SUM(CASE WHEN COALESCE(batt_w, 0) <= -15 THEN -batt_w ELSE 0.0 END) / 60000.0 AS b_out, " +
    "SUM(CASE WHEN COALESCE(grid_w, 0) < 0 THEN -grid_w ELSE 0.0 END) / 60000.0 AS sell " +
    "FROM minute_samples WHERE ts >= ? AND ts < ? GROUP BY jst_date, bkt ORDER BY bkt";
  try {
    const res = await db
      .prepare(sql)
      .bind(tzSec, tzSec, startUtc, endUtc)
      .all<RecentFlowBucket>();
    return res.results || [];
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      return [];
    }
    throw err;
  }
}

function computeTodayFlows(
  buckets: TodayFlowBucket[],
  targets: {
    solar: number;
    battIn: number;
    buy: number;
    use: number;
    battOut: number;
    sell: number;
  },
): DailyFlowEdge[] {
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const rawIn = round2(targets.solar + targets.battIn + targets.buy);
  const rawOut = round2(targets.use + targets.battOut + targets.sell);
  const otherTarget = rawOut > rawIn + 0.005 ? round2(rawOut - rawIn) : 0;
  const lossTarget = rawIn > rawOut + 0.005 ? round2(rawIn - rawOut) : 0;

  if (Math.max(rawIn, rawOut) <= 0.005) return [];

  const srcs: FlowSource[] = ["solar", "battIn", "buy", "other"];
  const dsts: FlowTarget[] = ["use", "battOut", "sell", "loss"];
  const srcTargets: Record<FlowSource, number> = {
    solar: targets.solar,
    battIn: targets.battIn,
    buy: targets.buy,
    other: otherTarget,
  };
  const dstTargets: Record<FlowTarget, number> = {
    use: targets.use,
    battOut: targets.battOut,
    sell: targets.sell,
    loss: lossTarget,
  };

  const mat: Record<FlowSource, Record<FlowTarget, number>> = {
    solar: { use: 0, battOut: 0, sell: 0, loss: 0 },
    battIn: { use: 0, battOut: 0, sell: 0, loss: 0 },
    buy: { use: 0, battOut: 0, sell: 0, loss: 0 },
    other: { use: 0, battOut: 0, sell: 0, loss: 0 },
  };

  // 15分バケット単位で同時刻の電力構成に基づき供給元→供給先を割り当てる
  // 深夜買電による蓄電(grid_w >= 120W 平均かつ太陽光を上回る充電)はモード値に依存せずBUY→BATTERYとして自動検出
  for (const b of buckets) {
    let sol = Math.max(0, b.sol ?? 0);
    let bin = Math.max(0, b.b_in ?? 0);
    let buy = Math.max(0, b.buy ?? 0);
    let use = Math.max(0, b.use_w ?? 0);
    let bout = Math.max(0, b.b_out ?? 0);
    const sell = Math.max(0, b.sell ?? 0);
    const avgBuyW = b.cnt > 0 ? (buy * 60000) / b.cnt : 0;

    // 1. SELL (太陽光余剰から売電へ)
    const fSe = Math.min(sol, sell);
    sol -= fSe;
    mat.solar.sell += fSe;

    // 2. BATTERY (CHARGING): 太陽光余剰を優先し、不足分は平均買電>=120W時のみ買電から充当
    const fSb = Math.min(sol, bout);
    sol -= fSb;
    bout -= fSb;
    mat.solar.battOut += fSb;

    if (bout > 0 && avgBuyW >= 120) {
      const fGb = Math.min(buy, bout);
      buy -= fGb;
      mat.buy.battOut += fGb;
    }

    // 3. USE & LOSS: 残余供給 (太陽光残 / 蓄電池放電 / 買電) が負荷(use)とロスを按分負担する
    //    ※ 先着引き切りだと日中の逆潮流防止マージン買電まで全て BUY→LOSS へ押し付けられるため按分する
    const remSupply = sol + bin + buy;
    if (remSupply > 0) {
      const useFrac = use > 0 ? Math.min(1, use / remSupply) : 0;
      const lossFrac = 1 - useFrac;
      mat.solar.use += sol * useFrac;
      mat.battIn.use += bin * useFrac;
      mat.buy.use += buy * useFrac;
      mat.solar.loss += sol * lossFrac;
      mat.battIn.loss += bin * lossFrac;
      mat.buy.loss += buy * lossFrac;
    }
  }

  // 非ゼロの行・列で重みが0になってしまった場合のみ、物理的に妥当な経路へ最小シードを与える
  const srcFallback: Record<FlowSource, FlowTarget[]> = {
    solar: ["use", "battOut", "sell", "loss"],
    battIn: ["use", "loss", "sell", "battOut"],
    buy: ["use", "loss", "battOut", "sell"],
    other: ["use", "battOut", "sell", "loss"],
  };
  const dstFallback: Record<FlowTarget, FlowSource[]> = {
    use: ["solar", "battIn", "buy", "other"],
    battOut: ["solar", "buy", "other", "battIn"],
    sell: ["solar", "other", "buy", "battIn"],
    loss: ["solar", "battIn", "buy", "other"],
  };

  for (const s of srcs) {
    if (srcTargets[s] <= 0) {
      for (const t of dsts) mat[s][t] = 0;
      continue;
    }
    const rowSum = dsts.reduce((acc, t) => acc + mat[s][t], 0);
    if (rowSum <= 1e-9) {
      const target = srcFallback[s].find((t) => dstTargets[t] > 0);
      if (target) mat[s][target] = srcTargets[s];
    }
  }
  for (const t of dsts) {
    if (dstTargets[t] <= 0) {
      for (const s of srcs) mat[s][t] = 0;
      continue;
    }
    const colSum = srcs.reduce((acc, s) => acc + mat[s][t], 0);
    if (colSum <= 1e-9) {
      const src = dstFallback[t].find((s) => srcTargets[s] > 0);
      if (src) mat[src][t] = dstTargets[t];
    }
  }

  // IPF (反復比例適合) で積算レジスタ由来の当日合計値(sources / sinks)へ厳密整合させる
  for (let iter = 0; iter < 24; iter++) {
    for (const s of srcs) {
      if (srcTargets[s] <= 0) continue;
      const sum = dsts.reduce((acc, t) => acc + mat[s][t], 0);
      if (sum > 0) {
        const k = srcTargets[s] / sum;
        for (const t of dsts) mat[s][t] *= k;
      }
    }
    for (const t of dsts) {
      if (dstTargets[t] <= 0) continue;
      const sum = srcs.reduce((acc, s) => acc + mat[s][t], 0);
      if (sum > 0) {
        const k = dstTargets[t] / sum;
        for (const s of srcs) mat[s][t] *= k;
      }
    }
  }

  const edges: DailyFlowEdge[] = [];
  for (const s of srcs) {
    for (const t of dsts) {
      const val = round3(mat[s][t]);
      if (val >= 0.005) {
        edges.push({ source: s, target: t, kwh: val });
      }
    }
  }
  return edges;
}

async function queryCheckpointMonthlyAvg(
  db: D1Database,
  refTs: number,
  tzSec: number,
  todayJst: string,
): Promise<{
  solar: number | null;
  use: number | null;
  buy: number | null;
  sell: number | null;
  pv1: number | null;
  pv2: number | null;
  pv3: number | null;
  pv4: number | null;
}> {
  // 直近30日間 (todayJst の30日前 〜 前日) の同時刻平均を算出
  const [yNum, mNum, dNum] = todayJst.split("-").map(Number);
  const startDateJst = new Date(Date.UTC(yNum, mNum - 1, dNum) - 30 * 86400000)
    .toISOString()
    .slice(0, 10);
  const curMin = getLocalMinuteOfDay(refTs, tzSec);
  const curSlot =
    Math.floor(curMin / CHECKPOINT_SLOT_MINUTES) * CHECKPOINT_SLOT_MINUTES;
  const prevSlot =
    curSlot >= CHECKPOINT_SLOT_MINUTES
      ? curSlot - CHECKPOINT_SLOT_MINUTES
      : null;
  const alpha = (curMin - curSlot + 1) / CHECKPOINT_SLOT_MINUTES;

  const cols =
    "slot_min, jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh, pv1_kwh, pv2_kwh, pv3_kwh, pv4_kwh";
  const sql =
    prevSlot !== null
      ? `SELECT ${cols} FROM daily_checkpoints WHERE slot_min IN (?, ?) AND jst_date >= ? AND jst_date < ?`
      : `SELECT ${cols} FROM daily_checkpoints WHERE slot_min = ? AND jst_date >= ? AND jst_date < ?`;
  const params: (number | string)[] =
    prevSlot !== null
      ? [prevSlot, curSlot, startDateJst, todayJst]
      : [curSlot, startDateJst, todayJst];

  let rows: CheckpointRow[] = [];
  try {
    const res = await db.prepare(sql).bind(...params).all<CheckpointRow>();
    rows = res.results || [];
  } catch (err) {
    if (err instanceof Error && /no such table/i.test(err.message)) {
      await ensureSchema(db);
      const res = await db.prepare(sql).bind(...params).all<CheckpointRow>();
      rows = res.results || [];
    } else if (err instanceof Error && /no such column/i.test(err.message)) {
      const legacySql =
        prevSlot !== null
          ? "SELECT slot_min, jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh FROM daily_checkpoints WHERE slot_min IN (?, ?) AND jst_date >= ? AND jst_date < ?"
          : "SELECT slot_min, jst_date, solar_kwh, sell_kwh, buy_kwh, load_kwh FROM daily_checkpoints WHERE slot_min = ? AND jst_date >= ? AND jst_date < ?";
      const res = await db.prepare(legacySql).bind(...params).all<CheckpointRow>();
      rows = res.results || [];
    } else {
      throw err;
    }
  }

  const byDate = new Map<
    string,
    { prev?: CheckpointRow; cur?: CheckpointRow }
  >();
  for (const r of rows) {
    const entry = byDate.get(r.jst_date) ?? {};
    if (r.slot_min === curSlot) entry.cur = r;
    else if (prevSlot !== null && r.slot_min === prevSlot) entry.prev = r;
    byDate.set(r.jst_date, entry);
  }

  let solarSum = 0;
  let useSum = 0;
  let buySum = 0;
  let sellSum = 0;
  let count = 0;
  let pv1Sum = 0;
  let pv2Sum = 0;
  let pv3Sum = 0;
  let pv4Sum = 0;
  let pvCount = 0;
  for (const entry of byDate.values()) {
    if (!entry.cur) continue;
    if (prevSlot !== null && !entry.prev) continue;
    const interp = (prevVal: number | null | undefined, curVal: number | null | undefined) => {
      const p = Math.max(0, prevVal ?? 0);
      const c = Math.max(p, curVal ?? 0);
      return p + (c - p) * alpha;
    };
    const pRow = entry.prev;
    solarSum += interp(pRow?.solar_kwh, entry.cur.solar_kwh);
    useSum += interp(pRow?.load_kwh, entry.cur.load_kwh);
    buySum += interp(pRow?.buy_kwh, entry.cur.buy_kwh);
    sellSum += interp(pRow?.sell_kwh, entry.cur.sell_kwh);
    count += 1;

    if (
      typeof entry.cur.pv1_kwh === "number" &&
      typeof entry.cur.pv2_kwh === "number" &&
      typeof entry.cur.pv3_kwh === "number" &&
      typeof entry.cur.pv4_kwh === "number" &&
      (prevSlot === null ||
        (typeof pRow?.pv1_kwh === "number" &&
          typeof pRow?.pv2_kwh === "number" &&
          typeof pRow?.pv3_kwh === "number" &&
          typeof pRow?.pv4_kwh === "number"))
    ) {
      pv1Sum += interp(pRow?.pv1_kwh, entry.cur.pv1_kwh);
      pv2Sum += interp(pRow?.pv2_kwh, entry.cur.pv2_kwh);
      pv3Sum += interp(pRow?.pv3_kwh, entry.cur.pv3_kwh);
      pv4Sum += interp(pRow?.pv4_kwh, entry.cur.pv4_kwh);
      pvCount += 1;
    }
  }

  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  return {
    solar: count > 0 ? round3(solarSum / count) : null,
    use: count > 0 ? round3(useSum / count) : null,
    buy: count > 0 ? round3(buySum / count) : null,
    sell: count > 0 ? round3(sellSum / count) : null,
    pv1: pvCount > 0 ? round3(pv1Sum / pvCount) : null,
    pv2: pvCount > 0 ? round3(pv2Sum / pvCount) : null,
    pv3: pvCount > 0 ? round3(pv3Sum / pvCount) : null,
    pv4: pvCount > 0 ? round3(pv4Sum / pvCount) : null,
  };
}

function safeJsonArray(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * 設置場所の緯度・経度・日付から日の出 / 南中 / 日の入り時刻 (分単位 0..1439 と "HH:MM") を計算する (NOAA式)
 */
function computeSunTimes(
  epochSec: number,
  lat: number,
  lon: number,
  tzOffsetMin: number,
): {
  sunriseMin: number;
  noonMin: number;
  sunsetMin: number;
  sunrise: string;
  noon: string;
  sunset: string;
} {
  const localMs = (epochSec + tzOffsetMin * 60) * 1000;
  const d = new Date(localMs);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 1);
  const dayOfYear = Math.floor((localMs - startOfYear) / 86400000) + 1;

  const rad = Math.PI / 180;
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1);
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const cosHa =
    Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) -
    Math.tan(lat * rad) * Math.tan(decl);
  const clamped = Math.max(-1, Math.min(1, cosHa));
  const haDeg = Math.acos(clamped) / rad;

  const noonMin = Math.round(720 - 4 * lon - eqTime + tzOffsetMin);
  const sunriseMin = Math.round(noonMin - haDeg * 4);
  const sunsetMin = Math.round(noonMin + haDeg * 4);

  const fmt = (m: number) => {
    const norm = ((m % 1440) + 1440) % 1440;
    const hh = String(Math.floor(norm / 60)).padStart(2, "0");
    const mm = String(norm % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  };

  return {
    sunriseMin,
    noonMin,
    sunsetMin,
    sunrise: fmt(sunriseMin),
    noon: fmt(noonMin),
    sunset: fmt(sunsetMin),
  };
}

const WMO_LABELS: Record<number, string> = {
  0: "CLEAR",
  1: "MAINLY CLEAR",
  2: "PARTLY CLOUDY",
  3: "CLOUDY",
  45: "FOG",
  48: "FOG",
  51: "DRIZZLE",
  53: "DRIZZLE",
  55: "DRIZZLE",
  61: "RAIN",
  63: "RAIN",
  65: "HEAVY RAIN",
  71: "SNOW",
  73: "SNOW",
  75: "SNOW",
  80: "SHOWERS",
  81: "SHOWERS",
  82: "SHOWERS",
  95: "THUNDER",
};

async function fetchWeather(
  lat: number,
  lon: number,
  cacheTtl = 60,
): Promise<{
  code: number;
  condition: string;
  tempC: number | null;
  text: string;
} | null> {
  const apiUrl = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&current=temperature_2m,weather_code&timezone=Asia%2FTokyo`;
  try {
    const resp = await fetch(apiUrl, {
      cf: { cacheTtl, cacheEverything: true },
      signal: AbortSignal.timeout(2500),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const code = data.current?.weather_code ?? 0;
    const temp = data.current?.temperature_2m;
    const cond = WMO_LABELS[code] || "CLEAR";
    const rounded = typeof temp === "number" ? Math.round(temp * 10) / 10 : null;
    return {
      code,
      condition: cond,
      tempC: rounded,
      text: rounded !== null ? `${cond} ${Math.round(rounded)}°C` : cond,
    };
  } catch {
    return null;
  }
}

async function fetchOpenMeteoRadiationHistory(
  lat: number,
  lon: number,
  pastDays = 31,
  cacheTtl = 1800,
): Promise<OpenMeteoHourlyRadiation | null> {
  const clampedPast = Math.max(2, Math.min(92, Math.round(pastDays)));
  const apiUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&hourly=temperature_2m,shortwave_radiation,direct_normal_irradiance,diffuse_radiation` +
    `&timezone=Asia%2FTokyo&past_days=${clampedPast}&forecast_days=1`;
  try {
    const resp = await fetch(apiUrl, {
      cf: { cacheTtl, cacheEverything: true },
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      hourly?: OpenMeteoHourlyRadiation;
    };
    if (!data?.hourly || !Array.isArray(data.hourly.time)) return null;
    return data.hourly;
  } catch {
    return null;
  }
}

function isoDateDiffDays(olderIso: string, newerIso: string): number {
  const [oy, om, od] = olderIso.split("-").map(Number);
  const [ny, nm, nd] = newerIso.split("-").map(Number);
  if (
    !Number.isFinite(oy) ||
    !Number.isFinite(om) ||
    !Number.isFinite(od) ||
    !Number.isFinite(ny) ||
    !Number.isFinite(nm) ||
    !Number.isFinite(nd)
  ) {
    return 9999;
  }
  return Math.round(
    (Date.UTC(ny, nm - 1, nd) - Date.UTC(oy, om - 1, od)) / 86400000,
  );
}

/**
 * 完了済みの実測日 (daily_summary.samples >= 480) に対して、未登録の pv_health_daily 行があれば
 * Open-Meteo 履歴 (past_days 最大92日) から日別 POA+気温補正期待値を算出して保存する
 */
async function syncMissingPvHealthDaily(
  db: D1Database,
  cfg: SiteConfig,
  todayJst: string,
  nowSec: number,
  preloaded: {
    dailyRows: DailySummaryRow[];
    existingHealthRows: PvHealthDailyExpected[];
  } | null,
): Promise<PvHealthDailyExpected[]> {
  let dailyRows = preloaded?.dailyRows ?? [];
  let existingHealthRows = preloaded?.existingHealthRows ?? [];

  if (!preloaded) {
    try {
      const [dRes, hRes] = await db.batch([
        db.prepare(
          "SELECT jst_date, pv1_kwh, pv2_kwh, pv3_kwh, pv4_kwh, samples FROM daily_summary WHERE samples >= 480 AND jst_date >= ? AND jst_date < ?",
        ).bind(WARRANTY_START_DATE, todayJst),
        db.prepare(
          "SELECT jst_date, pv1_exp_kwh, pv2_exp_kwh, pv3_exp_kwh, pv4_exp_kwh, ghi_kwh_m2, avg_day_temp_c FROM pv_health_daily",
        ),
      ]);
      dailyRows = (dRes.results || []) as unknown as DailySummaryRow[];
      existingHealthRows = (hRes.results || []) as unknown as PvHealthDailyExpected[];
    } catch {
      return existingHealthRows;
    }
  }

  const existingDates = new Set(existingHealthRows.map((r) => r.jst_date));
  const missingRecentDates = dailyRows
    .filter(
      (d) =>
        typeof d.samples === "number" &&
        d.samples >= 480 &&
        d.jst_date >= WARRANTY_START_DATE &&
        d.jst_date < todayJst &&
        !existingDates.has(d.jst_date),
    )
    .map((d) => d.jst_date)
    .filter((dt) => {
      const age = isoDateDiffDays(dt, todayJst);
      return age >= 1 && age <= 90;
    });

  if (missingRecentDates.length === 0) {
    return existingHealthRows;
  }

  const maxAge = Math.max(...missingRecentDates.map((d) => isoDateDiffDays(d, todayJst)));
  const hourly = await fetchOpenMeteoRadiationHistory(
    cfg.latitude,
    cfg.longitude,
    Math.min(92, Math.max(14, maxAge + 2)),
    1800,
  );
  if (!hourly) return existingHealthRows;

  const computedMap = computeDailyExpectedFromHourly(
    hourly,
    cfg.latitude,
    cfg.longitude,
    cfg.timezoneOffsetMinutes ?? 540,
  );

  const stmts: D1PreparedStatement[] = [];
  const merged = new Map<string, PvHealthDailyExpected>(
    existingHealthRows.map((r) => [r.jst_date, r]),
  );

  for (const dt of missingRecentDates) {
    const row = computedMap.get(dt);
    if (!row) continue;
    merged.set(dt, row);
    stmts.push(
      db
        .prepare(UPSERT_PV_HEALTH_DAILY_SQL)
        .bind(
          row.jst_date,
          row.pv1_exp_kwh,
          row.pv2_exp_kwh,
          row.pv3_exp_kwh,
          row.pv4_exp_kwh,
          row.ghi_kwh_m2,
          row.avg_day_temp_c,
          "open-meteo-forecast",
          nowSec,
        ),
    );
  }

  if (stmts.length > 0) {
    try {
      await execBatched(db, stmts);
    } catch (err) {
      console.error("Failed to upsert pv_health_daily:", err);
    }
  }

  return Array.from(merged.values());
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}
