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
  WARRANTY_ID,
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
    warrantyId: WARRANTY_ID,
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
    calibrationNote: "Awaiting telemetry & Open-Meteo irradiance sync...",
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
        <span>YEAR {pt.year} / 30</span>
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
              <span>ID {health.warrantyId}</span>
              <span className="pv-health-dot-sep">·</span>
              <span>START {startFormatted}</span>
              <span className="pv-health-dot-sep">·</span>
              <span>{health.productWarrantyYears}YR PRODUCT</span>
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

      {/* 中段: PV1-4 文字列別診断 + PV1 vs PV3 WEST同一面相対比較 */}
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
          <span className="summary-subpage-title">
            30-YEAR OUTPUT WARRANTY CURVE (99.0% → 87.4%)
          </span>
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
            <ResponsiveContainer width="100%" height={182}>
              <ComposedChart
                data={health.warrantyCurve}
                margin={{ top: 8, right: 10, left: -14, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="warrantyFloorFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#4ade80" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="#4ade80" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke="#30333c"
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="year"
                  ticks={[1, 5, 10, 15, 20, 25, 30]}
                  tickFormatter={(v) => `Y${v}`}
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
                  stroke="#4ade80"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: "#4ade80", stroke: "#18191d", strokeWidth: 1.5 }}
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
          <span className="pv-guide-title">
            パネル診断・判定ロジック解説（3ページ目）
          </span>
          <span className={`pv-health-mini-pill ${overallMeta.className}`}>
            現在: {overallMeta.label} ({health.measuredValidDays}日)
          </span>
        </div>
        <ul className="pv-guide-list">
          <li>
            <strong>対象データの抽出:</strong> 推計補完日（<code>samples IS NULL</code>）や当日の途中経過を除き、1日の計測が十分揃った<strong>実測完了日（原則 900分以上）</strong>と Open-Meteo 日射データの突合日を評価します（3日未満は <code>COLLECTING / WAIT</code>）。
          </li>
          <li>
            <strong>HEALTHY の総合条件:</strong> 各ストリング（<code>PV1〜PV4</code>）の PR%、西面ペア比較（<code>PV1 vs PV3</code>）、および年次出力保証下限の<strong>すべてで WATCH・CHECK がゼロ</strong>のとき <code>HEALTHY</code> と判定されます。
          </li>
        </ul>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">上段指標・ストリング診断表の用語と OK 基準</span>
        </div>
        <ul className="pv-guide-list">
          <li>
            <strong>FLOOR (保証下限):</strong> 保証書 <code>{health.warrantyId}</code>（{health.warrantyStartDate.replace(/-/g, "/")}開始・製品25年 / 出力30年）に基づく下限値。1年目は <strong>99.0%</strong>、2〜30年目は年最大劣化 <strong>-0.4%/年</strong>（30年目末 <strong>87.4%</strong>）。
          </li>
          <li>
            <strong>POA+TEMP PR / PR%:</strong> Open-Meteo の直達・散乱・全天日射量と外気温から、屋根勾配 <strong>30.54°</strong>・各方位の面内期待発電量（Hay-Daviesモデル＋入射角補正＋Rossセル温度推定・温度係数 <strong>-0.29%/°C</strong>）を算出し、<code>実測kWh ÷ 期待kWh × 100</code> を表示。
          </li>
          <li>
            <strong>STATUS: OK となる閾値:</strong> 西・東面（<code>PV1 / PV2 / PV3</code>）は <strong>PR 68%以上</strong>で <code>OK</code>（55〜68% <code>WATCH</code> / 55%未満 <code>CHECK</code>）。北面（<code>PV4</code>）は冬季に直達光がほぼ当たらず散乱光主体・周辺遮蔽の影響が大きいため <strong>PR 50%以上</strong>で <code>OK</code>（38〜50% <code>WATCH</code> / 38%未満 <code>CHECK</code>）。
          </li>
          <li>
            <strong>EST. STC OUTPUT / SIMULATED PACE:</strong> <code>EST. STC OUTPUT</code> は直流配線・ミスマッチ等の非パネル損失 5.5%（係数 0.945）を割り戻した STC換算推定出力、<code>SIMULATED PACE</code> はカナディアンソーラーの月次試算日割り値に対する実測ペース比です。
          </li>
          <li>
            <strong>MEAS / POA と YIELD:</strong> 対象期間の <code>実測合計 / 面内期待合計 (kWh)</code> と、設備容量 1kW あたりの発電効率 <code>kWh/kWp</code> を示します。
          </li>
        </ul>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">WEST MATCHED-PLANE（PV1 vs PV3 相対比較）</span>
        </div>
        <ul className="pv-guide-list">
          <li>
            <strong>同一条件での直接比較:</strong> <code>PV1</code>（1.705kW）と <code>PV3</code>（1.395kW）は同じ<strong>西向き・30.54°勾配</strong>のため同じ日射・気温を受けます。天候・気象モデル誤差の影響を受けずに 1kWあたり発電量比 <code>(PV1÷1.705) ÷ (PV3÷1.395)</code> を監視できます。
          </li>
          <li>
            <strong>判定バンド:</strong> パネル構成差・端部の影を考慮し <strong>85%〜115%</strong> を正常（<code>HEALTHY</code>）、75〜85% / 115〜125% を <code>WATCH</code>、それ以外を <code>CHECK</code> として部分影・汚れ・配線不良を早期検知します。
          </li>
        </ul>
      </div>
    </div>
  );
}

