import React from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  DEFAULT_BUY_TARIFF,
  POST_SWITCH_BASE_FEE_YEN,
  POST_SWITCH_UNIT_YEN_PER_KWH,
  calcMonthlyBillSavingYen,
  type BuyTariffConfig,
} from "./tariff";
import {
  CANATARO_BASE_SIMULATION,
  WARRANTY_START_DATE,
  getAnnualDegradationFactor,
} from "./pvHealth";
import { CSS_VAR } from "./theme";
import { ScrambleNum, ScrambleText } from "./randomText";

// 月別の推定発電量 (kWh)
const MONTHLY_EST_KWH: Record<number, number> = Object.fromEntries(
  CANATARO_BASE_SIMULATION.map((m) => [m.month, m.estimatedKwh]),
);

const DAYS_IN_MONTH: Record<number, number> = {
  1: 31,
  2: 28,
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

// 月別実績として採用する最小観測日数
const FULL_MONTH_MIN_DAYS = 15;

interface PreMoveBillingEntry {
  ym: string;
  days: number;
  kwh: number;
}

// 引っ越し前住宅の東京電力実測CSV実績 (2024/11〜2026/09)
const PRE_MOVE_TEPCO_USAGE: readonly PreMoveBillingEntry[] = [
  { ym: "2024/11", days: 31, kwh: 289 },
  { ym: "2024/12", days: 30, kwh: 269 },
  { ym: "2025/01", days: 31, kwh: 383 },
  { ym: "2025/02", days: 31, kwh: 430 },
  { ym: "2025/03", days: 28, kwh: 418 },
  { ym: "2025/04", days: 31, kwh: 318 },
  { ym: "2025/05", days: 30, kwh: 266 },
  { ym: "2025/06", days: 31, kwh: 301 },
  { ym: "2025/07", days: 30, kwh: 481 },
  { ym: "2025/08", days: 31, kwh: 576 },
  { ym: "2025/09", days: 31, kwh: 561 },
  { ym: "2025/10", days: 30, kwh: 352 },
  { ym: "2025/11", days: 31, kwh: 305 },
  { ym: "2025/12", days: 30, kwh: 316 },
  { ym: "2026/01", days: 31, kwh: 378 },
  { ym: "2026/02", days: 31, kwh: 420 },
  { ym: "2026/03", days: 28, kwh: 349 },
  { ym: "2026/04", days: 31, kwh: 308 },
  { ym: "2026/05", days: 30, kwh: 251 },
  { ym: "2026/06", days: 31, kwh: 275 },
  { ym: "2026/07", days: 30, kwh: 375 },
  { ym: "2026/08", days: 31, kwh: 519 },
  { ym: "2026/09", days: 27, kwh: 337 },
];

/**
 * 古い順から指数重み w_i = 2^i を与えて直近重視の加重平均を求める
 */
function weightedRecentAverage(valuesOldestFirst: number[]): number {
  if (valuesOldestFirst.length === 0) return 0;
  let weightedSum = 0;
  let weightTotal = 0;
  for (let i = 0; i < valuesOldestFirst.length; i++) {
    const w = 2 ** i;
    weightedSum += valuesOldestFirst[i] * w;
    weightTotal += w;
  }
  return weightTotal > 0 ? weightedSum / weightTotal : valuesOldestFirst[0];
}

export interface SellPriceTier {
  startYear: number;
  endYear: number | null;
  priceYenPerKwh: number;
}

export interface PaybackData {
  targetYen: number;
  initialCostYen: number;
  subsidyYen: number;
  sellPriceSchedule?: SellPriceTier[];
  buyTariff?: BuyTariffConfig;
  startYm?: string;
  sellStartDate?: string;
  selfConsumeRatio?: number;
  totalSolarKwh: number;
  totalSellKwh: number;
  totalBuyKwh?: number;
  totalSelfKwh?: number;
  totalSellYen?: number;
  totalBenefitYen: number;
  activeDays: number;
  firstDate: string | null;
  byYearMonth: Record<
    string,
    {
      solarKwh: number;
      sellKwh: number;
      buyKwh?: number;
      selfKwh?: number;
      sellYen?: number;
      benefitYen: number;
      days: number;
    }
  >;
}

const DEFAULT_TIERS: SellPriceTier[] = [
  { startYear: 1, endYear: 4, priceYenPerKwh: 24 },
  { startYear: 5, endYear: 10, priceYenPerKwh: 8.3 },
  { startYear: 11, endYear: null, priceYenPerKwh: 8.5 },
];

// 回収実績・回収計画はともに緑系 (USE 緑維持)
const PAYBACK_ACTUAL_FILL = CSS_VAR.use;
const PAYBACK_STROKE = CSS_VAR.useStroke;
const PAYBACK_PLAN_FILL = CSS_VAR.useStroke;
const PAYBACK_TEXT = CSS_VAR.use;

// 売電実績・売電計画は SUMMARY の SELL と同じ青系 (SELL 青維持)
const SELL_ACTUAL_FILL = CSS_VAR.sell;
const SELL_STROKE = CSS_VAR.sellStroke;
const SELL_PLAN_FILL = CSS_VAR.sellStroke;
const SELL_TEXT = CSS_VAR.sell;

function getSellPriceForYear(tiers: SellPriceTier[], yr: number): number {
  const list = tiers && tiers.length > 0 ? tiers : DEFAULT_TIERS;
  for (const t of list) {
    if (yr >= t.startYear && (t.endYear === null || yr <= t.endYear)) {
      return t.priceYenPerKwh;
    }
  }
  return list[list.length - 1]?.priceYenPerKwh ?? 8.5;
}

interface YearlyMilestonePoint {
  yearIndex: number;
  label: string;
  subLabel: string;
  sellPriceYen: number;
  annualPlanYen: number;
  actualCumMan: number; // 万円単位 (現在までの回収実績: 左棒下段)
  projectedDeltaMan: number; // 万円単位 (回収計画の積み増し分: 左棒上段)
  projectedCumMan: number; // 万円単位 (現在の実績ペースでの予測合計)
  actualCumYen: number;
  projectedCumYen: number;
  sellActualCumMan: number; // 万円単位 (現在までの売電実績: 右棒下段)
  sellProjectedDeltaMan: number; // 万円単位 (売電計画の積み増し分: 右棒上段)
  sellProjectedCumMan: number; // 万円単位 (累計売電予測)
  sellActualCumYen: number;
  sellProjectedCumYen: number;
  remainingProjYen: number;
  pctOfTarget: number;
  isBreakEvenYear: boolean;
}

interface TooltipPayloadItem {
  payload?: YearlyMilestonePoint;
}

function formatCompactYen(yen: number): string {
  if (yen >= 1_000_000) {
    const m = (yen / 1_000_000)
      .toFixed(2)
      .replace(/\.00$/, "")
      .replace(/(\.\d)0$/, "$1");
    return `¥${m}M`;
  }
  if (yen >= 1_000) {
    return `¥${Math.round(yen / 1_000)}k`;
  }
  return `¥${Math.round(yen)}`;
}

/** 軸目盛・年別マイルストーン用: ドット含めて最大3文字 (例: ¥1.73M → ¥1.7M, ¥550k, ¥0) */
export function formatAxisCompactYen(yen: number): string {
  if (yen >= 10_000_000) {
    return `¥${Math.round(yen / 1_000_000)}M`;
  }
  if (yen >= 1_000_000) {
    const m = (Math.round(yen / 100_000) / 10).toFixed(1).replace(/\.0$/, "");
    return `¥${m}M`;
  }
  if (yen >= 1_000) {
    return `¥${Math.round(yen / 1_000)}k`;
  }
  return `¥${Math.round(yen)}`;
}

function SplitLegendSwatch({
  actualFill,
  planFill,
  stroke,
}: {
  actualFill: string;
  planFill: string;
  stroke: string;
}) {
  return (
    <svg
      className="payback-legend-split"
      width="12"
      height="12"
      viewBox="0 0 12 12"
      aria-hidden="true"
    >
      {/* 左上 (白抜き側 = PLAN): 半透明塗り + 点線枠 */}
      <polygon points="1,11 1,1 11,1" fill={planFill} fillOpacity={0.35} />
      <path
        d="M 1 10.5 V 1 H 10.5"
        fill="none"
        stroke={stroke}
        strokeWidth="1.2"
        strokeDasharray="2.2 1.6"
      />
      {/* 右下 (塗り側 = ACTUAL): べた塗り + 実線枠 */}
      <polygon points="1,11 11,1 11,11" fill={actualFill} />
      <path
        d="M 1.5 11 H 11 V 1.5"
        fill="none"
        stroke={stroke}
        strokeWidth="1.2"
      />
    </svg>
  );
}

function CustomPaybackTooltip({
  active,
  payload,
  targetYen,
}: {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  targetYen: number;
}) {
  if (!active || !payload || !payload.length || !payload[0].payload) {
    return null;
  }
  const p = payload[0].payload;
  return (
    <div className="sim-tooltip">
      <div className="sim-tooltip-title">
        {p.label}年 ({p.subLabel})
        {p.isBreakEvenYear ? (
          <span className="sim-tooltip-tag is-breakeven">ペイ達成予測</span>
        ) : null}
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">SELL ACTUAL:</span>
        <span className="sim-tooltip-sell">
          ¥{p.sellActualCumYen.toLocaleString("ja-JP")}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">SELL PLAN:</span>
        <span className="sim-tooltip-sell-plan">
          ¥{p.sellProjectedCumYen.toLocaleString("ja-JP")}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">PAYBACK ACTUAL:</span>
        <span className="sim-tooltip-actual">
          ¥{p.actualCumYen.toLocaleString("ja-JP")}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">PAYBACK PLAN:</span>
        <span className="sim-tooltip-payback-plan">
          ¥{p.projectedCumYen.toLocaleString("ja-JP")} ({p.pctOfTarget.toFixed(0)}%)
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">TO TARGET:</span>
        <span className="sim-tooltip-est">
          {p.projectedCumYen >= targetYen
            ? `+¥${(p.projectedCumYen - targetYen).toLocaleString("ja-JP")} (SURPLUS)`
            : `¥${p.remainingProjYen.toLocaleString("ja-JP")} left`}
        </span>
      </div>
    </div>
  );
}

export interface MonthlyBaselineProfile {
  month: number;
  loadKwh: number;
  solarBaseKwh: number;
  loadSource: "actual" | "csv";
  solarSource: "actual" | "canataro";
  loadSampleCount: number;
  solarSampleCount: number;
}

export interface ComputedPaybackModel {
  targetYen: number;
  initialCostYen: number;
  subsidyYen: number;
  tiers: SellPriceTier[];
  startYear: number;
  startMonth: number;
  startDay: number;
  sellStartDate: string;
  sellStartYear: number;
  sellStartMonth: number;
  observedDailyBuyKwh: number;
  monthlyProfiles: Record<number, MonthlyBaselineProfile>;
  points: YearlyMilestonePoint[];
  annualSellKwhByYear: Record<number, number>;
  planBreakEvenYear: number;
  planBreakEvenMonth: number;
  planYearsPart: number;
  planMonthsPart: number;
  actualSellYen: number;
}

/**
 * 実績加重平均・CSV消費基準・日平均残存買電・2027/10契約切替を反映した年間/月次回収予測を算出する
 */
export function computePaybackModel(
  payback: PaybackData,
  buyTariff: BuyTariffConfig,
  currentYear: number,
  currentMonth: number,
): ComputedPaybackModel {
  const targetYen = payback.targetYen || 1100000;
  const initialCostYen = payback.initialCostYen || 3500000;
  const subsidyYen = payback.subsidyYen || 2400000;
  const tiers =
    payback.sellPriceSchedule && payback.sellPriceSchedule.length > 0
      ? payback.sellPriceSchedule
      : DEFAULT_TIERS;

  // 導入開始年月 (SOLAR_START_YM・DB最古日付・月別実績のうち最も早い年月を使用)
  const ymCandidates: string[] = [];
  if (payback.startYm && /^\d{4}-\d{2}/.test(payback.startYm)) {
    ymCandidates.push(payback.startYm.slice(0, 7));
  }
  if (payback.firstDate && /^\d{4}-\d{2}/.test(payback.firstDate)) {
    ymCandidates.push(payback.firstDate.slice(0, 7));
  }
  for (const ymKey of Object.keys(payback.byYearMonth || {})) {
    if (/^\d{4}-\d{2}/.test(ymKey)) {
      ymCandidates.push(ymKey.slice(0, 7));
    }
  }
  ymCandidates.sort();
  const resolvedStartYm =
    ymCandidates[0] || `${currentYear}-${String(currentMonth).padStart(2, "0")}`;
  const startYear = Number(resolvedStartYm.slice(0, 4)) || currentYear;
  const startMonth = Number(resolvedStartYm.slice(5, 7)) || currentMonth;
  let startDay = 1;
  if (
    payback.firstDate &&
    payback.firstDate.startsWith(`${resolvedStartYm}-`) &&
    /^\d{4}-\d{2}-\d{2}$/.test(payback.firstDate)
  ) {
    startDay = Math.max(
      1,
      Math.min(31, Number(payback.firstDate.slice(8, 10)) || 1),
    );
  } else if (resolvedStartYm === WARRANTY_START_DATE.slice(0, 7)) {
    startDay = Number(WARRANTY_START_DATE.slice(8, 10)) || 28;
  }

  // 売電開始年月 (初期値 2027-04-01 → 2027-04)
  const sellStartDate = payback.sellStartDate || "2027-04-01";
  let sellStartYear = 2027;
  let sellStartMonth = 4;
  if (/^\d{4}-\d{2}/.test(sellStartDate)) {
    sellStartYear = Number(sellStartDate.slice(0, 4)) || 2027;
    sellStartMonth = Number(sellStartDate.slice(5, 7)) || 4;
  }
  const sellStartTotalMonths = sellStartYear * 12 + (sellStartMonth - 1);

  const sellPriceForCalendarYm = (calYear: number, calMonth: number): number => {
    const curTotalMonths = calYear * 12 + (calMonth - 1);
    if (curTotalMonths < sellStartTotalMonths) {
      return 0;
    }
    const fitOpYear = Math.floor((curTotalMonths - sellStartTotalMonths) / 12) + 1;
    return getSellPriceForYear(tiers, fitOpYear);
  };

  // 実測日平均買電量から想定ベース買電量を算出 (待機電力等により月〜35-40kWh程度発生する前提)
  const observedDailyBuyKwh =
    payback.activeDays > 0 && typeof payback.totalBuyKwh === "number" && payback.totalBuyKwh > 0
      ? Math.max(0.4, Math.min(8.0, payback.totalBuyKwh / payback.activeDays))
      : 1.2;

  const monthEntriesSorted = Object.entries(payback.byYearMonth || {}).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  const monthlyProfiles: Record<number, MonthlyBaselineProfile> = {};
  for (let m = 1; m <= 12; m++) {
    const stdDays = DAYS_IN_MONTH[m] || 30;
    const actualLoadSamples: number[] = [];
    const actualSolarSamples: number[] = [];

    for (const [ym, stat] of monthEntriesSorted) {
      const mNum = Number(ym.slice(5, 7));
      const yNum = Number(ym.slice(0, 4));
      if (mNum !== m || !stat || stat.days < FULL_MONTH_MIN_DAYS) continue;
      if (typeof stat.selfKwh === "number" && typeof stat.buyKwh === "number") {
        const monthlyLoad = ((stat.selfKwh + stat.buyKwh) / stat.days) * stdDays;
        if (Number.isFinite(monthlyLoad) && monthlyLoad > 0) {
          actualLoadSamples.push(monthlyLoad);
        }
      }
      if (stat.solarKwh > 0 && Number.isFinite(yNum)) {
        const deg = getAnnualDegradationFactor(yNum, m, startYear, startMonth);
        const year0Solar = ((stat.solarKwh / stat.days) * stdDays) / Math.max(0.5, deg);
        if (Number.isFinite(year0Solar) && year0Solar > 0) {
          actualSolarSamples.push(year0Solar);
        }
      }
    }

    const csvLoadSamples = PRE_MOVE_TEPCO_USAGE.filter(
      (row) => Number(row.ym.slice(5, 7)) === m && row.days > 0,
    ).map((row) => (row.kwh / row.days) * stdDays);

    const hasActualLoad = actualLoadSamples.length > 0;
    const loadKwh = hasActualLoad
      ? weightedRecentAverage(actualLoadSamples)
      : weightedRecentAverage(csvLoadSamples);
    const hasActualSolar = actualSolarSamples.length > 0;
    const solarBaseKwh = hasActualSolar
      ? weightedRecentAverage(actualSolarSamples)
      : MONTHLY_EST_KWH[m] ?? 500;

    monthlyProfiles[m] = {
      month: m,
      loadKwh,
      solarBaseKwh,
      loadSource: hasActualLoad ? "actual" : "csv",
      solarSource: hasActualSolar ? "actual" : "canataro",
      loadSampleCount: hasActualLoad ? actualLoadSamples.length : csvLoadSamples.length,
      solarSampleCount: hasActualSolar ? actualSolarSamples.length : 0,
    };
  }

  const currentYmKey = `${currentYear}-${String(currentMonth).padStart(2, "0")}`;

  const computeModeledMonthBenefit = (
    calYear: number,
    calMonth: number,
    daysInMonth: number,
    monthFraction: number,
  ): { totalYen: number; sellYen: number; sellKwh: number } => {
    if (monthFraction <= 0) return { totalYen: 0, sellYen: 0, sellKwh: 0 };
    const profile = monthlyProfiles[calMonth];
    const stdDays = DAYS_IN_MONTH[calMonth] || 30;
    const scale = (daysInMonth / stdDays) * monthFraction;
    const degFactor = getAnnualDegradationFactor(
      calYear,
      calMonth,
      startYear,
      startMonth,
    );
    const estLoad = (profile?.loadKwh ?? 350) * scale;
    const estGen =
      (profile?.solarBaseKwh ?? MONTHLY_EST_KWH[calMonth] ?? 500) * scale * degFactor;
    const buyFloor = Math.min(estLoad, observedDailyBuyKwh * daysInMonth * monthFraction);
    const estSelf = Math.min(estGen, Math.max(0, estLoad - buyFloor));
    const estBuy = Math.max(0, estLoad - estSelf);
    const estSell = Math.max(0, estGen - estSelf);
    const ym = `${calYear}-${String(calMonth).padStart(2, "0")}`;
    const selfSaving = calcMonthlyBillSavingYen(
      estBuy,
      estSelf,
      ym,
      buyTariff,
      monthFraction,
    );
    const sellPrice = sellPriceForCalendarYm(calYear, calMonth);
    const sellYen = estSell * sellPrice;
    return {
      totalYen: selfSaving + sellYen,
      sellYen,
      sellKwh: sellPrice > 0 ? estSell : 0,
    };
  };

  const plannedMonthBenefitDetail = (
    calYear: number,
    calMonth: number,
  ): { totalYen: number; sellYen: number; sellKwh: number } => {
    const daysInMonth =
      new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate() ||
      DAYS_IN_MONTH[calMonth] ||
      30;
    const ym = `${calYear}-${String(calMonth).padStart(2, "0")}`;
    const stat = payback.byYearMonth?.[ym];
    const sellPrice = sellPriceForCalendarYm(calYear, calMonth);
    const actualSellForMonth = stat
      ? typeof stat.sellYen === "number" && Number.isFinite(stat.sellYen)
        ? stat.sellYen
        : (stat.sellKwh || 0) * sellPrice
      : 0;

    if (stat && ym < currentYmKey) {
      return {
        totalYen: stat.benefitYen || 0,
        sellYen: actualSellForMonth,
        sellKwh: sellPrice > 0 ? stat.sellKwh || 0 : 0,
      };
    }
    if (stat && ym === currentYmKey) {
      const recordedDays = Math.min(daysInMonth, Math.max(0, stat.days || 0));
      const remFraction = Math.max(0, daysInMonth - recordedDays) / daysInMonth;
      const fullForecast = computeModeledMonthBenefit(calYear, calMonth, daysInMonth, 1);
      return {
        totalYen: (stat.benefitYen || 0) + fullForecast.totalYen * remFraction,
        sellYen: actualSellForMonth + fullForecast.sellYen * remFraction,
        sellKwh:
          (sellPrice > 0 ? stat.sellKwh || 0 : 0) +
          fullForecast.sellKwh * remFraction,
      };
    }

    const monthFraction =
      calYear === startYear && calMonth === startMonth && startDay > 1
        ? Math.max(0, daysInMonth - startDay + 1) / daysInMonth
        : 1;
    return computeModeledMonthBenefit(calYear, calMonth, daysInMonth, monthFraction);
  };

  let cumPlanYen = 0;
  let paybackMonthsCount = 0;
  let planBreakEvenYear = startYear;
  let planBreakEvenMonth = startMonth;
  for (let step = 0; step < 360; step++) {
    const absM = startYear * 12 + (startMonth - 1) + step;
    const y = Math.floor(absM / 12);
    const m = (absM % 12) + 1;
    cumPlanYen += plannedMonthBenefitDetail(y, m).totalYen;
    paybackMonthsCount = step + 1;
    if (cumPlanYen >= targetYen) {
      planBreakEvenYear = y;
      planBreakEvenMonth = m;
      break;
    }
  }
  const planYearsPart = Math.floor(paybackMonthsCount / 12);
  const planMonthsPart = paybackMonthsCount % 12;

  const endYear = Math.min(
    startYear + 15,
    Math.max(startYear + 11, planBreakEvenYear + 1),
  );

  const fallbackSellYenFromMonths = Object.entries(payback.byYearMonth || {}).reduce(
    (sum, [ym, stat]) => {
      if (typeof stat.sellYen === "number" && Number.isFinite(stat.sellYen)) {
        return sum + stat.sellYen;
      }
      const y = Number(ym.slice(0, 4)) || startYear;
      const m = Number(ym.slice(5, 7)) || currentMonth;
      return sum + (stat.sellKwh || 0) * sellPriceForCalendarYm(y, m);
    },
    0,
  );
  const actualSellYen = Math.round(
    typeof payback.totalSellYen === "number" && Number.isFinite(payback.totalSellYen)
      ? payback.totalSellYen
      : fallbackSellYenFromMonths,
  );

  const points: YearlyMilestonePoint[] = [];
  const annualSellKwhByYear: Record<number, number> = {};
  let runningPlanYen = 0;
  let runningSellPlanYen = 0;

  const actualManFixed =
    Math.round((payback.totalBenefitYen / 10000) * 100) / 100;
  const sellManFixed = Math.round((actualSellYen / 10000) * 100) / 100;

  for (let calYear = startYear; calYear <= endYear; calYear++) {
    const firstMonth = calYear === startYear ? startMonth : 1;
    const lastMonth = 12;
    let yrPlanYen = 0;
    let yrSellPlanYen = 0;
    let yrSellKwh = 0;
    for (let m = firstMonth; m <= lastMonth; m++) {
      const detail = plannedMonthBenefitDetail(calYear, m);
      yrPlanYen += detail.totalYen;
      yrSellPlanYen += detail.sellYen;
      yrSellKwh += detail.sellKwh;
    }
    annualSellKwhByYear[calYear] = Math.round(yrSellKwh * 10) / 10;
    yrPlanYen = Math.round(yrPlanYen);
    yrSellPlanYen = Math.round(yrSellPlanYen);
    runningPlanYen += yrPlanYen;
    runningSellPlanYen += yrSellPlanYen;

    const yrSellPrice = sellPriceForCalendarYm(calYear, lastMonth);
    const planMan = Math.round((runningPlanYen / 10000) * 100) / 100;
    const deltaMan = Math.max(
      0,
      Math.round((planMan - actualManFixed) * 100) / 100,
    );
    const sellPlanMan = Math.round((runningSellPlanYen / 10000) * 100) / 100;
    const sellDeltaMan = Math.max(
      0,
      Math.round((sellPlanMan - sellManFixed) * 100) / 100,
    );
    const subLabel =
      calYear === startYear
        ? startMonth === 12
          ? startDay > 1
            ? `12/${startDay}〜`
            : "12月"
          : startDay > 1
            ? `${startMonth}/${startDay}〜12月`
            : `${startMonth}〜12月`
        : "1〜12月";

    points.push({
      yearIndex: calYear - startYear,
      label: String(calYear),
      subLabel,
      sellPriceYen: yrSellPrice,
      annualPlanYen: yrPlanYen,
      actualCumMan: actualManFixed,
      projectedDeltaMan: deltaMan,
      projectedCumMan: planMan,
      actualCumYen: payback.totalBenefitYen,
      projectedCumYen: runningPlanYen,
      sellActualCumMan: sellManFixed,
      sellProjectedDeltaMan: sellDeltaMan,
      sellProjectedCumMan: sellPlanMan,
      sellActualCumYen: actualSellYen,
      sellProjectedCumYen: runningSellPlanYen,
      remainingProjYen: Math.max(0, targetYen - runningPlanYen),
      pctOfTarget: (runningPlanYen / targetYen) * 100,
      isBreakEvenYear: calYear === planBreakEvenYear,
    });
  }

  return {
    targetYen,
    initialCostYen,
    subsidyYen,
    tiers,
    startYear,
    startMonth,
    startDay,
    sellStartDate,
    sellStartYear,
    sellStartMonth,
    observedDailyBuyKwh,
    monthlyProfiles,
    points,
    annualSellKwhByYear,
    planBreakEvenYear,
    planBreakEvenMonth,
    planYearsPart,
    planMonthsPart,
    actualSellYen,
  };
}

export function PaybackChartView({
  payback,
  buyTariff,
  currentYear,
  currentMonth,
}: {
  payback: PaybackData;
  buyTariff: BuyTariffConfig;
  currentYear: number;
  currentMonth: number;
}) {
  const [page, setPage] = React.useState(0);
  const [isNarrow, setIsNarrow] = React.useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 680px)").matches
      : false,
  );
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 680px)");
    const onChange = () => setIsNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const model = React.useMemo(
    () => computePaybackModel(payback, buyTariff, currentYear, currentMonth),
    [payback, buyTariff, currentYear, currentMonth],
  );
  const {
    targetYen,
    initialCostYen,
    subsidyYen,
    tiers,
    startYear,
    sellStartDate,
    sellStartYear,
    observedDailyBuyKwh,
    monthlyProfiles,
    points,
    planBreakEvenYear,
    planBreakEvenMonth,
    planYearsPart,
    planMonthsPart,
    actualSellYen,
  } = model;

  const targetMan = Math.round((targetYen / 10000) * 10) / 10;
  const maxYMan =
    Math.ceil(
      Math.max(
        targetMan * 1.22,
        ...points.map((pt) =>
          Math.max(
            pt.actualCumMan,
            pt.projectedCumMan,
            pt.sellActualCumMan,
            pt.sellProjectedCumMan,
          ),
        ),
        150,
      ) / 20,
    ) * 20;

  const actualPct = Math.min(100, (payback.totalBenefitYen / targetYen) * 100);
  const avgDailyBenefitYen =
    payback.activeDays > 0
      ? Math.round(payback.totalBenefitYen / payback.activeDays)
      : 0;

  const buyTierItems = [
    {
      range: `〜${buyTariff.tier1MaxKwh} kWh`,
      price: buyTariff.tier1YenPerKwh,
    },
    {
      range: `〜${buyTariff.tier2MaxKwh} kWh`,
      price: buyTariff.tier2YenPerKwh,
    },
    {
      range: `${buyTariff.tier2MaxKwh + 1} kWh〜`,
      price: buyTariff.tier3YenPerKwh,
    },
  ];

  const onScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const idx = Math.round(el.scrollLeft / Math.max(1, el.clientWidth));
    if (idx !== page) setPage(idx);
  };
  const goPage = (idx: number) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ left: idx * el.clientWidth, behavior: "smooth" });
    setPage(idx);
  };

  const currentYearLabel = String(currentYear);
  const hasCurrentYear = points.some((pt) => pt.label === currentYearLabel);
  const breakEvenYearLabel = String(planBreakEvenYear);
  const breakEvenIdx = points.findIndex((pt) => pt.isBreakEvenYear);
  const hasBreakEvenYear = breakEvenIdx >= 0;
  const breakEvenYm = `${planBreakEvenYear}/${String(planBreakEvenMonth).padStart(2, "0")}`;
  const sellStartYearLabel = String(sellStartYear);
  const sellStartIdx = points.findIndex((pt) => pt.label === sellStartYearLabel);
  const hasSellStartYear = sellStartIdx >= 0;
  const sellStartFormatted = sellStartDate.slice(0, 7).replace(/-/g, "/");

  // グラフ横軸 (各年1列のバンド幅) に隙間なく連結した第1期・第2期・卒FITの矢羽根タイムチャート
  const fmtShortYear = (y: number): string => `'${String(y).slice(-2)}`;
  const fitStartIdx = Math.max(0, sellStartIdx);
  const tier1 = tiers[0] ?? DEFAULT_TIERS[0];
  const tier2 = tiers[1] ?? DEFAULT_TIERS[1];
  const tier3 = tiers[2] ?? DEFAULT_TIERS[2];
  const tier1SpanCols = Math.max(1, (tier1.endYear ?? 4) - tier1.startYear + 1);
  const tier2SpanCols = Math.max(1, (tier2.endYear ?? 10) - tier2.startYear + 1);
  const tier1Cols = Math.min(tier1SpanCols, Math.max(1, points.length - fitStartIdx));
  const tier2Cols = Math.min(
    tier2SpanCols,
    Math.max(1, points.length - fitStartIdx - tier1Cols),
  );
  const usedCols = fitStartIdx + tier1Cols + tier2Cols;
  const tier3Cols = Math.max(1, points.length - usedCols);
  const fitChevronSegments = [
    {
      key: "fit-1",
      tierClass: "is-tier-1",
      shapeClass: "is-first",
      periodLabel: `${fmtShortYear(startYear + fitStartIdx)}〜${fmtShortYear(startYear + fitStartIdx + tier1Cols - 1)}`,
      priceYen: tier1.priceYenPerKwh,
      flexWeight: tier1Cols,
    },
    {
      key: "fit-2",
      tierClass: "is-tier-2",
      shapeClass: "is-middle",
      periodLabel: `${fmtShortYear(startYear + fitStartIdx + tier1Cols)}〜${fmtShortYear(startYear + usedCols - 1)}`,
      priceYen: tier2.priceYenPerKwh,
      flexWeight: tier2Cols,
    },
    {
      key: "fit-3",
      tierClass: "is-tier-3",
      shapeClass: "is-last",
      periodLabel: `${fmtShortYear(startYear + usedCols)}〜 (卒FIT)`,
      priceYen: tier3.priceYenPerKwh,
      flexWeight: tier3Cols,
    },
  ];
  const actualLoadMonthCount = Object.values(monthlyProfiles).filter(
    (p) => p.loadSource === "actual",
  ).length;
  const actualSolarMonthCount = Object.values(monthlyProfiles).filter(
    (p) => p.solarSource === "actual",
  ).length;

  return (
    <div className="sim-container">
      <div className="payback-pager" ref={scrollerRef} onScroll={onScroll}>
        {/* 1ページ目: 進捗バー + 回収実績/回収計画グラフ + 年次マイルストーン */}
        <div className="payback-page">
          <div className="sim-summary-grid">
            <div className="sim-summary-card sim-annual-card">
              <div className="sim-summary-head">
                <span className="sim-summary-title">
                  PAYBACK TOTAL (RECOVERED / TARGET)
                </span>
                <span className="ef-outline-badge sim-pct-badge">
                  <ScrambleNum value={`${actualPct.toFixed(2)}%`} />
                </span>
              </div>
              <div className="payback-val-row">
                <div className="sim-summary-val">
                  ¥<ScrambleNum value={payback.totalBenefitYen.toLocaleString("ja-JP")} />
                  <span className="sim-summary-sep">/</span>
                  <span className="sim-summary-target">
                    ¥{targetYen.toLocaleString("ja-JP")}
                  </span>
                </div>
                <span className="payback-net-formula">
                  Total {formatCompactYen(initialCostYen)} − Subsidy{" "}
                  {formatCompactYen(subsidyYen)}
                </span>
              </div>
              <div
                className="pv-health-term-track"
                role="progressbar"
                aria-valuenow={Math.round(actualPct)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Payback progress ${actualPct.toFixed(2)}%`}
              >
                <div
                  className={`pv-health-term-fill is-green${actualPct >= 100 ? " is-full" : ""}`}
                  style={{
                    width: `${Math.min(100, Math.max(actualPct, payback.totalBenefitYen > 0 ? 1.5 : 0)).toFixed(1)}%`,
                  }}
                />
              </div>
              <div className="payback-progress-sub">
                Active <ScrambleNum value={String(payback.activeDays)} />{" "}
                {payback.activeDays === 1 ? "day" : "days"} · Total{" "}
                <ScrambleNum value={payback.totalSolarKwh.toFixed(1)} /> kWh (Avg. ¥
                <ScrambleNum value={avgDailyBenefitYen.toLocaleString("ja-JP")} />/day)
              </div>
            </div>
          </div>

          <section className="summary-graph-block" aria-label="Cumulative Payback">
            <div className="summary-subpage-head">
              <span className="summary-subpage-title">CUMULATIVE PAYBACK</span>
            </div>

            <div className="sim-chart-box">
            <div className="summary-chart-legend sim-chart-legend" aria-label="Payback Legend">
              <span className="summary-legend-item">
                <SplitLegendSwatch
                  actualFill={SELL_ACTUAL_FILL}
                  planFill={SELL_PLAN_FILL}
                  stroke={SELL_STROKE}
                />
                <span style={{ color: SELL_TEXT }}>SELL PLAN/ACTUAL</span>
              </span>
              <span className="summary-legend-item">
                <SplitLegendSwatch
                  actualFill={PAYBACK_ACTUAL_FILL}
                  planFill={PAYBACK_PLAN_FILL}
                  stroke={PAYBACK_STROKE}
                />
                <span style={{ color: PAYBACK_TEXT }}>PAYBACK PLAN/ACTUAL</span>
              </span>
            </div>

            <ResponsiveContainer width="100%" height={244}>
              <ComposedChart
                data={points}
                margin={{ top: 14, right: 20, left: 2, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="paybackActualFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PAYBACK_ACTUAL_FILL} stopOpacity={0.42} />
                    <stop offset="100%" stopColor={PAYBACK_ACTUAL_FILL} stopOpacity={0.14} />
                  </linearGradient>
                  <linearGradient id="paybackPlanFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={PAYBACK_TEXT} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={PAYBACK_TEXT} stopOpacity={0.02} />
                  </linearGradient>
                  <linearGradient id="sellActualFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SELL_ACTUAL_FILL} stopOpacity={0.42} />
                    <stop offset="100%" stopColor={SELL_ACTUAL_FILL} stopOpacity={0.14} />
                  </linearGradient>
                  <linearGradient id="sellPlanFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SELL_TEXT} stopOpacity={0.26} />
                    <stop offset="100%" stopColor={SELL_TEXT} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={CSS_VAR.borderSubtle}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                {hasCurrentYear ? (
                  <ReferenceArea
                    x1={currentYearLabel}
                    x2={currentYearLabel}
                    fill={CSS_VAR.solar}
                    fillOpacity={0.08}
                    stroke="none"
                  />
                ) : null}
                {hasSellStartYear ? (
                  <ReferenceLine
                    x={sellStartYearLabel}
                    stroke={CSS_VAR.sell}
                    strokeOpacity={0.65}
                    strokeDasharray="3 3"
                    label={(lblProps: {
                      viewBox?: { x?: number; y?: number; height?: number };
                    }) => {
                      const vx = Number(lblProps?.viewBox?.x ?? 0);
                      const vy = Number(lblProps?.viewBox?.y ?? 0);
                      if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
                        return <g />;
                      }
                      const ty = vy + 14;
                      return (
                        <g className="payback-sell-start-label">
                          <text
                            x={vx + 5}
                            y={ty}
                            textAnchor="start"
                            fill={CSS_VAR.sell}
                            fontSize={9.5}
                            fontWeight={600}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            SELL START
                          </text>
                          <text
                            x={vx + 5}
                            y={ty + 11}
                            textAnchor="start"
                            fill={CSS_VAR.sell}
                            fillOpacity={0.85}
                            fontSize={9.5}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {sellStartFormatted}
                          </text>
                        </g>
                      );
                    }}
                  />
                ) : null}
                {hasBreakEvenYear ? (
                  <ReferenceLine
                    x={breakEvenYearLabel}
                    stroke={CSS_VAR.use}
                    strokeOpacity={0.55}
                    strokeDasharray="3 3"
                    label={(lblProps: {
                      viewBox?: { x?: number; y?: number; height?: number };
                    }) => {
                      const vx = Number(lblProps?.viewBox?.x ?? 0);
                      const vy = Number(lblProps?.viewBox?.y ?? 0);
                      if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
                        return <g />;
                      }
                      const placeLeft =
                        hasSellStartYear && breakEvenIdx >= sellStartIdx
                          ? breakEvenIdx > points.length - 4
                          : breakEvenIdx >= 3;
                      const nearSellStart =
                        hasSellStartYear &&
                        Math.abs(breakEvenIdx - sellStartIdx) <=
                          (placeLeft ? 5 : 2);
                      const tx = placeLeft ? vx - 6 : vx + 6;
                      const anchor = placeLeft ? "end" : "start";
                      const ty = vy + (nearSellStart ? 39 : 14);
                      return (
                        <g className="payback-breakeven-label">
                          <text
                            x={tx}
                            y={ty}
                            textAnchor={anchor}
                            fill={CSS_VAR.use}
                            fontSize={9.5}
                            fontWeight={700}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            PAYBACK ~<ScrambleText text={String(planYearsPart)} />y{" "}
                            <ScrambleText text={String(planMonthsPart)} />m
                          </text>
                          <text
                            x={tx}
                            y={ty + 11}
                            textAnchor={anchor}
                            fill={CSS_VAR.use}
                            fillOpacity={0.85}
                            fontSize={9.5}
                            fontFamily="JetBrains Mono, monospace"
                          >
                            Est. <ScrambleText text={breakEvenYm} />
                          </text>
                        </g>
                      );
                    }}
                  />
                ) : null}
                <XAxis
                  scale="band"
                  dataKey="label"
                  interval={0}
                  height={22}
                  tick={(tickProps: {
                    x?: number | string;
                    y?: number | string;
                    payload?: { value?: string };
                  }) => {
                    const tx = Number(tickProps.x ?? 0);
                    const ty = Number(tickProps.y ?? 0);
                    const val = String(tickProps.payload?.value ?? "");
                    const displayVal = isNarrow ? val.replace(/^20/, "'") : val;
                    const isCur = val === currentYearLabel;
                    const isBreakEven = val === breakEvenYearLabel;
                    const fill = isCur
                      ? CSS_VAR.solar
                      : isBreakEven
                        ? CSS_VAR.use
                        : CSS_VAR.textSecondary;
                    const weight = isCur || isBreakEven ? 700 : 400;
                    return (
                      <text
                        x={tx}
                        y={ty + 10}
                        textAnchor="middle"
                        fill={fill}
                        fontSize={isNarrow ? 9.5 : 10.5}
                        fontWeight={weight}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {displayVal}
                      </text>
                    );
                  }}
                  axisLine={{ stroke: CSS_VAR.borderDefault }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, maxYMan]}
                  width={44}
                  tickFormatter={(v: number) => formatAxisCompactYen(v * 10000)}
                  tick={{
                    fill: CSS_VAR.textMuted,
                    fontSize: 11,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: CSS_VAR.borderStrong, strokeDasharray: "3 3" }}
                  content={<CustomPaybackTooltip targetYen={targetYen} />}
                />
                <ReferenceLine
                  y={targetMan}
                  stroke={CSS_VAR.solar}
                  strokeWidth={1.8}
                  label={(lblProps: { viewBox?: { x?: number; y?: number } }) => {
                    const vx = Number(lblProps?.viewBox?.x ?? 0);
                    const vy = Number(lblProps?.viewBox?.y ?? 0);
                    if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
                      return <g />;
                    }
                    return (
                      <text
                        x={vx + 6}
                        y={vy - 6}
                        textAnchor="start"
                        fill={CSS_VAR.solar}
                        fontSize={11.5}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {`PAYBACK TARGET ${formatCompactYen(targetYen)}`}
                      </text>
                    );
                  }}
                />
                <Area
                  name="PAYBACK ACTUAL"
                  type="monotone"
                  dataKey="actualCumMan"
                  stackId="payback"
                  stroke={PAYBACK_STROKE}
                  strokeWidth={2}
                  fill="url(#paybackActualFill)"
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
                <Area
                  name="PAYBACK PLAN"
                  type="monotone"
                  dataKey="projectedDeltaMan"
                  stackId="payback"
                  stroke={PAYBACK_STROKE}
                  strokeWidth={2}
                  strokeDasharray="3 2.5"
                  fill="url(#paybackPlanFill)"
                  dot={(dotProps: {
                    cx?: number;
                    cy?: number;
                    payload?: YearlyMilestonePoint;
                    index?: number;
                  }) => {
                    const pt = dotProps.payload;
                    if (!pt || dotProps.cx === undefined || dotProps.cy === undefined) {
                      return <g key={`pb-empty-${dotProps.index ?? 0}`} />;
                    }
                    if (pt.isBreakEvenYear) {
                      return (
                        <circle
                          key={`pb-dot-${pt.yearIndex}`}
                          cx={dotProps.cx}
                          cy={dotProps.cy}
                          r={4.5}
                          fill={CSS_VAR.use}
                          stroke={CSS_VAR.textStrong}
                          strokeWidth={1.8}
                        />
                      );
                    }
                    return (
                      <circle
                        key={`pb-dot-${pt.yearIndex}`}
                        cx={dotProps.cx}
                        cy={dotProps.cy}
                        r={2.5}
                        fill={PAYBACK_TEXT}
                        stroke={CSS_VAR.bgCard}
                        strokeWidth={1}
                      />
                    );
                  }}
                  activeDot={{
                    r: 5,
                    fill: PAYBACK_TEXT,
                    stroke: CSS_VAR.bgCard,
                    strokeWidth: 1.5,
                  }}
                  isAnimationActive={false}
                />
                <Area
                  name="SELL ACTUAL"
                  type="monotone"
                  dataKey="sellActualCumMan"
                  stackId="sell"
                  stroke={actualSellYen > 0 ? SELL_STROKE : "none"}
                  strokeWidth={1.8}
                  fill="url(#sellActualFill)"
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
                <Area
                  name="SELL PLAN"
                  type="monotone"
                  dataKey="sellProjectedDeltaMan"
                  stackId="sell"
                  stroke={SELL_STROKE}
                  strokeWidth={1.8}
                  strokeDasharray="3 2.5"
                  fill="url(#sellPlanFill)"
                  dot={{
                    r: 2,
                    fill: SELL_TEXT,
                    stroke: CSS_VAR.bgCard,
                    strokeWidth: 1,
                  }}
                  activeDot={{
                    r: 4.5,
                    fill: SELL_TEXT,
                    stroke: CSS_VAR.bgCard,
                    strokeWidth: 1.5,
                  }}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>

            <div className="payback-fit-row" aria-label="FIT Sell Tariff Periods">
              <div className="payback-fit-bands">
                {fitStartIdx > 0 ? (
                  <div
                    className="payback-fit-lead-slot"
                    style={{ flex: `${fitStartIdx} 1 0` }}
                  >
                    <div className="payback-fit-axis-label">
                      <span>FIT</span>
                      <button
                        type="button"
                        className="pv-health-help-btn payback-fit-help-btn"
                        aria-label="FITの解説を表示"
                        title="FITの用語解説"
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent("pv-open-help", { detail: "FIT" }),
                          );
                        }}
                      >
                        ?
                      </button>
                    </div>
                  </div>
                ) : null}
                {fitChevronSegments.map((seg) => (
                  <div
                    key={seg.key}
                    className={`payback-fit-chevron-slot ${seg.shapeClass}`}
                    style={{ flex: `${seg.flexWeight} 1 0` }}
                    title={`${seg.periodLabel}: ¥${seg.priceYen}/kWh`}
                  >
                    <div className={`payback-fit-chevron ${seg.shapeClass} ${seg.tierClass}`}>
                      <span className="payback-fit-price-inline">
                        ¥{seg.priceYen}
                        <small>/kWh</small>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          </section>

          <div
            className="payback-milestones-grid"
            style={{ "--milestones-cols": points.length } as React.CSSProperties}
          >
            {points.map((pt) => {
              const isCurYear = pt.label === currentYearLabel;
              const cellCls = [
                "sim-month-cell",
                isCurYear ? "is-current" : "",
                pt.isBreakEvenYear ? "is-breakeven" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div key={pt.yearIndex} className={cellCls}>
                  <span className="sim-month-name">{pt.label}</span>
                  <span className="sim-month-val">
                    <ScrambleNum value={formatAxisCompactYen(pt.projectedCumYen)} />
                  </span>
                  <span className="sim-month-pct">
                    <ScrambleNum
                      value={`${pt.pctOfTarget.toFixed(pt.pctOfTarget < 10 ? 1 : 0)}%`}
                    />
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* 2ページ目: 買電契約 + 料金比較条件・算出根拠 */}
        <div className="payback-page">
          <div className="payback-settings-grid">
            <div className="sim-summary-card payback-settings-card">
              <div className="sim-summary-head">
                <span className="sim-summary-title">買電契約</span>
                <span className="ef-outline-badge payback-badge-muted">
                  2027/10 契約切替
                </span>
              </div>

              <div
                className="payback-contract-matrix"
                role="table"
                aria-label="買電契約比較表"
              >
                <div className="payback-matrix-row is-header" role="row">
                  <div className="payback-matrix-corner" role="columnheader" />
                  <div className="payback-matrix-colhead" role="columnheader">
                    <span className="payback-matrix-period">〜2027/09</span>
                    <span className="payback-matrix-sub">現行・未導入基準</span>
                  </div>
                  <div className="payback-matrix-colhead is-switch" role="columnheader">
                    <span className="payback-matrix-period is-switch">2027/10〜</span>
                    <span className="payback-matrix-sub">導入側 契約切替</span>
                  </div>
                </div>

                <div className="payback-matrix-row" role="row">
                  <div className="payback-matrix-rowhead" role="rowheader">
                    基本料金
                  </div>
                  <div className="payback-matrix-cell" role="cell">
                    <span className="payback-matrix-val">
                      ¥{buyTariff.baselineBaseFeeYen.toLocaleString("ja-JP")}
                      <span className="payback-tier-unit">/月</span>
                    </span>
                  </div>
                  <div className="payback-matrix-cell is-switch" role="cell">
                    <span className="payback-matrix-val is-switch">
                      ¥{POST_SWITCH_BASE_FEE_YEN}
                      <span className="payback-tier-unit">/月</span>
                    </span>
                  </div>
                </div>

                <div className="payback-matrix-row" role="row">
                  <div className="payback-matrix-rowhead" role="rowheader">
                    従量課金
                  </div>
                  <div className="payback-matrix-cell" role="cell">
                    <div className="payback-matrix-tiers">
                      {buyTierItems.map((tier) => (
                        <div key={tier.range} className="payback-matrix-tier-row">
                          <span className="payback-tier-range">{tier.range}</span>
                          <span className="payback-matrix-tier-price">
                            ¥{tier.price}
                            <span className="payback-tier-unit">/kWh</span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="payback-matrix-cell is-switch" role="cell">
                    <div className="payback-matrix-switch-flat">
                      <span className="payback-tier-range">一律</span>
                      <span className="payback-matrix-val is-switch">
                        ¥{POST_SWITCH_UNIT_YEN_PER_KWH}
                        <span className="payback-tier-unit">/kWh</span>
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="sim-summary-card payback-settings-card payback-formula-card">
              <div className="sim-summary-head">
                <span className="sim-summary-title">料金比較条件・算出根拠</span>
                <span className="ef-outline-badge payback-badge-gold">
                  実績反映: USE <ScrambleNum value={String(actualLoadMonthCount)} />ヶ月 / 発電{" "}
                  <ScrambleNum value={String(actualSolarMonthCount)} />ヶ月
                </span>
              </div>

              <div className="payback-premise-box">
                <span className="payback-tree-tag is-premise">回収前提</span>
                <span className="payback-premise-text">
                  <strong>投資回収額 ＝ 電気代削減額 ＋ 売電額</strong>
                  <span className="payback-premise-sub">
                    （太陽光なし側は将来も現行の3段階従量契約を継続する前提で比較）
                  </span>
                </span>
              </div>

              <div className="payback-tree-branches">
                <div className="payback-branch-card is-use">
                  <div className="payback-branch-head">
                    <span className="payback-tree-tag is-use">電気代削減額</span>
                    <button
                      type="button"
                      className="payback-help-chip"
                      aria-label="USEの解説を表示"
                      title="USEの用語解説"
                      onClick={() => {
                        window.dispatchEvent(
                          new CustomEvent("pv-open-help", { detail: "USE" }),
                        );
                      }}
                    >
                      <span>USE</span>
                      <span className="pv-health-help-btn payback-inline-q" aria-hidden="true">
                        ?
                      </span>
                    </button>
                  </div>
                  <div className="payback-branch-eqs">
                    <div>
                      <code>〜2027/09</code> 現行料金(USE) − 現行料金(B)
                    </div>
                    <div>
                      <code>2027/10〜</code> 現行料金(USE) − (B × ¥
                      {POST_SWITCH_UNIT_YEN_PER_KWH}/kWh)
                    </div>
                  </div>
                  <div className="payback-branch-sub">
                    <span className="payback-sub-arrow">↳</span>
                    <span>
                      <code>買電量 B ＝ USE − S</code>
                    </span>
                  </div>
                </div>

                <div className="payback-branch-card is-sell">
                  <div className="payback-branch-head">
                    <span className="payback-tree-tag is-sell">売電額</span>
                    <button
                      type="button"
                      className="payback-help-chip is-sell"
                      aria-label="FITの解説を表示"
                      title="FITの用語解説"
                      onClick={() => {
                        window.dispatchEvent(
                          new CustomEvent("pv-open-help", { detail: "FIT" }),
                        );
                      }}
                    >
                      <span>FIT</span>
                      <span className="pv-health-help-btn payback-inline-q" aria-hidden="true">
                        ?
                      </span>
                    </button>
                  </div>
                  <div className="payback-branch-eqs">
                    <div>
                      <code>売電額 ＝ 売電量 E × 期間別FIT単価</code>
                    </div>
                    <div className="payback-tiers-note">
                      2027/04〜 ¥{tier1.priceYenPerKwh} → 5〜10年目 ¥{tier2.priceYenPerKwh} →
                      11年目〜 ¥{tier3.priceYenPerKwh}/kWh
                    </div>
                  </div>
                  <div className="payback-branch-sub">
                    <span className="payback-sub-arrow">↳</span>
                    <span>
                      <code>売電量 E ＝ max(0, G − S)</code>
                    </span>
                  </div>
                </div>
              </div>

              <div className="payback-vars-section">
                <div className="payback-vars-label">G・S の分解定義（両式の共通要素）</div>
                <div className="payback-vars-grid">
                  <div className="payback-var-card">
                    <div className="payback-branch-head">
                      <span className="payback-tree-tag is-solar">G (発電量)</span>
                      <button
                        type="button"
                        className="payback-help-chip"
                        aria-label="CanaTAROの解説を表示"
                        title="CanaTAROの用語解説"
                        onClick={() => {
                          window.dispatchEvent(
                            new CustomEvent("pv-open-help", { detail: "CANATARO" }),
                          );
                        }}
                      >
                        <span>CanaTARO</span>
                        <span className="pv-health-help-btn payback-inline-q" aria-hidden="true">
                          ?
                        </span>
                      </button>
                    </div>
                    <div className="payback-var-eq">
                      <code>G ＝ 年0基準 × 経年劣化 (−0.4%/年)</code>
                    </div>
                    <p className="payback-var-desc">
                      15日以上の確定月は年0基準へ割戻した加重平均 <code>wᵢ = 2ⁱ</code>、未観測月は
                      CanaTARO 試算値を採用。
                    </p>
                  </div>

                  <div className="payback-var-card">
                    <div className="payback-branch-head">
                      <span className="payback-tree-tag is-use">S (自家消費量)</span>
                    </div>
                    <div className="payback-var-eq">
                      <code>S ＝ min(G, max(0, USE − B_floor))</code>
                    </div>
                    <p className="payback-var-desc">
                      待機電力等の残存買電下限{" "}
                      <code>
                        B_floor = min(USE, <ScrambleNum value={observedDailyBuyKwh.toFixed(2)} />{" "}
                        kWh/日 × 日数)
                      </code>{" "}
                      を残した分を自家消費へ配分（確定月は実測値、当月は実績+残日数按分）。
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {(() => {
        const dotsEl = (
          <div className="payback-dots" role="tablist" aria-label="Payback pages">
            {[0, 1].map((i) => (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={page === i}
                aria-label={`ページ ${i + 1}`}
                className={`payback-dot${page === i ? " is-active" : ""}`}
                onClick={() => goPage(i)}
              />
            ))}
          </div>
        );
        const portalHost =
          typeof document !== "undefined"
            ? document.getElementById("payback-dots-root")
            : null;
        return portalHost ? createPortal(dotsEl, portalHost) : dotsEl;
      })()}
    </div>
  );
}

let paybackRoot: Root | null = null;

export function mountOrUpdatePaybackChart(
  payback: PaybackData,
  buyTariff: BuyTariffConfig,
  currentYear: number,
  currentMonth: number,
): void {
  const container = document.getElementById("payback-chart-root");
  if (!container) return;
  if (!paybackRoot) {
    paybackRoot = createRoot(container);
  }
  paybackRoot.render(
    <PaybackChartView
      payback={payback}
      buyTariff={buyTariff}
      currentYear={currentYear}
      currentMonth={currentMonth}
    />,
  );
}
