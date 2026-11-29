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
    overallStatus: "COLLECTING",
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
      pairLabel: "PV1 vs PV3 (WEST 30.5°)",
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
  const overallMeta = STATUS_META[health.overallStatus];
  const pairMeta = STATUS_META[health.pv1VsPv3.status];

  const startFormatted = health.warrantyStartDate.replace(/-/g, "/");
  const termPct = Math.min(
    100,
    Math.max(1.5, (health.currentYear / health.outputWarrantyYears) * 100),
  );

  // PV1/PV3 ゲージバー (範囲: 75% .. 125%, 正常バンド 85% .. 115%)
  const ratioVal = health.pv1VsPv3.ratioPct;
  const gaugeMarkerLeftPct =
    ratioVal !== null
      ? Math.min(98, Math.max(2, ((ratioVal - 75) / 50) * 100))
      : null;

  return (
    <div className="pv-health-wrap">
      {/* 上段: 保証サマリー & 全体PRカード */}
      <div className="sim-summary-card pv-health-summary-card">
        <div className="pv-health-top-row">
          <div className="pv-health-title-block">
            <div className="pv-health-card-kicker">OUTPUT WARRANTY &amp; PANEL HEALTH</div>
            <div className="pv-health-cert-line">
              <span>START {startFormatted}</span>
              <span className="pv-health-dot-sep">·</span>
              <span>{health.productWarrantyYears}YR PRODUCT</span>
              <span className="pv-health-dot-sep">·</span>
              <span>{health.outputWarrantyYears}YR OUTPUT</span>
            </div>
          </div>
          <span className={`pv-health-badge ${overallMeta.className}`}>
            <span className="pv-health-badge-dot" />
            {overallMeta.label}
          </span>
        </div>

        <div className="pv-health-hero-grid">
          <div className="pv-health-term-box">
            <div className="pv-health-term-main">
              <span className="pv-health-year-num">YEAR {health.currentYear}</span>
              <span className="pv-health-year-denom">
                / {health.outputWarrantyYears}
              </span>
              <span className="pv-health-floor-pill">
                FLOOR {health.guaranteeFloorPct.toFixed(1)}%
              </span>
            </div>
            <div
              className="pv-health-term-track"
              role="progressbar"
              aria-valuenow={health.currentYear}
              aria-valuemin={1}
              aria-valuemax={health.outputWarrantyYears}
            >
              <div
                className="pv-health-term-fill"
                style={{ width: `${termPct.toFixed(1)}%` }}
              />
            </div>
            <div className="pv-health-term-sub">
              Day {health.daysInCurrentYear} / {health.totalDaysInCurrentYear} (Yr{" "}
              {health.currentYear}) · -0.4%/yr → 87.4% at Yr 30
            </div>
          </div>

          <div className="pv-health-kpi-strip">
            <div className="pv-health-kpi-cell">
              <div className="pv-health-kpi-label">POA+TEMP PR</div>
              <div className={`pv-health-kpi-val ${overallMeta.className}`}>
                {formatPct(health.arrayPrPct)}
              </div>
              <div className="pv-health-kpi-sub">
                {health.measuredValidDays > 0
                  ? `${health.totalMeasuredKwh.toFixed(1)} / ${health.totalExpectedPoaTempKwh.toFixed(1)} kWh (${health.measuredValidDays}d)`
                  : "Awaiting days"}
              </div>
            </div>

            <div className="pv-health-kpi-cell">
              <div className="pv-health-kpi-label">EST. STC OUTPUT</div>
              <div className="pv-health-kpi-val">
                {formatPct(health.arrayRetentionPct)}
              </div>
              <div className="pv-health-kpi-sub">
                BOS 94.5% adj · γ {health.tempCoeffPctPerC}%/°C
              </div>
            </div>

            <div className="pv-health-kpi-cell">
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
      </div>

      {/* 中段: PV1-4 ストリング別診断 + PV1 vs PV3 WEST同一面相対比較 */}
      <div className="pv-health-mid-grid">
        <div className="pv-spec-table-card pv-health-table-card">
          <table className="pv-spec-table pv-health-table">
            <thead>
              <tr>
                <th>STRING</th>
                <th className="is-num">MEAS / POA</th>
                <th className="is-num">YIELD</th>
                <th className="is-num">PR%</th>
                <th className="is-num">STATUS</th>
              </tr>
            </thead>
            <tbody>
              {health.strings.map((s) => {
                const color = PV_COLOR_MAP.get(s.key) ?? "#d6d9e4";
                const sMeta = STATUS_META[s.status];
                return (
                  <tr key={s.key}>
                    <td>
                      <span className="pv-spec-name">
                        <span
                          className="pv-dot-color"
                          style={{ backgroundColor: color }}
                        />
                        {s.label}
                        <span className="pv-health-str-dir">
                          {s.direction} · {s.ratedKw.toFixed(2)}kW
                        </span>
                      </span>
                    </td>
                    <td className="is-num">
                      {s.actualKwh.toFixed(1)}
                      <span className="pv-spec-unit"> / {s.expectedPoaTempKwh.toFixed(1)}</span>
                    </td>
                    <td className="is-num">
                      {s.specificYieldKwhPerKwp.toFixed(1)}
                      <span className="pv-spec-unit"> kWh/kW</span>
                    </td>
                    <td className={`is-num pv-health-pr-cell ${prToneClass(s.status)}`}>
                      {formatPct(s.prPct)}
                    </td>
                    <td className="is-num">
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
              <div className="pv-health-pair-sub">PV1 vs PV3 · Same 30.5° Slope</div>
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
                {health.pv1VsPv3.pv1SpecificYield.toFixed(1)} kWh/kW
              </span>
            </div>
            <div className="pv-health-pair-stat">
              <span className="pv-health-pair-key">PV3 (1.395kW)</span>
              <span className="pv-health-pair-num">
                {health.pv1VsPv3.pv3SpecificYield.toFixed(1)} kWh/kW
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
            <ResponsiveContainer width="100%" height={155}>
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
      </section>
    </div>
  );
}

function PvHealthGuideView({ data }: { data: PvHealthPayload | null }) {
  const health = data ?? buildFallbackHealthPayload();
  const overallMeta = STATUS_META[health.overallStatus];

  return (
    <div className="pv-guide-stack">
      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">1. 診断の目的と評価データ</span>
          <span className={`pv-health-mini-pill ${overallMeta.className}`}>
            {overallMeta.label} · 有効 {health.measuredValidDays}日
          </span>
        </div>
        <p className="pv-guide-lead">
          気象データ（Open-Meteo）と系統ごとの実測値を毎日突き合わせ、パネルの不具合・汚れ・影の影響を早期に検知します。
        </p>
        <div className="pv-guide-kv-list">
          <div className="pv-guide-kv">
            <span className="pv-guide-key">対象データ</span>
            <span className="pv-guide-val">
              1日の記録が揃った実測完了日（900分以上）のみ評価し、推計補完日や当日は除外します（3日未満は WAIT）。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">総合判定</span>
            <span className="pv-guide-val">
              全ストリングの PR%・西面比較（PV1 vs PV3）・保証下限のすべてで WATCH / CHECK がゼロのとき HEALTHY になります。
            </span>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">2. 主な用語の意味</span>
        </div>
        <div className="pv-guide-kv-list">
          <div className="pv-guide-kv">
            <span className="pv-guide-key">FLOOR</span>
            <span className="pv-guide-val">
              出力保証の下限値。1年目は 99.0%、2〜30年目は年 -0.4% ずつ下がり 30年目末で 87.4% です。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">POA+TEMP PR</span>
            <span className="pv-guide-val">
              屋根勾配（30.54°）・各方位の面内日射とパネル温度（-0.29%/°C）から算出した理論値に対する達成率です。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">EST. STC OUTPUT</span>
            <span className="pv-guide-val">
              実測 PR% から直流配線やミスマッチ等の非パネル損失（5.5%）を割り戻し、新品基準（STC）相当に換算した推定値です。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">SIMULATED PACE</span>
            <span className="pv-guide-val">
              メーカー試算（CanaTARO 月次予測を日割り積算）に対する実際の発電ペース比です。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">MEAS/POA · YIELD</span>
            <span className="pv-guide-val">
              期間合計の「実測 / 理論期待 (kWh)」と、パネル容量 1kW あたりの発電量（kWh/kWp）です。
            </span>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">3. STATUS: OK と西面比較の基準</span>
        </div>
        <div className="pv-guide-kv-list">
          <div className="pv-guide-kv">
            <span className="pv-guide-key">東・西面 (PV1〜3)</span>
            <span className="pv-guide-val">
              PR 68%以上 で OK（55〜68% WATCH / 55%未満 CHECK）。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">北面 (PV4)</span>
            <span className="pv-guide-val">
              冬は直達光がほぼ当たらず周囲遮蔽の影響も大きいため、PR 50%以上 で OK（38〜50% WATCH / 38%未満 CHECK）。
            </span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">PV1 vs PV3</span>
            <span className="pv-guide-val">
              同じ西面・30.54°勾配同士で 1kWあたりの発電量を比較し、気象誤差を相殺。85%〜115% で正常です。
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function WarrantyGuideView({ data }: { data: PvHealthPayload | null }) {
  const health = data ?? buildFallbackHealthPayload();
  const statusSummary =
    health.measuredValidDays < 3
      ? `現在、有効な実測データを収集中です（${health.measuredValidDays} / 3日以上）。`
      : health.measuredValidDays < 60
        ? `1年目の基準値を計測中です（有効実測 ${health.measuredValidDays}日）。冬場は太陽高度が低く周囲の建物や地形の影が入りやすいため、120日未満での下振れでは異常判定にしません。`
        : `有効実測 ${health.measuredValidDays}日分の気象データ（POA+気温補正）で評価中です。`;

  return (
    <div className="pv-guide-stack">
      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">1. グラフの目的と見方</span>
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
          30年保証（1年目 99.0% → 年-0.4% → 30年目 87.4%）の基準を実際のパネル出力が上回っているかを年次で確認します。
        </p>
        <div className="pv-guide-split-grid">
          <div className="pv-guide-subbox is-yellow">
            <div className="pv-guide-subbox-head">
              <span className="pv-health-leg-line" />
              <span>GUARANTEE FLOOR (黄線)</span>
            </div>
            <p className="pv-guide-subbox-text">
              保証規約で定められた最低出力ライン。2026年の 99.0% から毎年 0.4% 下がり、2055年度に 87.4% になります。
            </p>
          </div>
          <div className="pv-guide-subbox is-cyan">
            <div className="pv-guide-subbox-head">
              <span className="pv-health-leg-dot" />
              <span>STC EST. RETENTION (青点)</span>
            </div>
            <p className="pv-guide-subbox-text">
              実測から逆算した各年の推定維持率。2年目以降に保証下限を大きく下回ると赤点に変わります。
            </p>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">2. 推定維持率の計算方法と理由</span>
        </div>
        <div className="pv-guide-split-grid">
          <div className="pv-guide-subbox">
            <div className="pv-guide-subbox-title">1年目（仮基準）</div>
            <div className="pv-guide-formula">実測 PR% ÷ 0.945</div>
            <p className="pv-guide-subbox-text">
              比較する前年がないため、配線やミスマッチ等の直流ロス（5.5%）を割り戻して評価。周囲の影の影響も含むため、冬は99%未満に出ることがあります。
            </p>
          </div>
          <div className="pv-guide-subbox">
            <div className="pv-guide-subbox-title">2年目以降（前年比基準）</div>
            <div className="pv-guide-formula">(当年 PR ÷ 1年目 PR) × 99.5%</div>
            <p className="pv-guide-subbox-text">
              1年目（60日以上蓄積後）を基準にすることで、近隣の建物や山の影を毎年相殺し、純粋な経年劣化だけを高精度に抽出します。
            </p>
          </div>
        </div>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">3. 現在の状況と注意事項</span>
        </div>
        <div className="pv-guide-kv-list">
          <div className="pv-guide-kv">
            <span className="pv-guide-key">現在の状態</span>
            <span className="pv-guide-val">{statusSummary}</span>
          </div>
          <div className="pv-guide-kv">
            <span className="pv-guide-key">保証の基準</span>
            <span className="pv-guide-val">
              本表示は気象モデルを用いた参考値です。公式な出力保証の合否判定は IEC 61215 / JIS C 61215 の標準試験状態（STC）で決定されます。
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

export function mountOrUpdatePvHealthGuideView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-health-guide-root", <PvHealthGuideView data={data} />);
}

export function mountOrUpdateWarrantyCurveView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-curve-root", <WarrantyCurveView data={data} />);
}

export function mountOrUpdateWarrantyGuideView(data: PvHealthPayload | null): void {
  mountCachedRoot("pv-warranty-guide-root", <WarrantyGuideView data={data} />);
}
