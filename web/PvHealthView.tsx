import React from "react";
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
  { label: string; shortLabel: string; className: string }
> = {
  HEALTHY: {
    label: "HEALTHY",
    shortLabel: "OK",
    className: "is-healthy",
  },
  WATCH: {
    label: "WATCH",
    shortLabel: "WATCH",
    className: "is-watch",
  },
  CHECK: {
    label: "CHECK",
    shortLabel: "CHECK",
    className: "is-check",
  },
  COLLECTING: {
    label: "COLLECTING",
    shortLabel: "WAIT",
    className: "is-collecting",
  },
};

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
          <span className="sim-tooltip-label">POA+Temp PR</span>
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
  const health = data ?? buildFallbackHealthPayload();
  const pairMeta = STATUS_META[health.pv1VsPv3.status];

  const prBarPct = Math.min(100, Math.max(0, health.arrayPrPct ?? 0));

  // PV1/PV3 ゲージバー (範囲: 75% .. 125%, 正常バンド 85% .. 115%)
  const ratioVal = health.pv1VsPv3.ratioPct;
  const gaugeMarkerLeftPct =
    ratioVal !== null
      ? Math.min(98, Math.max(2, ((ratioVal - 75) / 50) * 100))
      : null;

  return (
    <div className="pv-health-wrap">
      {/* 上段: POA+TEMP PR サマリーカード (総合判定バッジなし) */}
      <div className="sim-summary-card pv-health-summary-card">
        <div className="pv-health-top-row">
          <div className="pv-health-card-kicker">POA+TEMP PR</div>
        </div>

        <div className="pv-health-term-box">
          <div className="pv-health-term-main">
            <span className="pv-health-year-num">
              {formatPct(health.arrayPrPct)}
            </span>
            <span className="pv-health-year-denom">/ 100%</span>
            <span className="pv-health-floor-pill">
              {health.measuredValidDays > 0
                ? `${health.totalMeasuredKwh.toFixed(1)} / ${health.totalExpectedPoaTempKwh.toFixed(1)} kWh`
                : "Awaiting days"}
            </span>
          </div>
          <div
            className="pv-health-term-track"
            role="progressbar"
            aria-valuenow={Math.round(prBarPct)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`POA+Temp PR ${formatPct(health.arrayPrPct)}`}
          >
            <div
              className="pv-health-term-fill"
              style={{ width: `${prBarPct.toFixed(1)}%` }}
            />
          </div>
          {health.measuredValidDays > 0 && (
            <div className="pv-health-basis">
              <div className="pv-health-basis-row">
                <span className="pv-health-basis-tag">MEAS</span>
                <span className="pv-health-basis-eq">
                  {health.totalMeasuredKwh.toFixed(1)} kWh ={" "}
                  {health.strings.map((s, idx) => (
                    <React.Fragment key={s.key}>
                      {idx > 0 && <span className="pv-health-basis-op"> + </span>}
                      <span
                        className="pv-health-basis-str"
                        style={{ color: PV_COLOR_MAP.get(s.key) ?? "#d6d9e4" }}
                        title={`${s.label} (${s.direction})`}
                      >
                        {s.actualKwh.toFixed(1)}
                      </span>
                    </React.Fragment>
                  ))}{" "}
                  <span className="pv-health-basis-note">kWh（PV1〜4 実測合計）</span>
                </span>
              </div>
              <div className="pv-health-basis-row">
                <span className="pv-health-basis-tag is-exp">EXP</span>
                <span className="pv-health-basis-eq">
                  {health.totalExpectedPoaTempKwh.toFixed(1)} kWh ={" "}
                  {health.strings.map((s, idx) => (
                    <React.Fragment key={s.key}>
                      {idx > 0 && <span className="pv-health-basis-op"> + </span>}
                      <span
                        className="pv-health-basis-str"
                        style={{ color: PV_COLOR_MAP.get(s.key) ?? "#d6d9e4" }}
                        title={`${s.label} (${s.direction} ${s.ratedKw.toFixed(3)}kW)`}
                      >
                        {s.expectedPoaTempKwh.toFixed(1)}
                      </span>
                    </React.Fragment>
                  ))}{" "}
                  <span className="pv-health-basis-note">kWh（Σ 系統kW×方位別POA×温度補正）</span>
                </span>
              </div>
            </div>
          )}
          <div className="pv-health-term-sub">
            {health.measuredValidDays > 0
              ? `${health.measuredValidDays} valid days · Hay-Davies POA + Ross Temp (${health.tempCoeffPctPerC}%/°C)`
              : "Awaiting completed full-day telemetry & Open-Meteo irradiance"}
          </div>
        </div>
      </div>

      {/* 中段: 1段目 = PV1-4 ストリング別診断表 (方位・kW個別列 / STATUS中央), 2段目 = PV1 vs PV3 WEST比較 */}
      <div className="pv-health-mid-grid">
        <div className="pv-spec-table-card pv-health-table-card">
          <table className="pv-spec-table pv-health-table">
            <thead>
              <tr>
                <th>STRING</th>
                <th>DIR</th>
                <th className="is-num">CAP.</th>
                <th className="is-num">MEAS / POA</th>
                <th className="is-num">YIELD</th>
                <th className="is-num">PR%</th>
                <th className="is-center">STATUS</th>
              </tr>
            </thead>
            <tbody>
              {health.strings.map((s) => {
                const color = PV_COLOR_MAP.get(s.key) ?? "#d6d9e4";
                const sMeta = STATUS_META[s.status];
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
                      {s.actualKwh.toFixed(1)}
                      <span className="pv-spec-unit">/{s.expectedPoaTempKwh.toFixed(1)}</span>
                    </td>
                    <td className="is-num">
                      {s.specificYieldKwhPerKwp.toFixed(1)}
                      <span className="pv-spec-unit pv-health-yield-unit">kWh/kWp</span>
                    </td>
                    <td className={`is-num pv-health-pr-cell ${prToneClass(s.status)}`}>
                      {formatPct(s.prPct)}
                    </td>
                    <td className="is-center">
                      <span className={`pv-health-mini-pill ${sMeta.className}`}>
                        {sMeta.shortLabel}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="sim-summary-card pv-health-pair-card">
          <div className="pv-health-pair-head">
            <div>
              <div className="pv-health-pair-title">WEST MATCHED-PLANE</div>
              <div className="pv-health-pair-sub">PV1 vs PV3 · Same 30.54° Slope</div>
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
              <span>75%</span>
              <span>85%</span>
              <span>100%</span>
              <span>115%</span>
              <span>125%</span>
            </div>
          </div>

          <div className="pv-health-pair-metrics">
            <div className="pv-health-pair-stat">
              <span className="pv-health-pair-key">PV1 (1.705kW)</span>
              <span className="pv-health-pair-num">
                {health.pv1VsPv3.pv1SpecificYield.toFixed(1)} kWh/kWp
              </span>
            </div>
            <div className="pv-health-pair-stat">
              <span className="pv-health-pair-key">PV3 (1.395kW)</span>
              <span className="pv-health-pair-num">
                {health.pv1VsPv3.pv3SpecificYield.toFixed(1)} kWh/kWp
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function WarrantyCurveView({ data }: { data: PvHealthPayload | null }) {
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
                GUARANTEE FLOOR
              </span>
              <span className="pv-health-leg-item">
                <span className="pv-health-leg-dot" />
                STC EST. RETENTION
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
              <div className="pv-health-kpi-label">EST. STC OUTPUT</div>
              <div className="pv-health-kpi-val">
                {formatPct(health.arrayRetentionPct)}
              </div>
              <div className="pv-health-kpi-sub">
                BOS 94.5% adj · γ {health.tempCoeffPctPerC}%/°C
              </div>
            </div>

            <div className="pv-health-kpi-cell pv-warranty-kpi-card">
              <div className="pv-health-kpi-label">SIMULATED PACE</div>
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
    </div>
  );
}

function PvHealthGuideView() {
  return (
    <div className="pv-guide-stack">
      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">診断の目的と対象データ</span>
        </div>
        <ul className="pv-guide-bullets">
          <li>気象データと系統の実測値を突合し、パネルの不具合・汚れ・影の影響等を早期に検知</li>
          <li>900分以上の実測完了日のみ評価対象、推計補完日や当日は除外（3日未満は WAIT）</li>
        </ul>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">指標・診断表の用語</span>
        </div>
        <div className="pv-guide-kv-list is-inline-terms">
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">POA</span>
            <span className="pv-guide-val">
              パネル面内日射量（Plane of Array）。屋根勾配と各方位を考慮した傾斜面への入射日射量
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">PR</span>
            <span className="pv-guide-val">
              発電効率比（Performance Ratio）。理論上の期待発電量に対する実測発電量の割合
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">POA+TEMP PR</span>
            <span className="pv-guide-val">
              温度補正後PR。POAに外気温と温度係数（-0.29%/°C）の温度補正を加えた期待発電量（EXP）との比率
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">EXP</span>
            <span className="pv-guide-val">
              期待発電量（Expected Energy / IEC規格 E_exp 相当）。BOS損失や影を除いた温度補正済みPOAの理論基準値（理想基準=100%、プラス公差や低温条件で100%超の場合あり）
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">MEAS / POA</span>
            <span className="pv-guide-val">
              対象期間の実測発電量（MEAS: Measured Energy）合計と温度補正済みPOA期待発電量（EXP）合計の対比（kWh）
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">YIELD</span>
            <span className="pv-guide-val">
              設置容量 1kWp あたりの累計比発電量（kWh/kWp）
            </span>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">STATUS と西面比較の基準</span>
        </div>
        <div className="pv-guide-kv-list is-inline-terms">
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">PR 判定</span>
            <span className="pv-guide-val">
              68%以上で OK、55〜68%未満で WATCH、55%未満で CHECK（全系統共通）
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key is-yellow">PV1 vs PV3</span>
            <span className="pv-guide-val">
              同じ西面・30.54°勾配同士の比発電量比（kWh/kWp比）による気象誤差を相殺した異常監視（85〜115%で正常）
            </span>
          </div>
        </div>
      </div>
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
          <span className="pv-guide-title">目的と 2ページ目指標の見方</span>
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
        <div className="pv-guide-legend-rows">
          <div className="pv-guide-legend-row">
            <span className="pv-guide-legend-tag is-yellow">
              <span className="pv-health-leg-line" />
              GUARANTEE FLOOR
            </span>
            <span className="pv-guide-val">
              最低保証ライン（2026年 99.0% → 年-0.4% → 2055年度 87.4%）
            </span>
          </div>
          <div className="pv-guide-legend-row">
            <span className="pv-guide-legend-tag is-cyan">
              <span className="pv-health-leg-dot" />
              STC EST. RETENTION
            </span>
            <span className="pv-guide-val">
              年度累計の実測ベース推定維持率（保証下限の大幅下回り時は赤点表示）
            </span>
          </div>
          <div className="pv-guide-legend-row">
            <span className="pv-guide-legend-tag">EST. STC OUTPUT</span>
            <span className="pv-guide-val">
              直流非パネル損失（5.5%）を割り戻した最新の推定出力率（青点の算出元）
            </span>
          </div>
          <div className="pv-guide-legend-row">
            <span className="pv-guide-legend-tag">SIMULATED PACE</span>
            <span className="pv-guide-val">
              同期間のメーカー試算（CanaTARO 日割り・年-0.4%減衰考慮）に対する実測ペース比
            </span>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">推定維持率の計算方法と理由</span>
        </div>
        <div className="pv-guide-split-grid">
          <div className="pv-guide-subbox">
            <div className="pv-guide-calc-head">
              <span className="pv-guide-subbox-title">1年目（仮基準）</span>
              <span className="pv-guide-formula">PR% ÷ 0.945</span>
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

export function mountOrUpdatePvHealthGuideView(_data: PvHealthPayload | null): void {
  mountCachedRoot("pv-health-guide-root", <PvHealthGuideView />);
}

export function mountOrUpdateWarrantyCurveView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-curve-root", <WarrantyCurveView data={data} />);
}

export function mountOrUpdateWarrantyGuideView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-guide-root", <WarrantyGuideView data={data} />);
}