function WarrantyGuideView({ data }: { data: PvHealthPayload | null }) {
  const health = data ?? buildFallbackHealthPayload();
  const isInitialPhase = health.measuredValidDays < 3;
  const isCalibrating =
    health.measuredValidDays >= 3 && health.measuredValidDays < 60;

  const statusJa = isInitialPhase
    ? `実測完了日と Open-Meteo 日射データの蓄積を待機中です（現在 ${health.measuredValidDays} / 3日以上）。`
    : isCalibrating
      ? `Year 1 の季節・環境ベースラインを計測中です（有効実測 ${health.measuredValidDays}日 / Open-Meteo POA+気温補正・PV1/PV3 西面比較が稼働中）。特に冬場は太陽高度が低く近隣の建物や地形の影（Horizon shading）の影響を受けやすいため、パネルが正常でも絶対 PR% や推定値が低めに出ることがあります。`
      : `有効実測 ${health.measuredValidDays}日分のデータに基づき、Open-Meteo Hay-Davies 面内日射＋Rossセル温度補正（-0.29%/°C）でキャリブレーション済みです。`;

  return (
    <div className="pv-guide-stack">
      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">
            30年出力保証カーブ（2ページ目下部）の見方と解釈
          </span>
        </div>
        <div className="pv-guide-pills">
          <span className="pv-guide-pill">
            経過年: YEAR {health.currentYear} / {health.outputWarrantyYears}
          </span>
          <span className="pv-guide-pill is-green">
            保証下限: {health.guaranteeFloorPct.toFixed(1)}%
          </span>
          <span className="pv-guide-pill is-cyan">
            STC換算推定: {formatPct(health.arrayRetentionPct)}
          </span>
          <span className="pv-guide-pill">
            POA+TEMP PR: {formatPct(health.arrayPrPct)}
          </span>
        </div>
        <ul className="pv-guide-list">
          <li>
            <strong>緑の線（GUARANTEE FLOOR: 99.0% → 87.4%）:</strong> カナディアンソーラー保証書（<code>{health.warrantyId}</code>）に基づく公称出力下限ラインです。1年目は <strong>99.0%</strong>、2〜30年目は年最大劣化 <strong>-0.4%/年</strong>（30年目末 <strong>87.4%</strong>）を下回らないことを保証しています。
          </li>
          <li>
            <strong>青い点（STC EST. RETENTION）の1年目の解釈:</strong> 1年目は前年データがないため、暫定的に <code>実測 PR% ÷ 0.945</code>（直流配線・ミスマッチ等の非パネル損失 5.5% 補正）を表示しています。Open-Meteo の日射モデルには近隣住宅・電柱・地形による朝夕の影が含まれないため、太陽高度が低い秋〜冬は<strong>新品でも緑線（99.0%）を下回って見える場合</strong>があります（120日未満の軽微な下振れは赤点・異常判定にしません）。
          </li>
          <li>
            <strong>青い点（STC EST. RETENTION）の2年目以降の解釈:</strong> 1年目の実測日が <strong>60日以上</strong> 貯まると、1年目のこの家の実測 PR を <strong>99.5%基準</strong> に設定し、2年目以降は <code>(その年の実測 PR ÷ 1年目の実測 PR) × 99.5%</code> を表示します。これにより周囲の影などの固定誤差が相殺され、パネル自体の経年劣化（年 -0.4% 以内か）を高精度に監視できます（実測30日以上で保証下限を 2.0% 超下回ると赤点・<code>CHECK</code> になります）。
          </li>
        </ul>
      </div>

      <div className="sim-summary-card pv-guide-card">
        <div className="pv-guide-head">
          <span className="pv-guide-title">現在のキャリブレーション状態と免責注記</span>
        </div>
        <p className="pv-guide-body">{statusJa}</p>
        <p className="pv-guide-body">
          ※ 公式なメーカー保証判定は <strong>IEC 61215 / JIS C 61215</strong> に定める標準試験状態（STC）での測定により決定されます。本ダッシュボードの数値は気象データを用いた参考推定値です。
        </p>
        <div className="pv-guide-raw-box">
          <div>{health.calibrationNote}</div>
          <div>
            * Advisory telemetry estimate only (Open-Meteo Hay-Davies POA + Ross cell temp + 94.5% DC BOS). Official Canadian Solar claims require IEC 61215 / JIS C 61215 STC testing.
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
