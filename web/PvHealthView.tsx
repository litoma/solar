import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PV_SERIES, type PvKey } from "./PvCharts";
import {
  OUTPUT_WARRANTY_YEARS,
  PRODUCT_WARRANTY_YEARS,
  WARRANTY_START_DATE,
  classifyStringStatus,
  getWarrantyFloorPct,
  type HealthStatus,
  type PvHealthPayload,
  type PvStringHealthSummary,
  type WarrantyYearPoint,
} from "./pvHealth";

const PV_COLOR_MAP = new Map<PvKey, string>(
  PV_SERIES.map((s) => [s.key, s.color]),
);

const STATUS_META: Record<
  HealthStatus,
  { label: string; className: string }
> = {
  HEALTHY: {
    label: "HEALTHY",
    className: "is-healthy",
  },
  WATCH: {
    label: "WATCH",
    className: "is-watch",
  },
  CHECK: {
    label: "CHECK",
    className: "is-check",
  },
  COLLECTING: {
    label: "COLLECTING",
    className: "is-collecting",
  },
};

type StringsHelpTermKey = "PR" | "POA" | "CAP" | "YIELD" | "MEAS" | "EXP" | "EFF";

type WarrantyHelpTermKey =
  | "GUARANTEE_FLOOR"
  | "STC_EST_RETENTION"
  | "EST_STC_OUTPUT"
  | "SIMULATED_PACE";

type HelpSegment<T extends string = string> =
  | string
  | { code: string; target?: T };

interface HelpTermEntry<T extends string = string> {
  key: T;
  title: string;
  segments: HelpSegment<T>[];
}

const PV_HELP_ORDER: readonly StringsHelpTermKey[] = [
  "PR",
  "POA",
  "CAP",
  "YIELD",
  "MEAS",
  "EXP",
  "EFF",
];

const PV_HELP_CATALOG: Record<
  StringsHelpTermKey,
  HelpTermEntry<StringsHelpTermKey>
> = {
  PR: {
    key: "PR",
    title: "PR",
    segments: [
      "温度補正後発電効率比（",
      { code: "POA+TEMP PR" },
      "、このサイトでは",
      { code: "PR" },
      "と表記）。",
      { code: "POA", target: "POA" },
      "に外気温と温度係数（-0.29%/°C）の温度補正を加えた",
      { code: "EXP", target: "EXP" },
      "に対する実測発電量の割合。80%以上で緑（正常）、70〜80%未満で黄（注意）、70%未満で赤（要確認）を表示",
    ],
  },
  POA: {
    key: "POA",
    title: "POA",
    segments: [
      "パネル面内日射量（Plane of Array）。屋根勾配と各方位を考慮した入射日射量",
    ],
  },
  CAP: {
    key: "CAP",
    title: "CAP.",
    segments: [
      "公称最大出力（Rated Capacity）。各系統に設置した太陽電池パネルの定格容量合計（kW）",
    ],
  },
  YIELD: {
    key: "YIELD",
    title: "YIELD",
    segments: ["設置容量 1kWp あたりの累計比発電量（kWh/kWp）"],
  },
  MEAS: {
    key: "MEAS",
    title: "MEAS",
    segments: ["対象期間の実測発電量の合計値"],
  },
  EXP: {
    key: "EXP",
    title: "EXP",
    segments: [
      "期待発電量（Expected Energy）。BOS損失や影を除いた、",
      { code: "PR", target: "PR" },
      "算出の理論基準値",
    ],
  },
  EFF: {
    key: "EFF",
    title: "EFF.",
    segments: [
      "モジュール変換効率（Module Efficiency）。太陽光エネルギーを電気エネルギーへ変換する効率（%）",
    ],
  },
};

const WARRANTY_HELP_ORDER: readonly WarrantyHelpTermKey[] = [
  "GUARANTEE_FLOOR",
  "STC_EST_RETENTION",
  "EST_STC_OUTPUT",
  "SIMULATED_PACE",
];

