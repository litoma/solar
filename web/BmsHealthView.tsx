import React, { useMemo, useState } from "react";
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
import {
  BMS_MIN_CAP_DROP_KWH_FOR_SLOPE,
  BMS_MIN_OBSERVED_DAYS_FOR_SLOPE,
  BMS_RATED_CAP_KWH_DEFAULT,
  LFP_TYPICAL_CYCLE_LIFE_MAX,
  LFP_TYPICAL_CYCLE_LIFE_MIN,
  buildEmptyBmsHealthPayload,
  computeBmsLifespanProjection,
  type BmsCellAnomalyEvent,
  type BmsCellLifetimeStat,
  type BmsDailyHealthPoint,
  type BmsHealthPayload,
  type BmsHealthStatus,
  type BmsLiveCellSnapshot,
} from "./bmsHealth";
import { ScrambleNum } from "./randomText";
import { CSS_VAR } from "./theme";

const STATUS_META: Record<BmsHealthStatus, { label: string; className: string }> = {
  HEALTHY: { label: "HEALTHY", className: "is-healthy" },
  WATCH: { label: "WATCH", className: "is-watch" },
  CHECK: { label: "CHECK", className: "is-check" },
  COLLECTING: { label: "COLLECTING", className: "is-collecting" },
};

function formatShortDate(jstDate: string): string {
  return jstDate.slice(5).replace("-", "/");
}

function formatEventDateTime(ts: number): string {
  const d = new Date((ts + 32400) * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${mm}/${dd} ${hh}:${mi}`;
}

function formatCellId(cell: number): string {
  return `#${String(cell).padStart(2, "0")}`;
}

function getCellSeverityClass(stat: BmsCellLifetimeStat): string {
  const absPeak = Math.abs(stat.peakDiffMv);
  const hits = stat.maxHits + stat.minHits;
  if (absPeak >= 60 || hits >= 30 || stat.midAvgAbsDevMv >= 6) {
    return "is-high";
  }
  if (absPeak >= 30 || hits >= 8 || stat.midAvgAbsDevMv >= 3) {
    return "is-elevated";
  }
  if (absPeak >= 15 || hits >= 1 || stat.midAvgAbsDevMv >= 1.5) {
    return "is-mild";
  }
  return "is-normal";
}

interface TrendTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: BmsDailyHealthPoint }>;
}

