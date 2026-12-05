/**
 * EP CUBE 蓄電池 (48S LFP: 16S × 3モジュール / 定格 13.3kWh) 劣化・セル誤差解析モジュール
 *
 * 監視観点:
 *   1. 容量劣化 (SOH): Modbus 実容量レジスタ 0x5046 (batt_cap_kwh) と低負荷時換算容量 (batt_kwh ÷ SOC)、
 *      および累計等価サイクル数・充放電電力量の日別推移
 *   2. セル均等度 (ΔmV): LFP特有の充電末期/放電末期 (KNEE: SOC>85% or <20%) のみで生じる一時的電位差と、
 *      平坦域 (MID: SOC 20〜85%) での定常偏差・内部抵抗由来乖離を分離評価
 *   3. 高誤差セルの記録: 48セル個別の長期バイアス・突出回数・ピーク偏差イベント (#01〜#48) を永続記録
 */

export type BmsHealthStatus = "HEALTHY" | "WATCH" | "CHECK" | "COLLECTING";
export type BmsBand = "MID" | "KNEE";

export const BMS_CELL_COUNT = 48;
export const BMS_CELLS_PER_MODULE = 16;
export const BMS_RATED_CAP_KWH_DEFAULT = 13.3;

export const BMS_PLATEAU_SOC_MIN = 20;
export const BMS_PLATEAU_SOC_MAX = 85;
export const BMS_HIT_MIN_DELTA_MV = 15;
export const BMS_EVENT_KNEE_MIN_DELTA_MV = 30;
export const BMS_EVENT_MID_MIN_DELTA_MV = 15;
export const BMS_EVENT_BUCKET_SEC = 10800; // 3時間エピソードごとにピーク記録
export const BMS_SNAPSHOT_ANOMALY_COOLDOWN_SEC = 120;

export const SOH_HEALTHY_PCT = 90;
export const SOH_WATCH_PCT = 80;
export const MID_DELTA_HEALTHY_MV = 15;
export const MID_DELTA_WATCH_MV = 30;

export interface BmsDailyHealthPoint {
  date: string;
  capKwh: number | null;
  sohPct: number | null;
  impliedCapKwh: number | null;
  deltaAvgMv: number | null;
  deltaMidAvgMv: number | null;
  deltaMaxMv: number | null;
  deltaMaxSoc: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  chgKwh: number;
  dischgKwh: number;
}

export interface BmsCellLifetimeStat {
  cell: number;
  module: number;
  sampleCount: number;
  midAvgAbsDevMv: number;
  kneeAvgAbsDevMv: number;
  biasAvgMv: number;
  maxHits: number;
  minHits: number;
  peakDiffMv: number;
  peakMv: number | null;
  peakSoc: number | null;
  peakBattW: number | null;
  peakTs: number | null;
}

export interface BmsCellEventOutlier {
  cell: number;
  diffMv: number;
  mv: number;
}

export interface BmsCellAnomalyEvent {
  ts: number;
  jstDate: string;
  band: BmsBand;
  deltaMv: number;
  soc: number | null;
  battW: number | null;
  tempAvgC: number | null;
  maxCell: number;
  maxMv: number;
  minCell: number;
  minMv: number;
  medianMv: number;
  outliers: BmsCellEventOutlier[];
}

export interface BmsHealthPayload {
  ratedCapKwh: number;
  latestCapKwh: number | null;
  firstCapKwh: number | null;
  sohPct: number | null;
  impliedCapKwh: number | null;
  sohStatus: BmsHealthStatus;
  midDeltaStatus: BmsHealthStatus;
  totalChargeKwh: number;
  totalDischargeKwh: number;
  equivalentCycles: number;
  roundTripEffPct: number | null;
  midPlateauAvgDeltaMv: number | null;
  midPlateauMaxDeltaMv: number | null;
  kneeMaxDeltaMv: number | null;
  totalSnapshotsAnalyzed: number;
  eventCount: number;
  dailyHistory: BmsDailyHealthPoint[];
  cellStats: BmsCellLifetimeStat[];
  events: BmsCellAnomalyEvent[];
}

export interface AnalyzedBmsSnapshot {
  ts: number;
  jstDate: string;
  band: BmsBand;
  deltaMv: number;
  minMv: number;
  maxMv: number;
  medianMv: number;
  minCell: number;
  maxCell: number;
  soc: number | null;
  battW: number | null;
  tempAvgC: number | null;
  diffs: number[];
  outliers: BmsCellEventOutlier[];
  isRecordableEvent: boolean;
  bucketKey: string;
}

export function getCellModuleNumber(cell1Based: number): number {
  return Math.floor((Math.max(1, cell1Based) - 1) / BMS_CELLS_PER_MODULE) + 1;
}