const WARRANTY_HELP_CATALOG: Record<
  WarrantyHelpTermKey,
  HelpTermEntry<WarrantyHelpTermKey>
> = {
  GUARANTEE_FLOOR: {
    key: "GUARANTEE_FLOOR",
    title: "GUARANTEE FLOOR",
    segments: ["最低保証ライン（2026年 99.0% → 年-0.4% → 2055年度 87.4%）"],
  },
  STC_EST_RETENTION: {
    key: "STC_EST_RETENTION",
    title: "STC EST. RETENTION",
    segments: ["年度累計の実測ベース推定維持率（保証下限の大幅下回り時は赤点表示）"],
  },
  EST_STC_OUTPUT: {
    key: "EST_STC_OUTPUT",
    title: "EST. STC OUTPUT",
    segments: ["直流非パネル損失（5.5%）を割り戻した最新の推定出力率（青点の算出元）"],
  },
  SIMULATED_PACE: {
    key: "SIMULATED_PACE",
    title: "SIMULATED PACE",
    segments: [
      "同期間のメーカー試算（CanaTARO 日割り・年-0.4%減衰考慮）に対する実測ペース比",
    ],
  },
};

function TermHelpButton({
  title,
  active,
  onClick,
}: {
  title: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`pv-health-help-btn ${active ? "is-active" : ""}`}
      aria-label={`${title}の解説を表示`}
      aria-expanded={active}
      title={`${title}の用語解説`}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      ?
    </button>
  );
}

