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

export interface BmsTempHistoryPoint {
  ts: number;
  temps: number[];
  pcsTemps?: number[];
  outdoorTempC?: number | null;
}

export interface PreheatRegBlockDump {
  addrHex: string;
  addr: number;
  values: number[];
}

export interface PreheatRegDiffEntry {
  regHex: string;
  label: string;
  baseline: number;
  actual: number;
}

export interface PreheatRegDumpPayload {
  capturedAt: number;
  pcsTempsC?: number[];
  blocks: PreheatRegBlockDump[];
  diffs: PreheatRegDiffEntry[];
}

export interface BmsPreheatEvent {
  startTs: number;
  endTs: number;
  jstDate: string;
  mode: number | null;
  durationMin: number;
  avgExcessW: number;
  avgExtraW: number;
  peakExtraW: number;
  tempMinC: number | null;
  tempMaxC: number | null;
  pcsTempMinC: number | null;
  outdoorTempC: number | null;
  startSoc: number | null;
  endSoc: number | null;
  regDumpJson: string | null;
  regCapturedAt: number | null;
  note: string | null;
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
  tempHistory?: BmsTempHistoryPoint[];
  preheatEvents?: BmsPreheatEvent[];
}

export interface BmsLiveCellSnapshot {
  packV: number | null;
  cellAvgMv: number | null;
  cellsMv: number[];
  minMv: number | null;
  maxMv: number | null;
  avgMv: number | null;
  minCellIdx: number;
  tempsC?: number[];
  pcsTempsC?: number[];
  outdoorTempC?: number | null;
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

export const BMS_MIN_OBSERVED_DAYS_FOR_SLOPE = 180;
export const BMS_MIN_CAP_DROP_KWH_FOR_SLOPE = 0.3;
export const LFP_TYPICAL_CYCLE_LIFE_MIN = 4000;
export const LFP_TYPICAL_CYCLE_LIFE_MAX = 6000;

export interface BmsLifespanProjection {
  flowActiveDays: number;
  bmsSampleDays: number;
  bmsSpanDays: number;
  firstBmsDate: string | null;
  latestBmsDate: string | null;
  capDeltaKwh: number | null;
  cyclesPerDay: number | null;
  annualCyclesObserved: number | null;
  cycleOnlyYearsMin: number | null;
  cycleOnlyYearsMax: number | null;
  hasReliableObservedSlope: boolean;
  observedAnnualFadePct: number | null;
  projectedYearsTo80Pct: number | null;
  projectedYearsTo70Pct: number | null;
  projectedYear80: number | null;
  projectedYear70: number | null;
}

/**
 * 蓄電池の実測履歴から稼働ペース・容量推移・外挿予測可否を算出する。
 * Modbus 実容量 (0x5046) は 0.1 kWh (= 約0.75% SOH) 刻みのため、
 * 180日以上かつ 0.3 kWh 以上の変化が観測されるまでは単発ステップの誤外挿を抑止する。
 */
export function computeBmsLifespanProjection(
  health: BmsHealthPayload,
): BmsLifespanProjection {
  const flowActiveDays = health.dailyHistory.filter(
    (d) => d.chgKwh > 0 || d.dischgKwh > 0,
  ).length;
  const bmsDays = health.dailyHistory.filter((d) => d.capKwh !== null);
  const bmsSampleDays = bmsDays.length;
  const firstBmsDate = bmsDays[0]?.date ?? null;
  const latestBmsDate = bmsDays[bmsDays.length - 1]?.date ?? null;

  let bmsSpanDays = 0;
  if (firstBmsDate && latestBmsDate) {
    const startMs = Date.parse(`${firstBmsDate}T00:00:00Z`);
    const endMs = Date.parse(`${latestBmsDate}T00:00:00Z`);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
      bmsSpanDays = Math.round((endMs - startMs) / 86400000) + 1;
    }
  }

  const capDeltaKwh =
    health.firstCapKwh !== null && health.latestCapKwh !== null
      ? Math.round((health.latestCapKwh - health.firstCapKwh) * 100) / 100
      : null;

  const cyclesPerDay =
    flowActiveDays > 0 && health.equivalentCycles > 0
      ? Math.round((health.equivalentCycles / flowActiveDays) * 100) / 100
      : null;
  const annualCyclesObserved =
    cyclesPerDay !== null ? Math.round(cyclesPerDay * 365) : null;