export function classifyBmsSohStatus(
  sohPct: number | null,
  hasData: boolean,
): BmsHealthStatus {
  if (!hasData || sohPct === null || !Number.isFinite(sohPct)) {
    return "COLLECTING";
  }
  if (sohPct >= SOH_HEALTHY_PCT) return "HEALTHY";
  if (sohPct >= SOH_WATCH_PCT) return "WATCH";
  return "CHECK";
}

export function classifyMidDeltaStatus(
  deltaMv: number | null,
): BmsHealthStatus {
  if (deltaMv === null || !Number.isFinite(deltaMv)) {
    return "COLLECTING";
  }
  if (deltaMv <= MID_DELTA_HEALTHY_MV) return "HEALTHY";
  if (deltaMv <= MID_DELTA_WATCH_MV) return "WATCH";
  return "CHECK";
}

export function analyzeBmsCellSnapshot(params: {
  ts: number;
  cellsMv: number[];
  soc: number | null;
  battW: number | null;
  tempAvgC: number | null;
  tzSec?: number;
}): AnalyzedBmsSnapshot | null {
  const { ts, cellsMv, soc, battW, tempAvgC, tzSec = 32400 } = params;
  if (!Array.isArray(cellsMv) || cellsMv.length !== BMS_CELL_COUNT) {
    return null;
  }

  let minMv = cellsMv[0];
  let maxMv = cellsMv[0];
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < cellsMv.length; i++) {
    const v = cellsMv[i];
    if (!Number.isFinite(v) || v <= 0) return null;
    if (v < minMv) {
      minMv = v;
      minIdx = i;
    }
    if (v > maxMv) {
      maxMv = v;
      maxIdx = i;
    }
  }

  const sorted = [...cellsMv].sort((a, b) => a - b);
  const medianRaw = (sorted[23] + sorted[24]) / 2;
  const medianMv = Math.round(medianRaw);
  const deltaMv = maxMv - minMv;

  const isMid =
    typeof soc === "number" &&
    Number.isFinite(soc) &&
    soc >= BMS_PLATEAU_SOC_MIN &&
    soc <= BMS_PLATEAU_SOC_MAX;
  const band: BmsBand = isMid ? "MID" : "KNEE";

  const diffs = new Array<number>(BMS_CELL_COUNT);
  const ranked: BmsCellEventOutlier[] = [];
  for (let i = 0; i < BMS_CELL_COUNT; i++) {
    const d = Math.round(cellsMv[i] - medianRaw);
    diffs[i] = d;
    ranked.push({ cell: i + 1, diffMv: d, mv: cellsMv[i] });
  }
  ranked.sort((a, b) => Math.abs(b.diffMv) - Math.abs(a.diffMv));
  const outliers = ranked.slice(0, 3);

  const isRecordableEvent = isMid
    ? deltaMv >= BMS_EVENT_MID_MIN_DELTA_MV
    : deltaMv >= BMS_EVENT_KNEE_MIN_DELTA_MV;

  const jstDate = new Date((ts + tzSec) * 1000).toISOString().slice(0, 10);
  const bucketKey = `${Math.floor(ts / BMS_EVENT_BUCKET_SEC)}:${band}`;

  return {
    ts,
    jstDate,
    band,
    deltaMv,
    minMv,
    maxMv,
    medianMv,
    minCell: minIdx + 1,
    maxCell: maxIdx + 1,
    soc: typeof soc === "number" && Number.isFinite(soc) ? Math.round(soc) : null,
    battW:
      typeof battW === "number" && Number.isFinite(battW)
        ? Math.round(battW)
        : null,
    tempAvgC:
      typeof tempAvgC === "number" && Number.isFinite(tempAvgC)
        ? Math.round(tempAvgC * 10) / 10
        : null,
    diffs,
    outliers,
    isRecordableEvent,
    bucketKey,
  };
}

export function buildEmptyBmsHealthPayload(
  ratedCapKwh = BMS_RATED_CAP_KWH_DEFAULT,
): BmsHealthPayload {
  return {
    ratedCapKwh,
    latestCapKwh: null,
    firstCapKwh: null,
    sohPct: null,
    impliedCapKwh: null,
    sohStatus: "COLLECTING",
    midDeltaStatus: "COLLECTING",
    totalChargeKwh: 0,
    totalDischargeKwh: 0,
    equivalentCycles: 0,
    roundTripEffPct: null,
    midPlateauAvgDeltaMv: null,
    midPlateauMaxDeltaMv: null,
    kneeMaxDeltaMv: null,
    totalSnapshotsAnalyzed: 0,
    eventCount: 0,
    dailyHistory: [],
    cellStats: Array.from({ length: BMS_CELL_COUNT }, (_, i) => ({
      cell: i + 1,
      module: getCellModuleNumber(i + 1),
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
    })),
    events: [],
  };
}