function TermHelpModal<T extends string>({
  activeTerm,
  order,
  catalog,
  onSelectTerm,
  onClose,
}: {
  activeTerm: T | null;
  order: readonly T[];
  catalog: Record<T, HelpTermEntry<T>>;
  onSelectTerm: (term: T) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!activeTerm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTerm, onClose]);

  if (!activeTerm || typeof document === "undefined") return null;
  const entry = catalog[activeTerm];

  return createPortal(
    <div
      className="pv-help-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pv-help-modal-title"
      onClick={onClose}
    >
      <div className="pv-help-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pv-help-modal-head">
          <span id="pv-help-modal-title" className="pv-guide-key is-yellow">
            {entry.title}
          </span>
          <button
            type="button"
            className="pv-help-close-btn"
            aria-label="解説を閉じる"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <p className="pv-help-modal-body">
          {entry.segments.map((seg, idx) => {
            if (typeof seg === "string") {
              return <React.Fragment key={idx}>{seg}</React.Fragment>;
            }
            if (seg.target) {
              return (
                <button
                  key={idx}
                  type="button"
                  className="pv-inline-code is-link"
                  onClick={() => onSelectTerm(seg.target!)}
                >
                  {seg.code}
                </button>
              );
            }
            return (
              <code key={idx} className="pv-inline-code">
                {seg.code}
              </code>
            );
          })}
        </p>

        <div className="pv-help-modal-tabs" role="tablist" aria-label="用語一覧">
          {order.map((k) => {
            const item = catalog[k];
            const isSelected = k === activeTerm;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={isSelected}
                className={`pv-help-tab ${isSelected ? "is-active" : ""}`}
                onClick={() => onSelectTerm(k)}
              >
                {item.title}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function buildFallbackHealthPayload(): PvHealthPayload {
  const curve: WarrantyYearPoint[] = [];
  for (let yr = 1; yr <= OUTPUT_WARRANTY_YEARS; yr++) {
    curve.push({
      year: yr,
      calendarYear: 2026 + (yr - 1),
      periodLabel: `${2026 + yr - 1}/10`,
      guaranteeFloorPct: getWarrantyFloorPct(yr),
      measuredRetentionPct: null,
      measuredPrPct: null,
      measuredDays: 0,
      isCurrentYear: yr === 1,
      belowFloor: false,
    });
  }
  const strings: PvStringHealthSummary[] = PV_SERIES.map((s, idx) => ({
    key: s.key,
    label: s.label,
    direction: s.direction.toUpperCase(),
    ratedKw: [1.705, 1.63, 1.395, 1.335][idx] ?? 0,
    actualKwh: 0,
    expectedPoaTempKwh: 0,
    specificYieldKwhPerKwp: 0,
    avgDailyKwhPerKwp: 0,
    prPct: null,
    bosAdjustedPct: null,
    baselineDeltaPct: null,
    status: "COLLECTING",
  }));

  return {
    warrantyStartDate: WARRANTY_START_DATE,
    productWarrantyYears: PRODUCT_WARRANTY_YEARS,
    outputWarrantyYears: OUTPUT_WARRANTY_YEARS,
    currentYear: 1,
    daysElapsedInWarranty: 1,
    daysInCurrentYear: 1,
    totalDaysInCurrentYear: 365,
    guaranteeFloorPct: getWarrantyFloorPct(1),
    arrayRatedKw: 6.065,
    arrayPrPct: null,
    arrayRetentionPct: null,
    measuredValidDays: 0,
    totalMeasuredKwh: 0,
    totalExpectedPoaTempKwh: 0,
    canataroPacePct: null,
    avgDayTempC: null,
    totalGhiKwhM2: 0,
    latestDataDate: null,
    pv1VsPv3: {
      pairLabel: "PV1 vs PV3 (WEST 30.54°)",
      pv1SpecificYield: 0,
      pv3SpecificYield: 0,
      ratioPct: null,
      deltaPct: null,
      ratedRatio: 1.222,
      actualPowerRatio: null,
      status: "COLLECTING",
    },
    strings,
    warrantyCurve: curve,
    tempCoeffPctPerC: -0.29,
    calibrationNote: "",
  };
}

interface CurveTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: WarrantyYearPoint }>;
}

function WarrantyCurveTooltip({ active, payload }: CurveTooltipProps) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const pt = payload[0].payload;
  return (
    <div className="sim-tooltip pv-health-tooltip">
      <div className="sim-tooltip-head">
        <span>{pt.calendarYear} (YEAR {pt.year} / 30)</span>
        <span className="sim-tooltip-pct">{pt.periodLabel}–</span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-dot is-floor" />
        <span className="sim-tooltip-label">Guarantee Floor</span>
        <span className="sim-tooltip-val">{pt.guaranteeFloorPct.toFixed(1)}%</span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-dot is-meas" />
        <span className="sim-tooltip-label">STC Est. Output</span>
        <span className="sim-tooltip-val">
          {pt.measuredRetentionPct !== null
            ? `${pt.measuredRetentionPct.toFixed(1)}%`
            : "—"}
        </span>
      </div>
      {pt.measuredPrPct !== null && (
        <div className="sim-tooltip-row">
          <span className="sim-tooltip-dot is-pr" />
          <span className="sim-tooltip-label">PR</span>
          <span className="sim-tooltip-val">{pt.measuredPrPct.toFixed(1)}%</span>
        </div>
      )}
      {pt.measuredDays > 0 && (
        <div className="pv-health-tip-days">Valid Days: {pt.measuredDays} d</div>
      )}
    </div>
  );
}

function formatPct(val: number | null): string {
  return val !== null && Number.isFinite(val) ? `${val.toFixed(1)}%` : "—";
}

function prToneClass(status: HealthStatus): string {
  return STATUS_META[status].className;
}

function PvHealthView({ data }: { data: PvHealthPayload | null }) {
  const [activeHelpTerm, setActiveHelpTerm] =
    useState<StringsHelpTermKey | null>(null);
  const toggleHelpTerm = (term: StringsHelpTermKey) => {
    setActiveHelpTerm((prev) => (prev === term ? null : term));
  };
  const renderHelpBtn = (term: StringsHelpTermKey) => (
    <TermHelpButton
      title={PV_HELP_CATALOG[term].title}
      active={activeHelpTerm === term}
      onClick={() => toggleHelpTerm(term)}
    />
  );

  useEffect(() => {
    const onExternalHelp = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail as
        | StringsHelpTermKey
        | undefined;
      if (detail && detail in PV_HELP_CATALOG) {
        setActiveHelpTerm((prev) => (prev === detail ? null : detail));
      }
    };
    window.addEventListener("pv-open-help", onExternalHelp);
    return () => window.removeEventListener("pv-open-help", onExternalHelp);
  }, []);

  const health = data ?? buildFallbackHealthPayload();
  const pairMeta = STATUS_META[health.pv1VsPv3.status];
  const arrayPrStatus = classifyStringStatus(health.arrayPrPct, health.measuredValidDays);
  const totalRatedKw =
    health.arrayRatedKw > 0
      ? health.arrayRatedKw
      : health.strings.reduce((acc, row) => acc + row.ratedKw, 0);
  const totalSpecificYield =
    totalRatedKw > 0 ? health.totalMeasuredKwh / totalRatedKw : 0;

  const prBarPct = Math.min(100, Math.max(0, health.arrayPrPct ?? 0));

  // PV1/PV3 ゲージバー (範囲: 90% .. 110%, 正常バンド 95% .. 105%)
  const ratioVal = health.pv1VsPv3.ratioPct;
  const gaugeMarkerLeftPct =
    ratioVal !== null
      ? Math.min(98, Math.max(2, ((ratioVal - 90) / 20) * 100))
      : null;

  return (
    <div className="pv-health-wrap">
      {/* 上段: 枠外タイトル (Page2統一スタイル) + POA+TEMP PR サマリーカード */}
      <div className="summary-graph-block">
        <div className="pv-specs-title-wrap">
          <div className="summary-subpage-head">
            <span className="summary-subpage-title">WEATHER vs PV TELEMETRY</span>
          </div>
          <div className="sim-note pv-specs-note">
            Detects faults, soiling, or shading by matching PV telemetry with weather data.
          </div>
        </div>

        <div className="sim-summary-card pv-health-summary-card">
          <div className="pv-health-top-row is-start">
            <div className="pv-health-head-col">
              <div className="pv-health-card-kicker">
                <span>POA+TEMP PR</span>
                {renderHelpBtn("PR")}
              </div>
              <div className="pv-health-sub-note">
                Evaluates full days (≥900 min) only; today &amp; estimates excluded.
              </div>
            </div>
            <span
              className={`pv-health-valid-pill ${health.measuredValidDays > 0 ? "is-healthy" : ""}`}
            >
              {health.measuredValidDays > 0
                ? `${health.measuredValidDays} valid days`
                : "Collecting"}
            </span>
          </div>

          <div className="pv-health-term-box">
            <div className="pv-health-term-main">
              <span className={`pv-health-year-num ${prToneClass(arrayPrStatus)}`}>
                {formatPct(health.arrayPrPct)}
              </span>
              <span className="pv-health-year-denom">/ 100%</span>
            </div>
            <div
              className="pv-health-term-track"
              role="progressbar"
              aria-valuenow={Math.round(prBarPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`PR ${formatPct(health.arrayPrPct)}`}
            >
              <div className="pv-health-term-zones" aria-hidden="true">
                <div className="pv-health-term-zone is-check" />
                <div className="pv-health-term-zone is-watch" />
                <div className="pv-health-term-zone is-healthy" />
              </div>
              <div
                className={`pv-health-term-fill ${prToneClass(arrayPrStatus)}`}
                style={{ width: `${prBarPct.toFixed(1)}%` }}
              />
              <div className="pv-health-term-tick is-70" aria-hidden="true" />
              <div className="pv-health-term-tick is-80" aria-hidden="true" />
            </div>
            <div className="pv-health-term-scale" aria-hidden="true">
              <span className="pv-health-term-tick-lbl is-start">0%</span>
              <span className="pv-health-term-tick-lbl is-70">70%</span>
              <span className="pv-health-term-tick-lbl is-80">80%</span>
              <span className="pv-health-term-tick-lbl is-end">100%</span>
            </div>
            <div className="pv-health-threshold-legend" aria-hidden="true">
              <span className="pv-health-th-item is-check">
                <span className="pv-health-th-dot" />
                要確認 &lt;70%
              </span>
              <span className="pv-health-th-item is-watch">
                <span className="pv-health-th-dot" />
                注意 70–80%
              </span>
              <span className="pv-health-th-item is-healthy">
                <span className="pv-health-th-dot" />
                正常 ≥80%
              </span>
            </div>
            {health.measuredValidDays > 0 && (
              <div className="pv-health-basis-plain">
                PR = MEAS / EXP = {health.totalMeasuredKwh.toFixed(1)}
                <span className="pv-unit-tight">kWh</span> /{" "}
                {health.totalExpectedPoaTempKwh.toFixed(1)}
                <span className="pv-unit-tight">kWh</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 中段: 1段目 = PV1-4 ストリング別診断表 + TOTAL行, 2段目 = PV1 vs PV3 WEST比較 */}
      <div className="pv-health-mid-grid">
        <div className="pv-spec-table-card pv-health-table-card">
          <table className="pv-spec-table pv-health-table">
            <thead>
              <tr>
                <th>STRING</th>
                <th>DIR</th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>CAP.</span>
                    {renderHelpBtn("CAP")}
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>YIELD</span>
                    {renderHelpBtn("YIELD")}
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>MEAS</span>
                    {renderHelpBtn("MEAS")}
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>EXP</span>
                    {renderHelpBtn("EXP")}
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>PR</span>
                    {renderHelpBtn("PR")}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {health.strings.map((s) => {
                const color = PV_COLOR_MAP.get(s.key) ?? "#d6d9e4";
                return (
                  <tr key={s.key}>
                    <td className="pv-health-str-col">
                      <span className="pv-health-str-label" style={{ color }}>
                        {s.label}
                      </span>
                    </td>
                    <td className="pv-health-dir-col">{s.direction}</td>
                    <td className="is-num">
                      {s.ratedKw.toFixed(3)}
                      <span className="pv-spec-unit">kW</span>
                    </td>
                    <td className="is-num">
                      {s.specificYieldKwhPerKwp.toFixed(1)}
                      <span className="pv-spec-unit pv-health-yield-unit">kWh/kWp</span>
                    </td>
                    <td className="is-num">
                      {s.actualKwh.toFixed(1)}
                      <span className="pv-spec-unit">kWh</span>
                    </td>
                    <td className="is-num">
                      {s.expectedPoaTempKwh.toFixed(1)}
                      <span className="pv-spec-unit">kWh</span>
                    </td>
                    <td className={`is-num pv-health-pr-cell ${prToneClass(s.status)}`}>
                      {formatPct(s.prPct)}
                    </td>
                  </tr>
                );
              })}
              <tr className="pv-spec-total-row">
                <td className="pv-health-str-col">
                  <span className="pv-spec-total-label">TOTAL</span>
                </td>
                <td className="pv-health-dir-col">—</td>
                <td className="is-num">
                  {totalRatedKw.toFixed(3)}
                  <span className="pv-spec-unit">kW</span>
                </td>
                <td className="is-num">
                  {totalSpecificYield.toFixed(1)}
                  <span className="pv-spec-unit pv-health-yield-unit">kWh/kWp</span>
                </td>
                <td className="is-num">
                  {health.totalMeasuredKwh.toFixed(1)}
                  <span className="pv-spec-unit">kWh</span>
                </td>
                <td className="is-num">
                  {health.totalExpectedPoaTempKwh.toFixed(1)}
                  <span className="pv-spec-unit">kWh</span>
                </td>
                <td className={`is-num pv-health-pr-cell ${prToneClass(arrayPrStatus)}`}>
                  {formatPct(health.arrayPrPct)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="sim-summary-card pv-health-pair-card">
          <div className="pv-health-pair-head">
            <div>
              <div className="pv-health-pair-title">WEST MATCHED-PLANE</div>
              <div className="pv-health-pair-sub">
                Matches PV1 &amp; PV3 yields on WEST 30.54° to cancel weather error.
              </div>
            </div>
            <span className={`pv-health-mini-pill ${pairMeta.className}`}>
              {pairMeta.label}
            </span>
          </div>

          <div className="pv-health-pair-main">
            <span className={`pv-health-pair-ratio ${pairMeta.className}`}>
              {formatPct(ratioVal)}
            </span>
            {health.pv1VsPv3.deltaPct !== null && (
              <span className="pv-health-pair-delta">
                {health.pv1VsPv3.deltaPct >= 0 ? "+" : ""}
                {health.pv1VsPv3.deltaPct.toFixed(1)}% vs matched
              </span>
            )}
          </div>

          <div className="pv-health-pair-metrics">
            <div className="pv-health-pair-stat">
              <span className="pv-health-pair-key">PV1</span>
              <span className="pv-health-pair-num">
                {health.pv1VsPv3.pv1SpecificYield.toFixed(1)} kWh/kWp
              </span>
            </div>
            <div className="pv-health-pair-stat">
              <span className="pv-health-pair-key">PV3</span>
              <span className="pv-health-pair-num">
                {health.pv1VsPv3.pv3SpecificYield.toFixed(1)} kWh/kWp
              </span>
            </div>
          </div>

          <div className="pv-health-gauge-wrap" aria-hidden="true">
            <div className="pv-health-gauge-track">
              <div className="pv-health-gauge-safe" />
              <div className="pv-health-gauge-center" />
              {gaugeMarkerLeftPct !== null && (
                <div
                  className={`pv-health-gauge-pin ${pairMeta.className}`}
                  style={{ left: `${gaugeMarkerLeftPct}%` }}
                />
              )}
            </div>
            <div className="pv-health-gauge-labels">
              <span>90%</span>
              <span>95%</span>
              <span>100%</span>
              <span>105%</span>
              <span>110%</span>
            </div>
          </div>
        </div>
      </div>

      <TermHelpModal
        activeTerm={activeHelpTerm}
        order={PV_HELP_ORDER}
        catalog={PV_HELP_CATALOG}
        onSelectTerm={setActiveHelpTerm}
        onClose={() => setActiveHelpTerm(null)}
      />
    </div>
  );
}

function WarrantyCurveView({ data }: { data: PvHealthPayload | null }) {
  const [activeHelpTerm, setActiveHelpTerm] =
    useState<WarrantyHelpTermKey | null>(null);
  const toggleHelpTerm = (term: WarrantyHelpTermKey) => {
    setActiveHelpTerm((prev) => (prev === term ? null : term));
  };
  const renderHelpBtn = (term: WarrantyHelpTermKey) => (
    <TermHelpButton
      title={WARRANTY_HELP_CATALOG[term].title}
      active={activeHelpTerm === term}
      onClick={() => toggleHelpTerm(term)}
    />
  );

  const health = data ?? buildFallbackHealthPayload();

  // 30年保証カーブのY軸下限/上限をデータに合わせる
  let minY = 85;
  for (const pt of health.warrantyCurve) {
    if (pt.measuredRetentionPct !== null && pt.measuredRetentionPct - 4 < minY) {
      minY = Math.floor(pt.measuredRetentionPct - 4);
    }
  }
  minY = Math.max(50, Math.min(84, minY));
  const maxY = 104;

  return (
    <div className="summary-subpage pv-warranty-curve-subpage">
      <section
        className="summary-graph-block"
        aria-label="30-Year Output Warranty Curve"
      >
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">30-YEAR OUTPUT WARRANTY CURVE</span>
        </div>

        <div className="pv-warranty-layout">
          <div className="sim-chart-box pv-health-chart-box">
            <div className="pv-health-chart-legend pv-warranty-legend-bar">
              <span className="pv-health-leg-item">
                <span className="pv-health-leg-line" />
                <span>GUARANTEE FLOOR</span>
                {renderHelpBtn("GUARANTEE_FLOOR")}
              </span>
              <span className="pv-health-leg-item">
                <span className="pv-health-leg-dot" />
                <span>STC EST. RETENTION</span>
                {renderHelpBtn("STC_EST_RETENTION")}
              </span>
            </div>

            <div className="pv-health-chart-inner">
              <ResponsiveContainer width="100%" height={156}>
                <ComposedChart
                  data={health.warrantyCurve}
                  margin={{ top: 8, right: 12, left: -14, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="warrantyFloorFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#fbdd84" stopOpacity={0.22} />
                      <stop offset="100%" stopColor="#fbdd84" stopOpacity={0.02} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    stroke="#30333c"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="calendarYear"
                    ticks={[2026, 2030, 2035, 2040, 2045, 2050, 2055]}
                    tickFormatter={(v) => String(v)}
                    tick={{ fill: "#8f94a2", fontSize: 10, fontFamily: "JetBrains Mono" }}
                    axisLine={{ stroke: "#3c3f4a" }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[minY, maxY]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fill: "#8f94a2", fontSize: 10, fontFamily: "JetBrains Mono" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    content={<WarrantyCurveTooltip />}
                    cursor={{ stroke: "#5c6070", strokeDasharray: "3 3" }}
                  />
                  <ReferenceLine
                    y={87.4}
                    stroke="#585d6c"
                    strokeDasharray="3 3"
                  />
                  <Area
                    type="monotone"
                    dataKey="guaranteeFloorPct"
                    stroke="none"
                    fill="url(#warrantyFloorFill)"
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="guaranteeFloorPct"
                    stroke="#fbdd84"
                    strokeWidth={2}
                    dot={false}
                    activeDot={{ r: 4, fill: "#fbdd84", stroke: "#18191d", strokeWidth: 1.5 }}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="measuredRetentionPct"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    connectNulls={false}
                    dot={(dotProps: {
                      cx?: number;
                      cy?: number;
                      payload?: WarrantyYearPoint;
                      index?: number;
                    }) => {
                      const pt = dotProps.payload;
                      if (
                        !pt ||
                        pt.measuredRetentionPct === null ||
                        dotProps.cx === undefined ||
                        dotProps.cy === undefined
                      ) {
                        return <g key={`empty-${dotProps.index ?? 0}`} />;
                      }
                      const fill = pt.belowFloor ? "#f87171" : "#38bdf8";
                      return (
                        <circle
                          key={`dot-${pt.year}`}
                          cx={dotProps.cx}
                          cy={dotProps.cy}
                          r={4.5}
                          fill={fill}
                          stroke="#18191d"
                          strokeWidth={1.5}
                        />
                      );
                    }}
                    activeDot={{ r: 5.5, fill: "#38bdf8", stroke: "#18191d", strokeWidth: 1.5 }}
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="pv-warranty-kpi-col">
            <div className="pv-health-kpi-cell pv-warranty-kpi-card">
              <div className="pv-health-kpi-label pv-health-th-inline is-left">
                <span>EST. STC OUTPUT</span>
                {renderHelpBtn("EST_STC_OUTPUT")}
              </div>
              <div className="pv-health-kpi-val">
                {formatPct(health.arrayRetentionPct)}
              </div>
              <div className="pv-health-kpi-sub">
                BOS 94.5% adj · γ {health.tempCoeffPctPerC}%/°C
              </div>
            </div>

            <div className="pv-health-kpi-cell pv-warranty-kpi-card">
              <div className="pv-health-kpi-label pv-health-th-inline is-left">
                <span>SIMULATED PACE</span>
                {renderHelpBtn("SIMULATED_PACE")}
              </div>
              <div className="pv-health-kpi-val">
                {formatPct(health.canataroPacePct)}
              </div>
              <div className="pv-health-kpi-sub">
                vs CanaTARO
                {health.avgDayTempC !== null ? ` · ${health.avgDayTempC.toFixed(1)}°C` : ""}
              </div>
            </div>
          </div>
        </div>
      </section>

      <TermHelpModal
        activeTerm={activeHelpTerm}
        order={WARRANTY_HELP_ORDER}
        catalog={WARRANTY_HELP_CATALOG}
        onSelectTerm={setActiveHelpTerm}
        onClose={() => setActiveHelpTerm(null)}
      />
    </div>
  );
}

function WarrantyGuideView({ data }: { data: PvHealthPayload | null }) {
  const health = data ?? buildFallbackHealthPayload();
  const statusShort =
    health.measuredValidDays < 3
      ? `実測データ収集中（${health.measuredValidDays}/3日以上）`
      : health.measuredValidDays < 60
        ? `1年目基準値計測中（有効 ${health.measuredValidDays}日、冬場の影考慮により120日未満では異常判定なし）`
        : `有効実測 ${health.measuredValidDays}日分の年度累計（日射量加重平均）を更新中`;

  return (
    <div className="pv-guide-stack">
      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">30年出力保証の目的</span>
          <div className="pv-guide-pills">
            <span className="pv-guide-pill">YEAR {health.currentYear}/30</span>
            <span className="pv-guide-pill is-yellow">
              下限 {health.guaranteeFloorPct.toFixed(1)}%
            </span>
            <span className="pv-guide-pill is-cyan">
              推定 {formatPct(health.arrayRetentionPct)}
            </span>
          </div>
        </div>
        <p className="pv-guide-lead">
          30年出力保証ラインに対する余裕度とメーカー試算比の把握
        </p>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">推定維持率の計算方法と理由</span>
        </div>
        <div className="pv-guide-split-grid">
          <div className="pv-guide-subbox">
            <div className="pv-guide-calc-head">
              <span className="pv-guide-subbox-title">1年目（仮基準）</span>
              <span className="pv-guide-formula">PR ÷ 0.945</span>
            </div>
            <p className="pv-guide-subbox-text">
              前年比較不可のため直流損失（5.5%）の割り戻し算出（周囲の影を含む暫定値）
            </p>
          </div>
          <div className="pv-guide-subbox">
            <div className="pv-guide-calc-head">
              <span className="pv-guide-subbox-title">2年目〜（前年基準）</span>
              <span className="pv-guide-formula">(当年÷1年目 PR) × 99.5%</span>
            </div>
            <p className="pv-guide-subbox-text">
              1年目（60日以上蓄積後）基準化による建物・山の影の固定差相殺と経年劣化抽出
            </p>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">更新タイミングと注意事項</span>
        </div>
        <div className="pv-guide-kv-list is-inline-mobile">
          <div className="pv-guide-kv">
            <span className="pv-guide-key">現在の状態</span>
            <span className="pv-guide-val">{statusShort}</span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">試験基準</span>
            <span className="pv-guide-val">
              気象モデルに基づく参考値（公式保証判定は IEC 61215 / JIS C 61215 準拠の STC 試験）
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

const rootCache = new WeakMap<HTMLElement, Root>();

function mountCachedRoot(elementId: string, node: React.ReactElement): void {
  const container = document.getElementById(elementId);
  if (!container) return;
  let root = rootCache.get(container);
  if (!root) {
    root = createRoot(container);
    rootCache.set(container, root);
  }
  root.render(<React.StrictMode>{node}</React.StrictMode>);
}

export function mountOrUpdatePvHealthView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-health-root", <PvHealthView data={data} />);
}

export function mountOrUpdateWarrantyCurveView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-curve-root", <WarrantyCurveView data={data} />);
}

export function mountOrUpdateWarrantyGuideView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-guide-root", <WarrantyGuideView data={data} />);
}