  const cycleOnlyYearsMin =
    annualCyclesObserved !== null && annualCyclesObserved > 0
      ? Math.round(
          (Math.max(0, LFP_TYPICAL_CYCLE_LIFE_MIN - health.equivalentCycles) /
            annualCyclesObserved) *
            10,
        ) / 10
      : null;
  const cycleOnlyYearsMax =
    annualCyclesObserved !== null && annualCyclesObserved > 0
      ? Math.round(
          (Math.max(0, LFP_TYPICAL_CYCLE_LIFE_MAX - health.equivalentCycles) /
            annualCyclesObserved) *
            10,
        ) / 10
      : null;

  const hasReliableObservedSlope =
    bmsSpanDays >= BMS_MIN_OBSERVED_DAYS_FOR_SLOPE &&
    capDeltaKwh !== null &&
    capDeltaKwh <= -BMS_MIN_CAP_DROP_KWH_FOR_SLOPE &&
    health.ratedCapKwh > 0 &&
    health.sohPct !== null;

  let observedAnnualFadePct: number | null = null;
  let projectedYearsTo80Pct: number | null = null;
  let projectedYearsTo70Pct: number | null = null;
  let projectedYear80: number | null = null;
  let projectedYear70: number | null = null;

  if (hasReliableObservedSlope && capDeltaKwh !== null && health.sohPct !== null) {
    const annualDropKwh = (-capDeltaKwh / bmsSpanDays) * 365;
    observedAnnualFadePct =
      Math.round(((annualDropKwh / health.ratedCapKwh) * 100) * 100) / 100;
    if (observedAnnualFadePct > 0) {
      projectedYearsTo80Pct =
        health.sohPct <= 80
          ? 0
          : Math.round(((health.sohPct - 80) / observedAnnualFadePct) * 10) / 10;
      projectedYearsTo70Pct =
        health.sohPct <= 70
          ? 0
          : Math.round(((health.sohPct - 70) / observedAnnualFadePct) * 10) / 10;
      const baseYear = latestBmsDate
        ? Number(latestBmsDate.slice(0, 4))
        : new Date().getUTCFullYear();
      if (Number.isFinite(baseYear)) {
        projectedYear80 = Math.round(baseYear + projectedYearsTo80Pct);
        projectedYear70 = Math.round(baseYear + projectedYearsTo70Pct);
      }
    }
  }

  return {
    flowActiveDays,
    bmsSampleDays,
    bmsSpanDays,
    firstBmsDate,
    latestBmsDate,
    capDeltaKwh,
    cyclesPerDay,
    annualCyclesObserved,
    cycleOnlyYearsMin,
    cycleOnlyYearsMax,
    hasReliableObservedSlope,
    observedAnnualFadePct,
    projectedYearsTo80Pct,
    projectedYearsTo70Pct,
    projectedYear80,
    projectedYear70,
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
    tempHistory: [],
    preheatEvents: [],
  };
}

/** 充電準備機能（予熱・加温）作動時に取得する Modbus 生レジスタ8ブロック */
export const PREHEAT_REG_BLOCKS: ReadonlyArray<{
  addr: number;
  addrHex: string;
  count: number;
  label: string;
}> = [
  { addr: 0x0510, addrHex: "0x0510", count: 16, label: "System 1 (Mode/SOC/Flags)" },
  { addr: 0x0540, addrHex: "0x0540", count: 16, label: "System 2 (Load/Solar/Daily)" },
  { addr: 0x0580, addrHex: "0x0580", count: 16, label: "System 3 (Batt/PCS Power)" },
  { addr: 0x3010, addrHex: "0x3010", count: 16, label: "PCS Status & Temps (0x3018-1C)" },
  { addr: 0x3020, addrHex: "0x3020", count: 16, label: "PCS Flags & AC L1/L2" },
  { addr: 0x5000, addrHex: "0x5000", count: 16, label: "BMS Control Flags" },
  { addr: 0x5020, addrHex: "0x5020", count: 16, label: "BMS Pack V & Batt W" },
  { addr: 0x5100, addrHex: "0x5100", count: 16, label: "BMS Temp Summary & Flags" },
];