function BmsTrendTooltip({ active, payload }: TrendTooltipProps) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const pt = payload[0].payload;
  return (
    <div className="sim-tooltip pv-health-tooltip">
      <div className="sim-tooltip-title">{pt.date}</div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label" style={{ color: CSS_VAR.battery }}>
          BMS CAP (0x5046):
        </span>
        <span className="sim-tooltip-val">
          {pt.capKwh !== null ? `${pt.capKwh.toFixed(1)} kWh` : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label" style={{ color: CSS_VAR.sell }}>
          IMPLIED CAP:
        </span>
        <span className="sim-tooltip-val">
          {pt.impliedCapKwh !== null ? `${pt.impliedCapKwh.toFixed(2)} kWh` : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">SOH:</span>
        <span className="sim-tooltip-val">
          {pt.sohPct !== null ? `${pt.sohPct.toFixed(1)}%` : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label" style={{ color: CSS_VAR.use }}>
          PLATEAU ΔmV:
        </span>
        <span className="sim-tooltip-val">
          {pt.deltaMidAvgMv !== null ? `${pt.deltaMidAvgMv.toFixed(1)} mV` : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label" style={{ color: CSS_VAR.solar }}>
          MAX ΔmV:
        </span>
        <span className="sim-tooltip-val">
          {pt.deltaMaxMv !== null
            ? `${pt.deltaMaxMv} mV${pt.deltaMaxSoc !== null ? ` (SOC ${pt.deltaMaxSoc}%)` : ""}`
            : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="sim-tooltip-label">CHG / DISCHG:</span>
        <span className="sim-tooltip-val">
          {pt.chgKwh.toFixed(1)} / {pt.dischgKwh.toFixed(1)} kWh
        </span>
      </div>
    </div>
  );
}

export function BmsOverviewView({
  data,
  ratedCapFallback,
}: {
  data: BmsHealthPayload | null;
  ratedCapFallback: number;
}) {
  const health = data ?? buildEmptyBmsHealthPayload(ratedCapFallback);
  const ratedCap = health.ratedCapKwh || BMS_RATED_CAP_KWH_DEFAULT;
  const sohMeta = STATUS_META[health.sohStatus];
  const midMeta = STATUS_META[health.midDeltaStatus];

  const sohBarPct =
    health.sohPct !== null
      ? Math.min(100, Math.max(0, ((health.sohPct - 60) / 40) * 100))
      : 0;
  const sohAriaVal =
    health.sohPct !== null
      ? Math.round(Math.min(100, Math.max(60, health.sohPct)))
      : 60;

  const capLossKwh =
    health.firstCapKwh !== null && health.latestCapKwh !== null
      ? health.latestCapKwh - health.firstCapKwh
      : null;

  // トレンドグラフは BMS計測または充放電データのある全期間を表示
  const trendData = useMemo(
    () =>
      health.dailyHistory.filter(
        (d) =>
          d.capKwh !== null ||
          d.deltaMidAvgMv !== null ||
          d.deltaMaxMv !== null ||
          d.chgKwh > 0 ||
          d.dischgKwh > 0,
      ),
    [health.dailyHistory],
  );

  let minCapY = Math.floor(Math.max(8, ratedCap - 1.5) * 2) / 2;
  let maxCapY = Math.ceil((ratedCap + 0.5) * 2) / 2;
  let maxDeltaY = 40;
  for (const pt of trendData) {
    for (const v of [pt.capKwh, pt.impliedCapKwh]) {
      if (v === null) continue;
      if (v < minCapY) minCapY = Math.floor((v - 0.4) * 2) / 2;
      if (v > maxCapY) maxCapY = Math.ceil((v + 0.3) * 2) / 2;
    }
    if (pt.deltaMaxMv !== null && pt.deltaMaxMv > maxDeltaY) {
      maxDeltaY = Math.ceil(pt.deltaMaxMv / 20) * 20;
    }
  }

  return (
    <div className="bms-health-wrap">
      {/* 1段目: 容量劣化(SOH) と サイクル・セル均衡 サマリー */}
      <div className="sim-summary-grid">
        <div className="sim-summary-card bms-health-card">
          <div className="pv-health-top-row">
            <div className="pv-health-card-kicker">
              <span>CAPACITY &amp; SOH</span>
              <button
                type="button"
                className="pv-health-help-btn"
                aria-label="SOHの解説を表示"
                title="SOHの用語解説"
                onClick={() => {
                  window.dispatchEvent(
                    new CustomEvent("pv-open-help", { detail: "SOH" }),
                  );
                }}
              >
                ?
              </button>
            </div>
            <span className={`pv-health-mini-pill ${sohMeta.className}`}>
              {sohMeta.label}
            </span>
          </div>

          <div className="pv-health-term-box">
            <div className="pv-health-term-main">
              <span className="pv-health-term-val-group">
                <span className={`pv-health-year-num ${sohMeta.className}`}>
                  <ScrambleNum
                    value={health.sohPct !== null ? `${health.sohPct.toFixed(1)}%` : "—"}
                  />
                </span>
                <span className="pv-health-year-denom">/ 100%</span>
              </span>
              <div className="pv-health-bar-guide">
                <span className="is-check">&lt;80% CHECK</span>
                <span className="pv-health-bar-sep">/</span>
                <span className="is-warn">80–90% WATCH</span>
                <span className="pv-health-bar-sep">/</span>
                <span className="is-ok">≥90% OK</span>
              </div>
            </div>
            <div
              className="pv-health-term-track"
              role="progressbar"
              aria-valuenow={sohAriaVal}
              aria-valuemin={60}
              aria-valuemax={100}
              aria-label={`Battery SOH ${health.sohPct !== null ? `${health.sohPct.toFixed(1)}%` : "--"}`}
            >
              <div
                className="pv-health-term-fill-tri is-soh"
                style={{
                  clipPath: `inset(0 ${(100 - sohBarPct).toFixed(1)}% 0 0)`,
                }}
              />
              <div className="pv-health-term-tick is-soh-80" aria-hidden="true" />
              <div className="pv-health-term-tick is-soh-90" aria-hidden="true" />
            </div>
            <div className="pv-health-term-scale" aria-hidden="true">
              <span className="pv-health-term-tick-lbl is-start">60%</span>
              <span className="pv-health-term-tick-lbl is-soh-80">80%</span>
              <span className="pv-health-term-tick-lbl is-soh-90">90%</span>
              <span className="pv-health-term-tick-lbl is-end">100%</span>
            </div>
          </div>

          <div className="bms-health-kv-grid">
            <div className="bms-health-kv">
              <span className="bms-health-kv-k">BMS実容量 (0x5046)</span>
              <span className="bms-health-kv-v">
                <ScrambleNum
                  value={
                    health.latestCapKwh !== null
                      ? health.latestCapKwh.toFixed(1)
                      : "--"
                  }
                />
                <small> / {ratedCap.toFixed(1)} kWh</small>
                {capLossKwh !== null ? (
                  <span className="bms-health-cap-diff">
                    ({capLossKwh >= 0 ? "+" : ""}
                    {capLossKwh.toFixed(1)})
                  </span>
                ) : null}
              </span>
            </div>
            <div className="bms-health-kv">
              <span className="bms-health-kv-k">低負荷 換算推計</span>
              <span className="bms-health-kv-v">
                <ScrambleNum
                  value={
                    health.impliedCapKwh !== null
                      ? health.impliedCapKwh.toFixed(2)
                      : "--"
                  }
                />
                <small> kWh (batt_kwh ÷ SOC)</small>
              </span>
            </div>
          </div>
        </div>

        <div className="sim-summary-card bms-health-card">
          <div className="pv-health-top-row">
            <span className="pv-health-card-kicker">CYCLES &amp; CELL BALANCE</span>
            <span className={`pv-health-mini-pill ${midMeta.className}`}>
              MID {midMeta.label}
            </span>
          </div>

          <div className="bms-cycle-headline">
            <span className="bms-cycle-num">
              <ScrambleNum value={health.equivalentCycles.toFixed(1)} />
            </span>
            <span className="bms-cycle-unit">eq. cycles</span>
            {health.roundTripEffPct !== null ? (
              <span className="bms-cycle-eff">
                DC効率 <ScrambleNum value={`${health.roundTripEffPct.toFixed(1)}%`} />
              </span>
            ) : null}
          </div>

          <div className="bms-cycle-sub">
            累積 充電 <ScrambleNum value={health.totalChargeKwh.toFixed(1)} /> kWh · 放電{" "}
            <ScrambleNum value={health.totalDischargeKwh.toFixed(1)} /> kWh
          </div>

          <div className="bms-balance-split">
            <div className="bms-balance-box">
              <span className="bms-balance-k">平坦域 (SOC 20–85%)</span>
              <span className="bms-balance-v is-mid">
                <ScrambleNum
                  value={
                    health.midPlateauAvgDeltaMv !== null
                      ? `${health.midPlateauAvgDeltaMv.toFixed(1)}`
                      : "—"
                  }
                />
                <small> mV avg</small>
              </span>
              <span className="bms-balance-note">
                最大{" "}
                <ScrambleNum
                  value={
                    health.midPlateauMaxDeltaMv !== null
                      ? `${health.midPlateauMaxDeltaMv} mV`
                      : "—"
                  }
                />
              </span>
            </div>

            <div className="bms-balance-box">
              <span className="bms-balance-k">端域 (満充電/低SOC)</span>
              <span className="bms-balance-v is-knee">
                <ScrambleNum
                  value={
                    health.kneeMaxDeltaMv !== null ? `${health.kneeMaxDeltaMv}` : "—"
                  }
                />
                <small> mV max</small>
              </span>
              <span className="bms-balance-note">
                異常記録 <ScrambleNum value={String(health.eventCount)} />件
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2段目: 日別 容量 & セル乖離トレンド */}
      <section className="summary-graph-block" aria-label="Capacity and Cell Imbalance Trend">
        <div className="pv-specs-title-wrap">
          <div className="summary-subpage-head">
            <span className="summary-subpage-title">CAPACITY &amp; IMBALANCE TREND</span>
          </div>
          <div className="sim-note pv-specs-note">
            Tracks registered BMS capacity (0x5046), implied energy capacity, and plateau ΔmV trend.
          </div>
        </div>

        <div className="sim-chart-box">
          <div className="summary-chart-legend sim-chart-legend">
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.battery }}
              />
              <span style={{ color: CSS_VAR.battery }}>BMS CAP (kWh)</span>
            </span>
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.sell }}
              />
              <span style={{ color: CSS_VAR.sell }}>IMPLIED CAP</span>
            </span>
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.use }}
              />
              <span style={{ color: CSS_VAR.use }}>MID ΔmV</span>
            </span>
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.solar }}
              />
              <span style={{ color: CSS_VAR.solar }}>MAX ΔmV</span>
            </span>
          </div>

          {trendData.length === 0 ? (
            <div className="bms-empty-note">日別劣化データを収集中です…</div>
          ) : (
            <ResponsiveContainer width="100%" height={206}>
              <ComposedChart
                data={trendData}
                margin={{ top: 10, right: 6, left: -10, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="bmsMidDeltaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CSS_VAR.use} stopOpacity={0.28} />
                    <stop offset="100%" stopColor={CSS_VAR.use} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={CSS_VAR.borderSubtle}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tickFormatter={formatShortDate}
                  minTickGap={22}
                  tick={{
                    fill: CSS_VAR.textMuted,
                    fontSize: 10,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                  axisLine={{ stroke: CSS_VAR.borderDefault }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="cap"
                  domain={[minCapY, maxCapY]}
                  width={44}
                  tickFormatter={(v: number) => `${v.toFixed(1)}`}
                  tick={{
                    fill: CSS_VAR.batterySub,
                    fontSize: 10,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="mv"
                  orientation="right"
                  domain={[0, maxDeltaY]}
                  width={36}
                  tickFormatter={(v: number) => `${v}`}
                  tick={{
                    fill: CSS_VAR.textMuted,
                    fontSize: 10,
                    fontFamily: "JetBrains Mono, monospace",
                  }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: CSS_VAR.borderStrong, strokeDasharray: "3 3" }}
                  content={<BmsTrendTooltip />}
                />
                <ReferenceLine
                  yAxisId="cap"
                  y={ratedCap}
                  stroke={CSS_VAR.borderStrong}
                  strokeDasharray="3 3"
                />
                <Area
                  yAxisId="mv"
                  type="monotone"
                  dataKey="deltaMidAvgMv"
                  stroke={CSS_VAR.use}
                  strokeWidth={1.6}
                  fill="url(#bmsMidDeltaFill)"
                  connectNulls={true}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="mv"
                  type="monotone"
                  dataKey="deltaMaxMv"
                  stroke={CSS_VAR.solar}
                  strokeWidth={1.3}
                  strokeOpacity={0.78}
                  connectNulls={true}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="cap"
                  type="stepAfter"
                  dataKey="capKwh"
                  stroke={CSS_VAR.battery}
                  strokeWidth={2.2}
                  connectNulls={false}
                  dot={{ r: 2, fill: CSS_VAR.battery, strokeWidth: 0 }}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="cap"
                  type="monotone"
                  dataKey="impliedCapKwh"
                  stroke={CSS_VAR.sell}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  connectNulls={false}
                  dot={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>
    </div>
  );
}

export function BmsCellsView({
  data,
  ratedCapFallback,
  liveCells,
}: {
  data: BmsHealthPayload | null;
  ratedCapFallback: number;
  liveCells?: BmsLiveCellSnapshot | null;
}) {
  const health = data ?? buildEmptyBmsHealthPayload(ratedCapFallback);

  // 上位乖離セル TOP 6
  const topOutliers = useMemo(
    () =>
      [...health.cellStats]
        .filter((s) => s.sampleCount > 0)
        .sort((a, b) => {
          const scoreA =
            Math.abs(a.peakDiffMv) * 1.4 +
            a.midAvgAbsDevMv * 8 +
            (a.maxHits + a.minHits) * 0.6;
          const scoreB =
            Math.abs(b.peakDiffMv) * 1.4 +
            b.midAvgAbsDevMv * 8 +
            (b.maxHits + b.minHits) * 0.6;
          return scoreB - scoreA;
        })
        .slice(0, 6),
    [health.cellStats],
  );

  const [selectedCellIdx, setSelectedCellIdx] = useState<number | null>(null);
  const activeCellIdx = selectedCellIdx ?? topOutliers[0]?.cell ?? 1;
  const activeCellStat =
    health.cellStats.find((s) => s.cell === activeCellIdx) ??
    health.cellStats[0];

  const [bandFilter, setBandFilter] = useState<"ALL" | "MID" | "KNEE">("ALL");
  const midEventsCount = useMemo(
    () => health.events.filter((e) => e.band === "MID").length,
    [health.events],
  );
  const kneeEventsCount = useMemo(
    () => health.events.filter((e) => e.band === "KNEE").length,
    [health.events],
  );
  const filteredEvents: BmsCellAnomalyEvent[] = useMemo(() => {
    if (bandFilter === "ALL") return health.events;
    return health.events.filter((e) => e.band === bandFilter);
  }, [health.events, bandFilter]);

  const moduleGroups = [
    { module: 1, label: "MODULE 1 (#01–#16)", start: 1, end: 16 },
    { module: 2, label: "MODULE 2 (#17–#32)", start: 17, end: 32 },
    { module: 3, label: "MODULE 3 (#33–#48)", start: 33, end: 48 },
  ];

  const cellsMv = liveCells?.cellsMv ?? [];
  const liveMinMv =
    liveCells?.minMv ?? (cellsMv.length > 0 ? Math.min(...cellsMv) : null);
  const liveMaxMv =
    liveCells?.maxMv ?? (cellsMv.length > 0 ? Math.max(...cellsMv) : null);
  const liveAvgMv =
    liveCells?.avgMv ??
    (cellsMv.length > 0
      ? Math.round(cellsMv.reduce((a, b) => a + b, 0) / cellsMv.length)
      : null);
  const liveDeltaMv =
    liveMinMv !== null && liveMaxMv !== null ? liveMaxMv - liveMinMv : null;
  const liveMinCellNo =
    liveCells && liveCells.minCellIdx >= 0
      ? liveCells.minCellIdx + 1
      : cellsMv.length > 0
        ? cellsMv.indexOf(Math.min(...cellsMv)) + 1
        : null;

  const liveMedianMv = useMemo(() => {
    if (cellsMv.length === 0) return null;
    const sorted = [...cellsMv].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }, [cellsMv]);

  const activeLiveMv =
    activeCellStat && cellsMv.length >= activeCellStat.cell
      ? cellsMv[activeCellStat.cell - 1]
      : null;
  const activeLiveDiffMv =
    activeLiveMv !== null && liveMedianMv !== null
      ? Math.round(activeLiveMv - liveMedianMv)
      : null;

  return (
    <div className="bms-health-wrap">
      {/* 1段目: 48セル生涯偏差マップ + リアルタイム各セルmV統合 */}
      <section className="summary-graph-block" aria-label="48-Cell Lifetime Deviation Map">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">48-CELL LIFETIME DEVIATION MAP</span>
          <span className="ef-outline-badge bms-snap-badge">
            解析 <ScrambleNum value={health.totalSnapshotsAnalyzed.toLocaleString("ja-JP")} />回
          </span>
        </div>

        <div className="sim-summary-card bms-cell-map-card">
          <div className="bms-live-cell-summary">
            <div className="bms-box-head">
              <div className="bms-box-title-group">
                <span className="bms-box-key">CELL</span>
                <span className="bms-box-val">
                  <ScrambleNum value={liveMinMv !== null ? String(liveMinMv) : "--"} />〜
                  <ScrambleNum value={liveMaxMv !== null ? String(liveMaxMv) : "--"} /> mV
                </span>
                <span className="bms-box-sub">
                  AVG <ScrambleNum value={liveAvgMv !== null ? String(liveAvgMv) : "--"} /> mV /
                  差 Δ <ScrambleNum value={liveDeltaMv !== null ? String(liveDeltaMv) : "--"} /> mV
                  {liveMinCellNo !== null ? (
                    <>
                      {" "}
                      / 最低 #<ScrambleNum value={String(liveMinCellNo).padStart(2, "0")} />
                    </>
                  ) : null}
                </span>
              </div>
              <span
                className="ef-outline-badge bms-eval-badge"
                data-level={liveDeltaMv !== null && liveDeltaMv > 30 ? "warn" : undefined}
              >
                {liveDeltaMv === null ? (
                  "--"
                ) : (
                  <>
                    {liveDeltaMv <= 15 ? "良好" : liveDeltaMv <= 30 ? "標準" : "差拡大"} (Δ
                    <ScrambleNum value={String(liveDeltaMv)} />
                    mV)
                  </>
                )}
              </span>
            </div>
            <p className="bms-box-reason">
              最大と最小の差(Δ)が小さいほど均等（中間域で数mV〜15mV以下は良好）。各枠は上段＝セル番号、中段＝現在値(mV)、下段＝生涯最大乖離(±mV)を示し、満充電や放電末期にΔが広がらないか・特定の最低セルが固定化しないかを監視します
            </p>
          </div>

          {topOutliers.length > 0 ? (
            <div className="bms-outlier-strip" role="group" aria-label="要注意・上位乖離セル">
              {topOutliers.map((s) => {
                const isSelected = s.cell === activeCellIdx;
                const sevCls = getCellSeverityClass(s);
                return (
                  <button
                    key={s.cell}
                    type="button"
                    className={`bms-outlier-chip ${sevCls}${isSelected ? " is-selected" : ""}`}
                    onClick={() => setSelectedCellIdx(s.cell)}
                  >
                    <span className="bms-outlier-id">{formatCellId(s.cell)}</span>
                    <span className="bms-outlier-mod">M{s.module}</span>
                    <span className="bms-outlier-peak">
                      <ScrambleNum
                        value={`${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}`}
                      />
                      mV
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="bms-modules-grid">
            {moduleGroups.map((grp) => (
              <div key={grp.module} className="bms-module-box">
                <div className="bms-module-label">{grp.label}</div>
                <div className="bms-module-cells">
                  {health.cellStats
                    .filter((s) => s.cell >= grp.start && s.cell <= grp.end)
                    .map((s) => {
                      const sevCls = getCellSeverityClass(s);
                      const isSel = s.cell === activeCellIdx;
                      const liveMv = cellsMv.length >= s.cell ? cellsMv[s.cell - 1] : null;
                      return (
                        <button
                          key={s.cell}
                          type="button"
                          className={`bms-dev-cell ${sevCls}${isSel ? " is-selected" : ""}`}
                          title={`${formatCellId(s.cell)}: 現在 ${liveMv !== null ? `${liveMv}mV` : "--"} / 最大乖離 ${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}mV / MID平均 ${s.midAvgAbsDevMv.toFixed(1)}mV`}
                          onClick={() => setSelectedCellIdx(s.cell)}
                        >
                          <span className="bms-dev-id">{formatCellId(s.cell)}</span>
                          <span className="bms-dev-mv">
                            {liveMv !== null ? (
                              <>
                                <ScrambleNum value={String(liveMv)} />
                                <span className="bms-dev-unit">mV</span>
                              </>
                            ) : (
                              "—"
                            )}
                          </span>
                          <span className="bms-dev-val">
                            {s.sampleCount > 0 ? (
                              <>
                                <ScrambleNum
                                  value={`${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}`}
                                />
                                <span className="bms-dev-unit">mV</span>
                              </>
                            ) : (
                              "—"
                            )}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>

          {activeCellStat ? (
            <div className="bms-cell-inspector">
              <div className="bms-inspector-head">
                <span className="bms-inspector-title">
                  {formatCellId(activeCellStat.cell)} (MODULE {activeCellStat.module})
                  {activeLiveMv !== null ? (
                    <span className="bms-inspector-live">
                      {" "}
                      · 現在 {activeLiveMv}mV
                      {activeLiveDiffMv !== null
                        ? ` (${activeLiveDiffMv >= 0 ? "+" : ""}${activeLiveDiffMv}mV)`
                        : ""}
                    </span>
                  ) : null}
                </span>
                <span className="bms-inspector-peak">
                  最大乖離{" "}
                  <strong>
                    {activeCellStat.peakDiffMv >= 0 ? "+" : ""}
                    {activeCellStat.peakDiffMv} mV
                  </strong>
                  {activeCellStat.peakMv !== null
                    ? ` (${activeCellStat.peakMv}mV${
                        activeCellStat.peakSoc !== null
                          ? ` · SOC ${activeCellStat.peakSoc}%`
                          : ""
                      }${
                        activeCellStat.peakTs !== null
                          ? ` · ${formatEventDateTime(activeCellStat.peakTs)}`
                          : ""
                      })`
                    : ""}
                </span>
              </div>
              <div className="bms-inspector-metrics">
                <span>
                  MID平均乖離 <code>{activeCellStat.midAvgAbsDevMv.toFixed(1)} mV</code>
                </span>
                <span>
                  KNEE平均乖離 <code>{activeCellStat.kneeAvgAbsDevMv.toFixed(1)} mV</code>
                </span>
                <span>
                  通算バイアス{" "}
                  <code>
                    {activeCellStat.biasAvgMv >= 0 ? "+" : ""}
                    {activeCellStat.biasAvgMv.toFixed(1)} mV
                  </code>
                </span>
                <span>
                  最高/最低突出{" "}
                  <code>
                    {activeCellStat.maxHits} / {activeCellStat.minHits}回
                  </code>
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* 2段目: 高誤差セルイベント記録ログ */}
      <section className="summary-graph-block" aria-label="High Delta Cell Event Log">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">HIGH-ΔmV ANOMALY LOG</span>
          <div className="bms-filter-tabs" role="tablist" aria-label="異常ログ絞り込み">
            {(
              [
                { key: "ALL", label: `ALL (${health.events.length})` },
                { key: "MID", label: `MID (${midEventsCount})` },
                { key: "KNEE", label: `KNEE (${kneeEventsCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={bandFilter === tab.key}
                className={`bms-filter-tab${bandFilter === tab.key ? " is-active" : ""}`}
                onClick={() => setBandFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="bms-event-log-card">
          {filteredEvents.length === 0 ? (
            <div className="bms-empty-note">該当する高誤差イベントはありません。</div>
          ) : (
            <div className="bms-event-scroll">
              <table className="pv-spec-table bms-event-table">
                <thead>
                  <tr>
                    <th>日時</th>
                    <th>帯域</th>
                    <th>状態</th>
                    <th className="is-num">ΔmV</th>
                    <th>最大セル</th>
                    <th>最小セル</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredEvents.map((ev) => {
                    const maxDiff = ev.maxMv - ev.medianMv;
                    const minDiff = ev.minMv - ev.medianMv;
                    return (
                      <tr key={`${ev.band}-${ev.ts}`}>
                        <td className="bms-ev-time">{formatEventDateTime(ev.ts)}</td>
                        <td>
                          <span
                            className={`bms-band-pill ${
                              ev.band === "MID" ? "is-mid" : "is-knee"
                            }`}
                          >
                            {ev.band}
                          </span>
                        </td>
                        <td className="bms-ev-cond">
                          {ev.soc !== null ? `SOC ${ev.soc}%` : "SOC --"}
                          {ev.battW !== null
                            ? ` / ${ev.battW > 0 ? `+${Math.round(ev.battW)}` : Math.round(ev.battW)}W`
                            : ""}
                        </td>
                        <td className="is-num bms-ev-delta">
                          <span className={ev.band === "MID" || ev.deltaMv >= 60 ? "is-warn" : ""}>
                            {ev.deltaMv}mV
                          </span>
                        </td>
                        <td className="bms-ev-cell">
                          <button
                            type="button"
                            className="bms-ev-cell-btn"
                            onClick={() => setSelectedCellIdx(ev.maxCell)}
                          >
                            {formatCellId(ev.maxCell)}{" "}
                            <small>
                              {ev.maxMv} (+{maxDiff})
                            </small>
                          </button>
                        </td>
                        <td className="bms-ev-cell">
                          <button
                            type="button"
                            className="bms-ev-cell-btn"
                            onClick={() => setSelectedCellIdx(ev.minCell)}
                          >
                            {formatCellId(ev.minCell)}{" "}
                            <small>
                              {ev.minMv} ({minDiff})
                            </small>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

export function BmsHealthView({
  data,
  ratedCapFallback,
  liveCells,
}: {
  data: BmsHealthPayload | null;
  ratedCapFallback: number;
  liveCells?: BmsLiveCellSnapshot | null;
}) {
  return (
    <div className="bms-health-wrap">
      <BmsOverviewView data={data} ratedCapFallback={ratedCapFallback} />
      <BmsCellsView
        data={data}
        ratedCapFallback={ratedCapFallback}
        liveCells={liveCells}
      />
    </div>
  );
}

interface BmsGuideItem {
  id: string;
  kicker: string;
  jaLabel: string;
  summary: string;
  normal: string;
  abnormal: string;
}

const BMS_GUIDE_ITEMS: readonly BmsGuideItem[] = [
  {
    id: "cycles",
    kicker: "CYCLES & CELL BALANCE",
    jaLabel: "サイクル・平坦域均等度",
    summary:
      "日次充放電量から定格換算の等価サイクル数（総放電kWh ÷ 13.3kWh）とDC往復効率を算出し、セル電圧差ΔmVを平坦域 MID（SOC 20〜85%・|W| ≤ 400W）と端域 KNEE（<20% / >85%）に分けて監視します。",
    normal:
      "MID平均 ΔmV ≤ 15 mV（理想 ≤ 5 mV / HEALTHY）、DC往復効率 75〜92%前後。KNEE側だけ一時的に数十mV開いても、中間域へ戻った際にすぐ数mVへ収束すれば正常範囲です。",
    abnormal:
      "WATCH: MID平均 15〜30 mV 継続、CHECK: >30 mV。平坦域での定常的なズレ拡大は自己放電増大・内部抵抗ばらつき・バランシング追従限界のサインです。同条件でDC効率が急落する場合も要注意。",
  },
  {
    id: "trend",
    kicker: "CAPACITY & IMBALANCE TREND",
    jaLabel: "実容量・乖離の経日推移",
    summary:
      "右軸のBMS実容量（0x5046・0.1kWh刻みの紫段差）と低負荷換算推計（SOC 25〜95%・|W| ≤ 150W時の batt_kwh ÷ SOC・水色破線）に対し、左軸でMID平均ΔmV（緑面）と日別最大ΔmV（黄線）を重ねて追跡します。",
    normal:
      "BMS実容量と換算推計が年1〜2%程度の緩やかな範囲で安定し、緑面（MID平均ΔmV）が低位横ばい（≤15 mV）。満充電日に黄線（最大ΔmV）が瞬間的に跳ねても、翌日のMID帯に引きずらなければ正常です。",
    abnormal:
      "BMS実容量と換算推計の双方が数週〜数ヶ月にわたり右肩下がりで一致し、同時に緑面（MID ΔmV）が段階的に上昇する状態。温度上昇や充電制限頻度増を伴う場合は劣化加速や弱セル進行が疑われます。",
  },
  {
    id: "map",
    kicker: "48-CELL LIFETIME DEVIATION MAP",
    jaLabel: "48セル現在値・生涯偏差マップ (M1–M3)",
    summary:
      "EP CUBEの48直列セルを実機モジュール（M1: #01–#16 / M2: #17–#32 / M3: #33–#48）ごとに整理し、上段に現在セル範囲・平均・差Δ、各枠に上段=番号 / 中段=現在値(mV) / 下段=生涯最大乖離(±mV)を集約します。",
    normal:
      "満充電付近（SOC 95〜100%）で一部セル（例: #25）が+30〜90mV先に頭打ちになっても、インスペクタの MID平均乖離 が ≤3 mV・通算バイアス小 であれば個体容量差（バランス調整前後の先行）の範囲内です。",
    abnormal:
      "充電時に最高（maxHits増）、放電時に最低（minHits増）へ符号が反転するセルは内部抵抗上昇（または接続抵抗増）の典型兆候です。また特定セルだけ通算バイアスが大きくマイナス固定し最低突出が集中する場合は弱セル化の懸念があります。",
  },
  {
    id: "events",
    kicker: "HIGH-ΔmV ANOMALY LOG",
    jaLabel: "高誤差セルイベント記録",
    summary:
      "MID帯 ≥ 15 mV または KNEE帯 ≥ 30 mV を検知すると高頻度スナップショット取得を起動し、3時間枠ごとに最大ΔmVイベントを日時・帯域・SOC・充放電W・上位乖離セルと共に永久保存します。",
    normal:
      "ログのほとんどが KNEE（SOC > 85% の満充電直前または < 20% 付近）に集中し、発生後に電圧差が収まっている状態。フィルタで MID タブを開いた際に0件〜ごく散発的なら健全です。",
    abnormal:
      "MID タブで 15 mV 超（特に 30 mV 超や低負荷時）のイベントが継続発生し、最大セルまたは最小セル欄に毎回同じセル番号が固定出現して ΔmV が拡大傾向にある場合は要点検です。",
  },
];

export function BmsGuideView({
  data,
  ratedCapFallback,
}: {
  data: BmsHealthPayload | null;
  ratedCapFallback: number;
}) {
  const health = data ?? buildEmptyBmsHealthPayload(ratedCapFallback);
  const ratedCap = health.ratedCapKwh || BMS_RATED_CAP_KWH_DEFAULT;
  const proj = useMemo(() => computeBmsLifespanProjection(health), [health]);

  const cycleYearsText =
    proj.cycleOnlyYearsMin !== null && proj.cycleOnlyYearsMax !== null
      ? proj.cycleOnlyYearsMin > 25
        ? `>${Math.min(40, Math.round(proj.cycleOnlyYearsMin))}年 (カレンダー優先)`
        : `約 ${proj.cycleOnlyYearsMin.toFixed(0)}〜${proj.cycleOnlyYearsMax.toFixed(0)} 年`
      : "計測中";

  const observedHeadline =
    proj.hasReliableObservedSlope &&
    proj.projectedYearsTo80Pct !== null &&
    proj.projectedYearsTo70Pct !== null
      ? `SOH80%まで 約${proj.projectedYearsTo80Pct.toFixed(1)}年 (${proj.projectedYear80 ?? "--"}年頃)`
      : "通年標準稼働目安 約10〜15年+";

  const observedSub =
    proj.hasReliableObservedSlope &&
    proj.observedAnnualFadePct !== null &&
    proj.projectedYearsTo70Pct !== null
      ? `実測低下 年−${proj.observedAnnualFadePct.toFixed(2)}% / SOH70%目安 約${proj.projectedYearsTo70Pct.toFixed(1)}年 (${proj.projectedYear70 ?? "--"}年頃)`
      : `SOH80%目安 約10〜15年・SOH70%実用 約15年〜（現ペース ${cycleYearsText}）`;

  return (
    <div className="bms-health-wrap bms-guide-wrap">
      {/* 1段目: 今後の蓄電池 寿命予測 */}
      <section className="summary-graph-block" aria-label="Battery Lifespan Projection">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">BATTERY LIFESPAN PROJECTION</span>
          <span
            className={`pv-health-mini-pill ${
              proj.hasReliableObservedSlope ? "is-healthy" : "is-collecting"
            }`}
          >
            {proj.hasReliableObservedSlope ? (
              <>
                実測外挿 有効 (<ScrambleNum value={String(proj.bmsSpanDays)} />日)
              </>
            ) : (
              <>
                実測外挿 待機中 (<ScrambleNum value={String(proj.bmsSpanDays)} />/
                {BMS_MIN_OBSERVED_DAYS_FOR_SLOPE}日)
              </>
            )}
          </span>
        </div>

        <div className="sim-summary-card bms-health-card bms-life-card">
          <div className="bms-life-kpis">
            <div className="bms-life-kpi">
              <span className="bms-life-kpi-k">実測 SOH / 容量変化</span>
              <span className="bms-life-kpi-v is-batt">
                <ScrambleNum
                  value={health.sohPct !== null ? `${health.sohPct.toFixed(1)}%` : "--%"}
                />
                <small>
                  {" "}
                  (<ScrambleNum
                    value={
                      health.latestCapKwh !== null ? health.latestCapKwh.toFixed(1) : "--"
                    }
                  />{" "}
                  / {ratedCap.toFixed(1)} kWh)
                </small>
              </span>
              <span className="bms-life-kpi-sub">
                {proj.firstBmsDate ?? "--"}〜（<ScrambleNum value={String(proj.bmsSpanDays)} />
                日間 · Δ
                <ScrambleNum
                  value={
                    proj.capDeltaKwh !== null
                      ? `${proj.capDeltaKwh >= 0 ? "+" : ""}${proj.capDeltaKwh.toFixed(1)}`
                      : "--"
                  }
                />{" "}
                kWh）
              </span>
            </div>

            <div className="bms-life-kpi">
              <span className="bms-life-kpi-k">実測サイクル稼働ペース</span>
              <span className="bms-life-kpi-v is-use">
                <ScrambleNum
                  value={proj.cyclesPerDay !== null ? proj.cyclesPerDay.toFixed(2) : "--"}
                />
                <small>
                  {" "}
                  回/日 (年約
                  <ScrambleNum
                    value={
                      proj.annualCyclesObserved !== null
                        ? String(proj.annualCyclesObserved)
                        : "--"
                    }
                  />
                  回)
                </small>
              </span>
              <span className="bms-life-kpi-sub">
                稼働 <ScrambleNum value={String(proj.flowActiveDays)} />日実績 · 春夏含む通年見込
                250〜330回/年
              </span>
            </div>

            <div className="bms-life-kpi">
              <span className="bms-life-kpi-k">今後の寿命見通し (参考)</span>
              <span className="bms-life-kpi-v is-sell">{observedHeadline}</span>
              <span className="bms-life-kpi-sub">{observedSub}</span>
            </div>
          </div>

          <div className="bms-life-notes">
            <div className="bms-life-note-row">
              <span className="bms-life-note-tag is-info">長期傾向の算出条件</span>
              <p className="bms-life-note-body">
                BMS 実容量レジスタ（0x5046）は <strong>0.1 kWh（約0.75% SOH）刻み</strong>{" "}
                で更新されるため、初期の 1 ステップ変化（例: 13.3 → 13.2 kWh）を数週間分で直線外挿すると過大予測になります。
                <strong>
                  {BMS_MIN_OBSERVED_DAYS_FOR_SLOPE}日以上かつ {BMS_MIN_CAP_DROP_KWH_FOR_SLOPE} kWh 以上
                </strong>
                の減少が観測された段階で上段が実測傾き外挿へ自動切替します。
              </p>
            </div>
            <div className="bms-life-note-row">
              <span className="bms-life-note-tag is-batt">LFP 寿命評価の考え方</span>
              <p className="bms-life-note-body">
                一般的な住宅用 LFP（リン酸鉄リチウム）蓄電池の劣化は{" "}
                <strong>サイクル消耗（約 {LFP_TYPICAL_CYCLE_LIFE_MIN.toLocaleString("ja-JP")}〜{LFP_TYPICAL_CYCLE_LIFE_MAX.toLocaleString("ja-JP")} 回目安）</strong>{" "}
                と <strong>カレンダー経年（年 1〜2% 前後の緩やかな低下）</strong>{" "}
                の合算で進みます。年 300 回前後の標準運用なら <strong>10〜15年で SOH 80%前後</strong>{" "}
                、実用下限の 70% までは <strong>15年以上</strong> が一般的目安です。数値だけでなく
                Page 1 の <strong>換算推計 (水色線) の傾き</strong> と{" "}
                <strong>平坦域 MID ΔmV の上昇有無</strong> を併用すると、実劣化の予兆をより正確に判定できます。
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 2段目: Page 1・2 4要素の解説と正常/異常基準 */}
      <section className="summary-graph-block" aria-label="BMS Metrics Guide">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">EVALUATION GUIDE（見方と正常・異常基準）</span>
          <span className="ef-outline-badge bms-snap-badge">Page 1・2 対応</span>
        </div>

        <div className="bms-guide-grid">
          {BMS_GUIDE_ITEMS.map((item) => (
            <article key={item.id} className="sim-summary-card bms-guide-card">
              <div className="bms-guide-card-head">
                <span className="bms-guide-kicker">{item.kicker}</span>
                <span className="bms-guide-ja">{item.jaLabel}</span>
              </div>
              <p className="bms-guide-summary">{item.summary}</p>
              <div className="bms-guide-criteria">
                <div className="bms-guide-row is-ok">
                  <span className="bms-guide-badge is-ok">正常の目安</span>
                  <span className="bms-guide-text">{item.normal}</span>
                </div>
                <div className="bms-guide-row is-warn">
                  <span className="bms-guide-badge is-warn">注意・異常</span>
                  <span className="bms-guide-text">{item.abnormal}</span>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

const bmsRootCache = new WeakMap<HTMLElement, Root>();

function mountBmsRoot(elementId: string, node: React.ReactElement): void {
  const container = document.getElementById(elementId);
  if (!container) return;
  let root = bmsRootCache.get(container);
  if (!root) {
    root = createRoot(container);
    bmsRootCache.set(container, root);
  }
  root.render(<React.StrictMode>{node}</React.StrictMode>);
}

export function mountOrUpdateBmsHealthView(
  data: BmsHealthPayload | null,
  ratedCapFallback = BMS_RATED_CAP_KWH_DEFAULT,
  liveCells: BmsLiveCellSnapshot | null = null,
): void {
  mountBmsRoot(
    "bms-overview-root",
    <BmsOverviewView data={data} ratedCapFallback={ratedCapFallback} />,
  );
  mountBmsRoot(
    "bms-health-root",
    <BmsCellsView
      data={data}
      ratedCapFallback={ratedCapFallback}
      liveCells={liveCells}
    />,
  );
  mountBmsRoot(
    "bms-guide-root",
    <BmsGuideView data={data} ratedCapFallback={ratedCapFallback} />,
  );
}