/** 通常運転時 (2026-12-30 日中スキャン確認) の静的ベースライン値 */
export const CALM_REG_BASELINE: ReadonlyArray<{
  addr: number;
  regHex: string;
  label: string;
  baseline: number;
}> = [
  { addr: 0x0510, regHex: "0x0510", label: "Sys modules", baseline: 4 },
  { addr: 0x0511, regHex: "0x0511", label: "Sys 0511", baseline: 1 },
  { addr: 0x0512, regHex: "0x0512", label: "Sys 0512", baseline: 1 },
  { addr: 0x0514, regHex: "0x0514", label: "Sys 0514", baseline: 83 },
  { addr: 0x051a, regHex: "0x051A", label: "Sys flag 051A", baseline: 2 },
  { addr: 0x051b, regHex: "0x051B", label: "Sys flag 051B", baseline: 2 },
  { addr: 0x051c, regHex: "0x051C", label: "Sys flag 051C", baseline: 2 },
  { addr: 0x3012, regHex: "0x3012", label: "PCS flag 3012", baseline: 1 },
  { addr: 0x3013, regHex: "0x3013", label: "PCS flag 3013", baseline: 1 },
  { addr: 0x301d, regHex: "0x301D", label: "PCS flag 301D", baseline: 0 },
  { addr: 0x301e, regHex: "0x301E", label: "PCS flag 301E", baseline: 1 },
  { addr: 0x301f, regHex: "0x301F", label: "PCS flag 301F", baseline: 1 },
  { addr: 0x3020, regHex: "0x3020", label: "PCS flag 3020", baseline: 1 },
  { addr: 0x3021, regHex: "0x3021", label: "PCS flag 3021", baseline: 0 },
  { addr: 0x3022, regHex: "0x3022", label: "PCS flag 3022", baseline: 1 },
  { addr: 0x3023, regHex: "0x3023", label: "PCS flag 3023", baseline: 0 },
  { addr: 0x3024, regHex: "0x3024", label: "PCS flag 3024", baseline: 0 },
  { addr: 0x3027, regHex: "0x3027", label: "PCS flag 3027", baseline: 2 },
  { addr: 0x3028, regHex: "0x3028", label: "PCS flag 3028", baseline: 1 },
  { addr: 0x3029, regHex: "0x3029", label: "PCS flag 3029", baseline: 2 },
  { addr: 0x5000, regHex: "0x5000", label: "BMS info 5000", baseline: 522 },
  { addr: 0x5001, regHex: "0x5001", label: "BMS flag 5001", baseline: 4 },
  { addr: 0x5002, regHex: "0x5002", label: "BMS flag 5002", baseline: 2 },
  { addr: 0x5003, regHex: "0x5003", label: "BMS flag 5003", baseline: 251 },
  { addr: 0x5004, regHex: "0x5004", label: "BMS flag 5004", baseline: 11 },
];

export function computePreheatRegDiffs(
  blocks: ReadonlyArray<PreheatRegBlockDump>,
): PreheatRegDiffEntry[] {
  const byAddr = new Map<number, number>();
  for (const blk of blocks) {
    if (!blk || !Array.isArray(blk.values)) continue;
    for (let i = 0; i < blk.values.length; i++) {
      byAddr.set(blk.addr + i, blk.values[i]);
    }
  }
  const diffs: PreheatRegDiffEntry[] = [];
  for (const ref of CALM_REG_BASELINE) {
    const actual = byAddr.get(ref.addr);
    if (typeof actual === "number" && actual !== ref.baseline) {
      diffs.push({
        regHex: ref.regHex,
        label: ref.label,
        baseline: ref.baseline,
        actual,
      });
    }
  }
  return diffs;
}

export function parsePreheatRegDump(
  raw: string | null | undefined,
): PreheatRegDumpPayload | null {
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw) as Partial<PreheatRegDumpPayload>;
    if (!obj || typeof obj !== "object" || !Array.isArray(obj.blocks)) return null;
    const blocks = obj.blocks.filter(
      (b): b is PreheatRegBlockDump =>
        Boolean(b && typeof b.addr === "number" && Array.isArray(b.values)),
    );
    const diffs = Array.isArray(obj.diffs)
      ? obj.diffs
      : computePreheatRegDiffs(blocks);
    return {
      capturedAt: typeof obj.capturedAt === "number" ? obj.capturedAt : 0,
      pcsTempsC: Array.isArray(obj.pcsTempsC)
        ? obj.pcsTempsC.filter((v): v is number => typeof v === "number")
        : undefined,
      blocks,
      diffs,
    };
  } catch {
    return null;
  }
}
