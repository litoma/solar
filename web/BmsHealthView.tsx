import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BMS_CELL_COUNT,
  BMS_RATED_CAP_KWH_DEFAULT,
  buildEmptyBmsHealthPayload,
  computeBmsLifespanProjection,
  parsePreheatRegDump,
  type BmsCellAnomalyEvent,
  type BmsCellLifetimeStat,
  type BmsDailyHealthPoint,
  type BmsHealthPayload,
  type BmsHealthStatus,
  type BmsLiveCellSnapshot,
  type BmsTempHistoryPoint,
} from "./bmsHealth";
import { SiteHelpButton, useActiveSiteHelpTerm } from "./PvHealthView";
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

function formatClockJst(ts: number): string {
  const d = new Date((ts + 32400) * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mi = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mi}`;
}

const TEMP_SENSOR_COUNT = 16;
const PCS_TEMP_SENSOR_COUNT = 5;

function getPcsTempStroke(idx: number): string {
  const pct = Math.round(90 - idx * 14);
  return `color-mix(in srgb, ${CSS_VAR.buy} ${pct}%, #fb7185)`;
}

function getTempSensorStroke(idx: number): string {
  // T01〜T16 を紫(battery)〜青(sell)〜青緑(use)の落ち着いた同系グラデーションで表現
  if (idx < 8) {
    const pct = Math.round(88 - idx * 9);
    return `color-mix(in srgb, ${CSS_VAR.battery} ${pct}%, ${CSS_VAR.sell})`;
  }
  const pct = Math.round(92 - (idx - 8) * 6);
  return `color-mix(in srgb, ${CSS_VAR.sell} ${pct}%, ${CSS_VAR.use})`;
}

interface TempChartDatum {
  ts: number;
  temps: number[];
  pcsTemps: number[];
  outdoorTempC: number | null;
  minT: number;
  maxT: number;
  minPcsT: number | null;
  maxPcsT: number | null;
  minSensors: string;
  maxSensors: string;
  [key: `t${number}`]: number | undefined;
  [key: `p${number}`]: number | undefined;
}

function BmsTempTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: TempChartDatum }>;
}) {
  if (!active || !payload?.length || !payload[0]?.payload) return null;
  const pt = payload[0].payload;
  const diff = pt.maxT - pt.minT;
  return (
    <div className="sim-tooltip bms-temp-tooltip">
      <div className="sim-tooltip-title">{formatEventDateTime(pt.ts)}</div>
      <div className="bms-temp-tt-summary">
        <span className="bms-temp-tt-cold">
          MIN {pt.minT}°C ({pt.minSensors})
        </span>
        <span className="bms-temp-tt-warm">
          MAX {pt.maxT}°C ({pt.maxSensors})
        </span>
        <span>Δ {diff}°C</span>
        {pt.minPcsT !== null && pt.maxPcsT !== null ? (
          <span className="bms-temp-tt-pcs">
            PCS {pt.minPcsT === pt.maxPcsT ? pt.minPcsT : `${pt.minPcsT}–${pt.maxPcsT}`}°C
          </span>
        ) : null}
        {pt.outdoorTempC !== null ? (
          <span className="bms-temp-tt-outdoor">
            OUT {pt.outdoorTempC.toFixed(1)}°C
          </span>
        ) : null}
      </div>
      <div className="bms-temp-tt-grid">
        {pt.temps.slice(0, TEMP_SENSOR_COUNT).map((val, idx) => {
          const isHot = diff > 0 && val === pt.maxT;
          const isCold = diff > 0 && val === pt.minT;
          return (
            <div
              key={idx}
              className={`bms-temp-tt-cell${isHot ? " is-warm" : isCold ? " is-cool" : ""}`}
            >
              <span
                className="bms-temp-tt-dot"
                style={{ backgroundColor: getTempSensorStroke(idx) }}
                aria-hidden="true"
              />
              <span className="bms-temp-tt-id">T{String(idx + 1).padStart(2, "0")}</span>
              <span className="bms-temp-tt-val">{val}°</span>
            </div>
          );
        })}
      </div>
      {pt.pcsTemps.length > 0 ? (
        <div className="bms-temp-tt-pcs-grid">
          {pt.pcsTemps.slice(0, PCS_TEMP_SENSOR_COUNT).map((val, idx) => (
            <div key={`p-${idx}`} className="bms-temp-tt-cell">
              <span
                className="bms-temp-tt-dot"
                style={{ backgroundColor: getPcsTempStroke(idx) }}
                aria-hidden="true"
              />
              <span className="bms-temp-tt-id">P{String(idx + 1).padStart(2, "0")}</span>
              <span className="bms-temp-tt-val">{val}°</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function BmsTempChartView({
  data,
  liveCells,
}: {
  data: BmsHealthPayload | null;
  liveCells?: BmsLiveCellSnapshot | null;
}) {
  const activeHelpTerm = useActiveSiteHelpTerm();
  const rawHistory: BmsTempHistoryPoint[] = data?.tempHistory ?? [];

  const { chartData, minTempY, maxTempY, sensorCount, pcsSensorCount } = useMemo(() => {
    const src: BmsTempHistoryPoint[] =
      rawHistory.length > 0
        ? rawHistory
        : liveCells?.tempsC && liveCells.tempsC.length > 0
          ? [
              {
                ts: Math.floor(Date.now() / 1000),
                temps: liveCells.tempsC,
                pcsTemps: liveCells.pcsTempsC,
                outdoorTempC: liveCells.outdoorTempC ?? null,
              },
            ]
          : [];

    let lo = Infinity;
    let hi = -Infinity;
    let count = 0;
    let pcsCount = 0;

    const rows: TempChartDatum[] = src.map((pt, idx) => {
      const temps = pt.temps.slice(0, TEMP_SENSOR_COUNT);
      if (temps.length > count) count = temps.length;
      let minT = temps[0] ?? 0;
      let maxT = temps[0] ?? 0;
      for (const v of temps) {
        if (v < minT) minT = v;
        if (v > maxT) maxT = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      const isLast = idx === src.length - 1;
      const rawPcsTemps =
        pt.pcsTemps && pt.pcsTemps.length > 0
          ? pt.pcsTemps
          : isLast && liveCells?.pcsTempsC && liveCells.pcsTempsC.length > 0
            ? liveCells.pcsTempsC
            : [];
      const pcsTemps = rawPcsTemps.slice(0, PCS_TEMP_SENSOR_COUNT);
      if (pcsTemps.length > pcsCount) pcsCount = pcsTemps.length;
      let minPcsT: number | null = null;
      let maxPcsT: number | null = null;
      for (const v of pcsTemps) {
        if (minPcsT === null || v < minPcsT) minPcsT = v;
        if (maxPcsT === null || v > maxPcsT) maxPcsT = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }

      const outdoorTempC =
        typeof pt.outdoorTempC === "number" && Number.isFinite(pt.outdoorTempC)
          ? pt.outdoorTempC
          : isLast &&
              typeof liveCells?.outdoorTempC === "number" &&
              Number.isFinite(liveCells.outdoorTempC)
            ? liveCells.outdoorTempC
            : null;
      if (outdoorTempC !== null) {
        if (outdoorTempC < lo) lo = outdoorTempC;
        if (outdoorTempC > hi) hi = outdoorTempC;
      }

      const minIds: string[] = [];
      const maxIds: string[] = [];
      temps.forEach((v, sIdx) => {
        const tag = `T${String(sIdx + 1).padStart(2, "0")}`;
        if (v === minT) minIds.push(tag);
        if (v === maxT) maxIds.push(tag);
      });
      const formatIds = (ids: string[]) =>
        ids.length <= 2 ? ids.join("·") : `${ids[0]}ほか${ids.length}`;

      const row: TempChartDatum = {
        ts: pt.ts,
        temps,
        pcsTemps,
        outdoorTempC,
        minT,
        maxT,
        minPcsT,
        maxPcsT,
        minSensors: formatIds(minIds),
        maxSensors: formatIds(maxIds),
      };
      temps.forEach((v, sIdx) => {
        row[`t${sIdx + 1}`] = v;
      });
      pcsTemps.forEach((v, sIdx) => {
        row[`p${sIdx + 1}`] = v;
      });
      return row;
    });

    const minY = Number.isFinite(lo) ? Math.floor(lo - 1) : 10;
    const maxY = Number.isFinite(hi) ? Math.max(minY + 4, Math.ceil(hi + 1)) : 25;
    return {
      chartData: rows,
      minTempY: minY,
      maxTempY: maxY,
      sensorCount: Math.max(count, TEMP_SENSOR_COUNT),
      pcsSensorCount: pcsCount,
    };
  }, [rawHistory, liveCells?.tempsC, liveCells?.pcsTempsC, liveCells?.outdoorTempC]);

  const latestRow = chartData.length > 0 ? chartData[chartData.length - 1] : null;
  const tempBadgeText = latestRow
    ? `${latestRow.minT}〜${latestRow.maxT}°C${
        latestRow.minPcsT !== null && latestRow.maxPcsT !== null
          ? ` · PCS ${latestRow.minPcsT}〜${latestRow.maxPcsT}°`
          : ""
      }${
        latestRow.outdoorTempC !== null
          ? ` · OUT ${latestRow.outdoorTempC.toFixed(1)}°`
          : ""
      }`
    : "T01–T16";

  return (
    <section className="summary-graph-block" aria-label="24-Hour Temperature Trend">
      <div className="summary-subpage-head">
        <span className="summary-subpage-title pv-health-outer-title">
          <span>24H TEMPERATURE TREND</span>
          <SiteHelpButton term="TEMPERATURE_TREND" activeTerm={activeHelpTerm} />
        </span>
        <span className="ef-outline-badge bms-snap-badge">{tempBadgeText}</span>
      </div>

      <div className="sim-chart-box bms-temp-box">
        <div className="summary-chart-legend sim-chart-legend">
          <span className="summary-legend-item">
            <span
              className="summary-legend-line"
              style={{ backgroundColor: CSS_VAR.sell }}
            />
            <span style={{ color: CSS_VAR.sell }}>T01–T{String(sensorCount).padStart(2, "0")}</span>
          </span>
          {pcsSensorCount > 0 ? (
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.buy }}
              />
              <span style={{ color: CSS_VAR.buy }}>PCS (P01–P{String(pcsSensorCount).padStart(2, "0")})</span>
            </span>
          ) : null}
          <span className="summary-legend-item">
            <span
              className="summary-legend-line"
              style={{ backgroundColor: CSS_VAR.solar }}
            />
            <span style={{ color: CSS_VAR.solar }}>OUTDOOR</span>
          </span>
        </div>

        {chartData.length < 2 ? (
          <div className="bms-empty-note bms-temp-empty">
            過去24時間の温度スナップショットを収集中です…
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={212}>
            <LineChart
              data={chartData}
              margin={{ top: 10, right: 8, left: -14, bottom: 0 }}
            >
              <CartesianGrid
                stroke={CSS_VAR.borderSubtle}
                strokeDasharray="3 3"
                vertical={false}
              />
              <XAxis
                dataKey="ts"
                type="number"
                scale="time"
                domain={["dataMin", "dataMax"]}
                tickFormatter={(ts: number) => formatClockJst(ts)}
                minTickGap={34}
                tick={{
                  fill: CSS_VAR.textMuted,
                  fontSize: 10,
                  fontFamily: "JetBrains Mono, monospace",
                }}
                axisLine={{ stroke: CSS_VAR.borderDefault }}
                tickLine={false}
              />
              <YAxis
                domain={[minTempY, maxTempY]}
                allowDecimals={false}
                width={40}
                tickFormatter={(v: number) => `${v}°`}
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
                content={<BmsTempTooltip />}
              />
              {Array.from({ length: sensorCount }, (_, idx) => (
                <Line
                  key={idx}
                  type="monotone"
                  dataKey={`t${idx + 1}`}
                  name={`T${String(idx + 1).padStart(2, "0")}`}
                  stroke={getTempSensorStroke(idx)}
                  strokeWidth={1.35}
                  strokeOpacity={0.76}
                  dot={false}
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                  connectNulls={true}
                  isAnimationActive={false}
                />
              ))}
              {Array.from({ length: pcsSensorCount }, (_, idx) => (
                <Line
                  key={`pcs-${idx}`}
                  type="monotone"
                  dataKey={`p${idx + 1}`}
                  name={`P${String(idx + 1).padStart(2, "0")}`}
                  stroke={getPcsTempStroke(idx)}
                  strokeWidth={1.35}
                  strokeOpacity={0.85}
                  dot={false}
                  activeDot={{ r: 2.5, strokeWidth: 0 }}
                  connectNulls={true}
                  isAnimationActive={false}
                />
              ))}
              <Line
                type="monotone"
                dataKey="outdoorTempC"
                name="OUTDOOR"
                stroke={CSS_VAR.solar}
                strokeWidth={1.8}
                dot={false}
                activeDot={{ r: 3, fill: CSS_VAR.solar, strokeWidth: 0 }}
                connectNulls={true}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

function formatTempVal(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function resolveLiveThermalStats(
  data: BmsHealthPayload | null,
  liveCells?: BmsLiveCellSnapshot | null,
) {
  const history = data?.tempHistory ?? [];
  const lastHist = history.length > 0 ? history[history.length - 1] : null;
  const temps =
    liveCells?.tempsC && liveCells.tempsC.length > 0
      ? liveCells.tempsC.slice(0, TEMP_SENSOR_COUNT)
      : lastHist?.temps
        ? lastHist.temps.slice(0, TEMP_SENSOR_COUNT)
        : [];
  const outdoorTempC =
    typeof liveCells?.outdoorTempC === "number" && Number.isFinite(liveCells.outdoorTempC)
      ? liveCells.outdoorTempC
      : typeof lastHist?.outdoorTempC === "number" && Number.isFinite(lastHist.outdoorTempC)
        ? lastHist.outdoorTempC
        : null;
  const pcsTemps =
    liveCells?.pcsTempsC && liveCells.pcsTempsC.length > 0
      ? liveCells.pcsTempsC.slice(0, PCS_TEMP_SENSOR_COUNT)
      : lastHist?.pcsTemps && lastHist.pcsTemps.length > 0
        ? lastHist.pcsTemps.slice(0, PCS_TEMP_SENSOR_COUNT)
        : [];
  let pcsMinT: number | null = null;
  let pcsMaxT: number | null = null;
  let pcsSum = 0;
  for (const t of pcsTemps) {
    if (pcsMinT === null || t < pcsMinT) pcsMinT = t;
    if (pcsMaxT === null || t > pcsMaxT) pcsMaxT = t;
    pcsSum += t;
  }
  const pcsAvgT = pcsTemps.length > 0 ? pcsSum / pcsTemps.length : null;

  if (temps.length === 0) {
    return {
      temps,
      pcsTemps,
      pcsMinT,
      pcsMaxT,
      pcsAvgT,
      outdoorTempC,
      minT: null as number | null,
      maxT: null as number | null,
      avgT: null as number | null,
      deltaT: null as number | null,
      statusMeta: { label: "COLLECTING", className: "is-collecting" },
    };
  }

  let minT = temps[0];
  let maxT = temps[0];
  let sum = 0;
  for (const t of temps) {
    if (t < minT) minT = t;
    if (t > maxT) maxT = t;
    sum += t;
  }
  const avgT = sum / temps.length;
  const deltaT = Math.round((maxT - minT) * 10) / 10;

  let statusMeta = {
    label: `NORMAL · Δ ${formatTempVal(deltaT)}°C`,
    className: "is-healthy",
  };
  if (maxT >= 40) {
    statusMeta = { label: "HIGH ≥ 40°C", className: "is-check" };
  } else if (deltaT >= 5) {
    statusMeta = {
      label: `SPREAD Δ ${formatTempVal(deltaT)}°C`,
      className: "is-watch",
    };
  } else if (minT <= 5) {
    statusMeta = { label: "LOW ≤ 5°C", className: "is-watch" };
  }

  return {
    temps,
    pcsTemps,
    pcsMinT,
    pcsMaxT,
    pcsAvgT,
    outdoorTempC,
    minT,
    maxT,
    avgT,
    deltaT,
    statusMeta,
  };
}

function formatPreheatRange(startTs: number, endTs: number): string {
  const startLabel = formatEventDateTime(startTs);
  if (endTs <= startTs) return startLabel;
  const d = new Date((endTs + 9 * 3600) * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${startLabel}–${hh}:${mm}`;
}

export function BmsTempView({
  data,
  liveCells,
}: {
  data: BmsHealthPayload | null;
  liveCells?: BmsLiveCellSnapshot | null;
}) {
  const {
    temps,
    pcsTemps,
    pcsMinT,
    pcsMaxT,
    pcsAvgT,
    outdoorTempC,
    minT,
    maxT,
    avgT,
    deltaT,
    statusMeta,
  } = useMemo(() => resolveLiveThermalStats(data, liveCells), [data, liveCells]);

  const [expandedDumpTs, setExpandedDumpTs] = useState<number | null>(null);
  const preheatEvents = data?.preheatEvents ?? [];
  const latestPreheat = preheatEvents[0] ?? null;
  const nowSec = Math.floor(Date.now() / 1000);
  const isPreheatActive = Boolean(latestPreheat && nowSec - latestPreheat.endTs <= 240);
  const expandedEvent =
    expandedDumpTs !== null
      ? preheatEvents.find((ev) => ev.startTs === expandedDumpTs) ?? null
      : null;
  const expandedDump = useMemo(
    () => parsePreheatRegDump(expandedEvent?.regDumpJson),
    [expandedEvent?.regDumpJson],
  );

  return (
    <div className="bms-health-wrap bms-temp-wrap">
      <BmsTempChartView data={data} liveCells={liveCells} />

      <section className="summary-graph-block" aria-label="Live Pack and PCS Temperature Sensors">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">LIVE PACK & PCS TEMPERATURE</span>
          <span className={`pv-health-mini-pill ${statusMeta.className}`}>
            {statusMeta.label}
          </span>
        </div>

        <div className="sim-summary-card bms-temp-live-card">
          <div className="bms-temp-kpi-row bms-temp-kpi-row-6">
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">MIN</span>
              <span className="bms-temp-kpi-v is-cool">
                <ScrambleNum value={minT !== null ? `${formatTempVal(minT)}°C` : "--"} />
              </span>
            </div>
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">AVG</span>
              <span className="bms-temp-kpi-v">
                <ScrambleNum value={avgT !== null ? `${avgT.toFixed(1)}°C` : "--"} />
              </span>
            </div>
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">MAX</span>
              <span className="bms-temp-kpi-v is-warm">
                <ScrambleNum value={maxT !== null ? `${formatTempVal(maxT)}°C` : "--"} />
              </span>
            </div>
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">ΔT</span>
              <span className="bms-temp-kpi-v">
                <ScrambleNum value={deltaT !== null ? `${formatTempVal(deltaT)}°C` : "--"} />
              </span>
            </div>
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">PCS</span>
              <span className="bms-temp-kpi-v is-pcs">
                <ScrambleNum
                  value={
                    pcsMinT !== null && pcsMaxT !== null
                      ? pcsMinT === pcsMaxT
                        ? `${formatTempVal(pcsMinT)}°C`
                        : `${formatTempVal(pcsMinT)}–${formatTempVal(pcsMaxT)}°`
                      : "--"
                  }
                />
              </span>
            </div>
            <div className="bms-temp-kpi">
              <span className="bms-temp-kpi-k">OUTDOOR</span>
              <span className="bms-temp-kpi-v is-outdoor">
                <ScrambleNum
                  value={outdoorTempC !== null ? `${outdoorTempC.toFixed(1)}°C` : "--"}
                />
              </span>
            </div>
          </div>

          <div className="bms-temp-sensor-grid">
            {Array.from({ length: TEMP_SENSOR_COUNT }, (_, idx) => {
              const val = idx < temps.length ? temps[idx] : null;
              const stroke = getTempSensorStroke(idx);
              const tag = `T${String(idx + 1).padStart(2, "0")}`;
              const isHot = val !== null && val >= 40;
              const isCold = val !== null && val <= 5;
              const isWarmPeak =
                val !== null &&
                !isHot &&
                !isCold &&
                deltaT !== null &&
                deltaT > 0 &&
                val === maxT;
              const isCoolLow =
                val !== null &&
                !isHot &&
                !isCold &&
                deltaT !== null &&
                deltaT > 0 &&
                val === minT;
              const cellCls = [
                "bms-temp-sensor-cell",
                isHot
                  ? "is-hot"
                  : isCold
                    ? "is-cold"
                    : isWarmPeak
                      ? "is-warm"
                      : isCoolLow
                        ? "is-cool"
                        : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <div key={tag} className={cellCls}>
                  <span className="bms-temp-sensor-top">
                    <span
                      className="bms-temp-sensor-dot"
                      style={{ backgroundColor: stroke }}
                      aria-hidden="true"
                    />
                    <span className="bms-temp-sensor-id">{tag}</span>
                  </span>
                  <span className="bms-temp-sensor-val">
                    {val !== null ? (
                      <>
                        {formatTempVal(val)}
                        <span className="bms-temp-sensor-unit">°C</span>
                      </>
                    ) : (
                      "--"
                    )}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="bms-temp-pcs-block">
            <div className="bms-temp-pcs-head">
              <span className="bms-temp-pcs-label">PCS INTERNAL (P01–P05 · 0x3018–0x301C)</span>
              <span className="bms-temp-pcs-meta">
                {pcsAvgT !== null ? `AVG ${pcsAvgT.toFixed(1)}°C` : "WAITING 1m SNAP"}
              </span>
            </div>
            <div className="bms-temp-pcs-grid">
              {Array.from({ length: PCS_TEMP_SENSOR_COUNT }, (_, idx) => {
                const val = idx < pcsTemps.length ? pcsTemps[idx] : null;
                const stroke = getPcsTempStroke(idx);
                const tag = `P${String(idx + 1).padStart(2, "0")}`;
                const isHot = val !== null && val >= 65;
                const isCold = val !== null && val <= 0;
                const isWarmPeak =
                  val !== null &&
                  !isHot &&
                  !isCold &&
                  pcsMinT !== null &&
                  pcsMaxT !== null &&
                  pcsMaxT > pcsMinT &&
                  val === pcsMaxT;
                const cellCls = [
                  "bms-temp-sensor-cell",
                  isHot ? "is-hot" : isCold ? "is-cold" : isWarmPeak ? "is-warm" : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <div key={tag} className={cellCls}>
                    <span className="bms-temp-sensor-top">
                      <span
                        className="bms-temp-sensor-dot"
                        style={{ backgroundColor: stroke }}
                        aria-hidden="true"
                      />
                      <span className="bms-temp-sensor-id">{tag}</span>
                    </span>
                    <span className="bms-temp-sensor-val">
                      {val !== null ? (
                        <>
                          {formatTempVal(val)}
                          <span className="bms-temp-sensor-unit">°C</span>
                        </>
                      ) : (
                        "--"
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section className="summary-graph-block" aria-label="Pre-Heat Monitor Log">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title">PRE-HEAT MONITOR (CHARGING PREP)</span>
          <span className={`pv-health-mini-pill ${isPreheatActive ? "is-watch" : "is-healthy"}`}>
            {isPreheatActive
              ? "ACTIVE · HEATING"
              : `STANDBY · ${preheatEvents.length} LOGGED`}
          </span>
        </div>

        <div className="bms-event-log-card">
          {preheatEvents.length === 0 ? (
            <div className="bms-empty-note">
              充電準備（低温早朝予熱）の作動はまだ検知されていません。
            </div>
          ) : (
            <div className="bms-event-scroll bms-preheat-scroll">
              <table className="pv-spec-table bms-event-table bms-preheat-table">
                <thead>
                  <tr>
                    <th>TIME</th>
                    <th className="is-num">DUR</th>
                    <th className="is-num">BUY EXC</th>
                    <th className="is-num">HEAT</th>
                    <th className="is-num">TEMP</th>
                    <th className="is-num">SOC</th>
                    <th>REGS</th>
                  </tr>
                </thead>
                <tbody>
                  {preheatEvents.map((ev) => {
                    const parsedDump = parsePreheatRegDump(ev.regDumpJson);
                    const isExpanded = expandedDumpTs === ev.startTs;
                    const tempText =
                      ev.tempMinC !== null && ev.tempMaxC !== null
                        ? ev.tempMinC === ev.tempMaxC
                          ? `${ev.tempMinC}°`
                          : `${ev.tempMinC}→${ev.tempMaxC}°`
                        : "--";
                    return (
                      <tr key={ev.startTs} title={ev.note ?? undefined}>
                        <td className="bms-ev-time">
                          {formatPreheatRange(ev.startTs, ev.endTs)}
                        </td>
                        <td className="is-num">{ev.durationMin}m</td>
                        <td className="is-num">+{Math.round(ev.avgExcessW)}W</td>
                        <td className="is-num">
                          <span className="bms-preheat-heat-val">
                            {Math.round(ev.avgExtraW)}W
                          </span>
                          <span className="bms-ev-diff"> ({ev.peakExtraW})</span>
                        </td>
                        <td className="is-num">
                          {tempText}
                          {ev.outdoorTempC !== null ? (
                            <span className="bms-ev-diff">
                              {" "}
                              / {ev.outdoorTempC.toFixed(1)}°
                            </span>
                          ) : null}
                        </td>
                        <td className="is-num">
                          {ev.startSoc !== null && ev.endSoc !== null
                            ? ev.startSoc === ev.endSoc
                              ? `${ev.startSoc}%`
                              : `${ev.startSoc}→${ev.endSoc}%`
                            : "--"}
                        </td>
                        <td>
                          {parsedDump ? (
                            <button
                              type="button"
                              className={`bms-filter-tab bms-preheat-dump-btn${isExpanded ? " is-active" : ""}`}
                              onClick={() =>
                                setExpandedDumpTs((prev) =>
                                  prev === ev.startTs ? null : ev.startTs,
                                )
                              }
                            >
                              {parsedDump.diffs.length > 0
                                ? `${parsedDump.diffs.length} DIFF`
                                : `${parsedDump.blocks.length} BLK`}
                            </button>
                          ) : (
                            <span className="bms-ev-diff">HIST</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {expandedEvent && expandedDump ? (
            <div className="bms-preheat-dump">
              <div className="bms-preheat-dump-head">
                <span>
                  MODBUS SNAPSHOT · {formatEventDateTime(expandedDump.capturedAt || expandedEvent.startTs)}
                  {expandedDump.pcsTempsC?.length
                    ? ` · PCS ${expandedDump.pcsTempsC.join("/")}°C`
                    : ""}
                </span>
                <button
                  type="button"
                  className="bms-filter-tab"
                  onClick={() => setExpandedDumpTs(null)}
                >
                  CLOSE
                </button>
              </div>
              <div className="bms-preheat-dump-diffs">
                {expandedDump.diffs.length > 0 ? (
                  expandedDump.diffs.map((d) => (
                    <span key={d.regHex} className="bms-preheat-diff-chip">
                      <strong>{d.regHex}</strong> ({d.label}): {d.baseline} → {d.actual}
                    </span>
                  ))
                ) : (
                  <span className="bms-preheat-diff-muted">
                    監視対象フラグは平静ベースラインと一致（全8ブロック生値を下に保持）
                  </span>
                )}
              </div>
              <div className="bms-preheat-dump-blocks">
                {expandedDump.blocks.map((blk) => (
                  <div key={blk.addrHex} className="bms-preheat-dump-row">
                    <code>{blk.addrHex}</code>
                    <code>
                      {blk.values
                        .map((v, i) => `${(blk.addr + i).toString(16).padStart(4, "0")}:${v}`)
                        .join(" ")}
                    </code>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  );
}

type CellSeverityClass = "is-normal" | "is-mild" | "is-elevated" | "is-high";

function getCellSeverityClass(
  stat: BmsCellLifetimeStat,
  liveDiffMv: number | null = null,
): CellSeverityClass {
  const absLive = liveDiffMv !== null ? Math.abs(liveDiffMv) : 0;
  const mid = stat.midAvgAbsDevMv;
  const absBias = Math.abs(stat.biasAvgMv);
  const hits = stat.maxHits + stat.minHits;
  const hasStats = stat.sampleCount >= 100;
  const hitPct = hasStats ? (hits / stat.sampleCount) * 100 : 0;
  const revPct = hasStats
    ? (Math.min(stat.maxHits, stat.minHits) / stat.sampleCount) * 100
    : 0;

  if (
    absLive >= 50 ||
    mid >= 6 ||
    absBias >= 6 ||
    hitPct >= 15 ||
    (hitPct >= 6 && revPct >= 1.5)
  ) {
    return "is-high";
  }
  if (
    absLive >= 25 ||
    mid >= 3 ||
    absBias >= 3 ||
    hitPct >= 2.0 ||
    revPct >= 0.8
  ) {
    return "is-elevated";
  }
  if (absLive >= 12 || mid >= 1.5 || absBias >= 1.5 || hitPct >= 0.5) {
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
  const activeHelpTerm = useActiveSiteHelpTerm();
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

  const proj = useMemo(() => computeBmsLifespanProjection(health), [health]);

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
              <SiteHelpButton term="SOH" activeTerm={activeHelpTerm} />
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
            <div className="bms-health-kv">
              <span className="bms-health-kv-k bms-health-kv-k-inline">
                <span>EST. LIFESPAN</span>
                <SiteHelpButton term="EST_LIFESPAN" activeTerm={activeHelpTerm} />
              </span>
              <span className="bms-health-kv-v">
                {proj.hasReliableObservedSlope &&
                proj.projectedYearsTo80Pct !== null &&
                proj.projectedYearsTo70Pct !== null ? (
                  <>
                    <ScrambleNum value={`~${proj.projectedYearsTo80Pct.toFixed(1)}`} /> yrs
                    <small>
                      {" "}
                      to SOH 80% ({proj.projectedYear80 ?? "--"}) · ~
                      {proj.projectedYearsTo70Pct.toFixed(1)} yrs @ 70%
                    </small>
                  </>
                ) : (
                  <small>~10–15+ yrs (typ. SOH 80%)</small>
                )}
              </span>
            </div>
          </div>
        </div>

        <div className="sim-summary-card bms-health-card">
          <div className="pv-health-top-row">
            <span className="pv-health-card-kicker">CYCLES &amp; EFFICIENCY</span>
            <span className="ef-outline-badge bms-snap-badge">
              <ScrambleNum value={String(proj.flowActiveDays)} /> ACTIVE{" "}
              {proj.flowActiveDays === 1 ? "DAY" : "DAYS"}
            </span>
          </div>

          <div className="bms-cycle-headline">
            <span className="bms-cycle-num">
              <ScrambleNum value={health.equivalentCycles.toFixed(1)} />
            </span>
            <span className="bms-cycle-unit bms-cycle-unit-inline">
              <span>eq. cycles</span>
              <SiteHelpButton term="EQ_CYCLES" activeTerm={activeHelpTerm} />
            </span>
            {health.roundTripEffPct !== null ? (
              <span className="bms-cycle-eff">
                DC効率 <ScrambleNum value={`${health.roundTripEffPct.toFixed(1)}%`} />
              </span>
            ) : null}
          </div>

          {(() => {
            const flowMaxKwh = Math.max(health.totalChargeKwh, health.totalDischargeKwh, 0);
            const chgBarPct =
              flowMaxKwh > 0 ? Math.min(100, (health.totalChargeKwh / flowMaxKwh) * 100) : 0;
            const disBarPct =
              flowMaxKwh > 0 ? Math.min(100, (health.totalDischargeKwh / flowMaxKwh) * 100) : 0;
            return (
              <div className="bms-cycle-flow">
                <div className="bms-cycle-flow-row">
                  <span className="bms-cycle-flow-k is-chg">累積充電</span>
                  <span className="bms-cycle-flow-track" aria-hidden="true">
                    <span
                      className="bms-cycle-flow-fill is-chg"
                      style={{ width: `${chgBarPct.toFixed(1)}%` }}
                    />
                  </span>
                  <span className="bms-cycle-flow-v">
                    <ScrambleNum value={health.totalChargeKwh.toFixed(1)} /> kWh
                  </span>
                </div>
                <div className="bms-cycle-flow-row">
                  <span className="bms-cycle-flow-k is-dis">累積放電</span>
                  <span className="bms-cycle-flow-track" aria-hidden="true">
                    <span
                      className="bms-cycle-flow-fill is-dis"
                      style={{ width: `${disBarPct.toFixed(1)}%` }}
                    />
                  </span>
                  <span className="bms-cycle-flow-v">
                    <ScrambleNum value={health.totalDischargeKwh.toFixed(1)} /> kWh
                  </span>
                </div>
              </div>
            );
          })()}

          <div className="bms-health-kv-grid">
            <div className="bms-health-kv">
              <span className="bms-health-kv-k">SEASONAL · ANNUAL EST.</span>
              <span className="bms-health-kv-v">
                <small>250–330 cycles/yr</small>
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 2段目: 日別 容量 & セル乖離トレンド (+ PLATEAU/KNEE サマリー) */}
      <section className="summary-graph-block" aria-label="Capacity and Cell Imbalance Trend">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title pv-health-outer-title">
            <span>CAPACITY &amp; IMBALANCE TREND</span>
            <SiteHelpButton term="CAPACITY_TREND" activeTerm={activeHelpTerm} />
          </span>
          <span className={`pv-health-mini-pill ${midMeta.className}`}>
            MID {midMeta.label}
          </span>
        </div>

        <div className="sim-chart-box bms-trend-box">
          <div className="summary-chart-legend sim-chart-legend">
            <span className="summary-legend-item">
              <span
                className="summary-legend-line"
                style={{ backgroundColor: CSS_VAR.battery }}
              />
              <span style={{ color: CSS_VAR.battery }}>BMS CAP</span>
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
                margin={{ top: 20, right: 6, left: -10, bottom: 0 }}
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
                  label={(props: {
                    viewBox?: { x?: number; y?: number; width?: number };
                  }) => {
                    const vbX = Number(props.viewBox?.x ?? 0);
                    const vbY = Number(props.viewBox?.y ?? 20);
                    const vbW = Number(props.viewBox?.width ?? 44);
                    return (
                      <text
                        x={vbX + vbW - 6}
                        y={vbY - 8}
                        textAnchor="end"
                        fill={CSS_VAR.batterySub}
                        fontSize={10}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        kWh
                      </text>
                    );
                  }}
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
                  label={(props: {
                    viewBox?: { x?: number; y?: number; width?: number };
                  }) => {
                    const vbX = Number(props.viewBox?.x ?? 0);
                    const vbY = Number(props.viewBox?.y ?? 20);
                    return (
                      <text
                        x={vbX + 6}
                        y={vbY - 8}
                        textAnchor="start"
                        fill={CSS_VAR.textMuted}
                        fontSize={10}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        mV
                      </text>
                    );
                  }}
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

          <div className="bms-balance-split bms-trend-balance">
            <div className="bms-balance-box">
              <span className="bms-balance-k bms-balance-k-inline">
                <span>PLATEAU (SOC 20–85%)</span>
                <SiteHelpButton term="MID_DELTA_MV" activeTerm={activeHelpTerm} />
              </span>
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
                MAX{" "}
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
              <span className="bms-balance-k bms-balance-k-inline">
                <span>KNEE (FULL / LOW SOC)</span>
                <SiteHelpButton term="MAX_DELTA_MV" activeTerm={activeHelpTerm} />
              </span>
              <span className="bms-balance-v is-knee">
                <ScrambleNum
                  value={
                    health.kneeMaxDeltaMv !== null ? `${health.kneeMaxDeltaMv}` : "—"
                  }
                />
                <small> mV max</small>
              </span>
              <span className="bms-balance-note">
                ANOMALIES <ScrambleNum value={String(health.eventCount)} />
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

interface CellPopoverState {
  cell: number;
  left: number;
  top: number;
  width: number;
  caretX: number;
  placement: "top" | "bottom";
  mode: "hover" | "pin";
  fromPlot: boolean;
}

interface CrossPlotDot {
  stat: BmsCellLifetimeStat;
  liveMv: number;
  cx: number;
  cy: number;
  exactX: number;
  exactY: number;
  isJittered: boolean;
  labelPos: { x: number; y: number; anchor: "start" | "middle" | "end" } | null;
}

interface CrossPlotLayout {
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  innerW: number;
  innerH: number;
  avgLiveMv: number;
  centerLiveMv: number;
  centerX: number;
  centerY: number;
  xTicks: Array<{ val: number; x: number }>;
  yTicks: Array<{ val: number; y: number }>;
  dots: CrossPlotDot[];
}

function getModuleCssColor(moduleNo: number): string {
  if (moduleNo === 1) return CSS_VAR.sell;
  if (moduleNo === 2) return CSS_VAR.battery;
  return CSS_VAR.use;
}

function rectsOverlap(
  a: { x1: number; y1: number; x2: number; y2: number },
  b: { x1: number; y1: number; x2: number; y2: number },
): boolean {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

function computeCrossPlotLayout(params: {
  cellStats: BmsCellLifetimeStat[];
  cellsMv: number[];
  plotWidth: number;
  plotHeight: number;
  activeCell: number | null;
}): CrossPlotLayout | null {
  const { cellStats, cellsMv, plotWidth, plotHeight, activeCell } = params;
  if (cellsMv.length !== BMS_CELL_COUNT || cellStats.length !== BMS_CELL_COUNT) {
    return null;
  }

  const padL = 44;
  const padR = 14;
  const padT = 22;
  const padB = 34;
  const innerW = Math.max(120, plotWidth - padL - padR);
  const innerH = Math.max(120, plotHeight - padT - padB);

  const avgLiveMv = cellsMv.reduce((a, b) => a + b, 0) / cellsMv.length;
  const centerLiveMv = Math.round(avgLiveMv);
  let minLive = cellsMv[0];
  let maxLive = cellsMv[0];
  for (const v of cellsMv) {
    if (v < minLive) minLive = v;
    if (v > maxLive) maxLive = v;
  }
  const spanLive = maxLive - minLive;
  const stepY =
    spanLive <= 6
      ? 1
      : Math.max(2, Math.ceil((spanLive + 4) / (plotHeight < 260 ? 5 : 6)));
  const padY = spanLive <= 6 ? 1 : Math.max(2, Math.ceil(spanLive * 0.12));
  const yMin = Math.min(centerLiveMv - stepY, minLive - padY);
  const yMax = Math.max(centerLiveMv + stepY, maxLive + padY);

  let maxAbsX = 30;
  for (const s of cellStats) {
    const absX = Math.abs(s.peakDiffMv);
    if (absX > maxAbsX) maxAbsX = absX;
  }
  const xBound =
    maxAbsX <= 50 ? 50 : maxAbsX <= 100 ? 100 : Math.ceil(maxAbsX / 20) * 20;
  const xMin = -xBound;
  const xMax = xBound;

  const xToPx = (val: number) => padL + ((val - xMin) / (xMax - xMin)) * innerW;
  const yToPx = (val: number) => padT + ((yMax - val) / (yMax - yMin)) * innerH;
  const centerX = xToPx(0);
  const centerY = yToPx(centerLiveMv);

  const xHalf = Math.round(xBound / 2);
  const xTicks = [-xBound, -xHalf, 0, xHalf, xBound].map((val) => ({
    val,
    x: xToPx(val),
  }));

  const tickValsY: number[] = [centerLiveMv];
  for (let v = centerLiveMv - stepY; v >= yMin; v -= stepY) {
    tickValsY.unshift(v);
  }
  for (let v = centerLiveMv + stepY; v <= yMax; v += stepY) {
    tickValsY.push(v);
  }
  const yTicks = tickValsY.map((val) => ({
    val,
    y: yToPx(val),
  }));

  const grouped = new Map<string, Array<{ stat: BmsCellLifetimeStat; liveMv: number }>>();
  for (const stat of cellStats) {
    const liveMv = cellsMv[stat.cell - 1];
    const key = `${stat.peakDiffMv}:${liveMv}`;
    const list = grouped.get(key) ?? [];
    list.push({ stat, liveMv });
    grouped.set(key, list);
  }

  const rawDots: CrossPlotDot[] = [];
  for (const group of grouped.values()) {
    group.sort((a, b) => a.stat.cell - b.stat.cell);
    group.forEach(({ stat, liveMv }, idx) => {
      const exactX = xToPx(stat.peakDiffMv);
      const exactY = yToPx(liveMv);
      let cx = exactX;
      let cy = exactY;
      const isJittered = group.length > 1;
      if (isJittered) {
        const angle = idx * 2.39996;
        const radius = Math.min(8.5, 4.2 + idx * 1.15);
        cx = Math.max(padL + 6, Math.min(padL + innerW - 6, exactX + Math.cos(angle) * radius));
        cy = Math.max(padT + 6, Math.min(padT + innerH - 6, exactY + Math.sin(angle) * radius));
      }
      rawDots.push({
        stat,
        liveMv,
        cx,
        cy,
        exactX,
        exactY,
        isJittered,
        labelPos: null,
      });
    });
  }

  // 外れ値と選択セルを優先して重ならない位置に 01〜48 ラベルを配置
  const order = [...rawDots].sort((a, b) => {
    const aSel = a.stat.cell === activeCell ? 1 : 0;
    const bSel = b.stat.cell === activeCell ? 1 : 0;
    if (aSel !== bSel) return bSel - aSel;
    const diffPeak = Math.abs(b.stat.peakDiffMv) - Math.abs(a.stat.peakDiffMv);
    if (diffPeak !== 0) return diffPeak;
    const diffX = Math.abs(b.liveMv - avgLiveMv) - Math.abs(a.liveMv - avgLiveMv);
    if (diffX !== 0) return diffX;
    return a.stat.cell - b.stat.cell;
  });

  const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
  const labelW = 14;
  const labelH = 10;
  const candidates = [
    { dx: 7, dy: 3, anchor: "start" as const },
    { dx: -7, dy: 3, anchor: "end" as const },
    { dx: 0, dy: -7, anchor: "middle" as const },
    { dx: 0, dy: 13, anchor: "middle" as const },
    { dx: 6, dy: -6, anchor: "start" as const },
    { dx: -6, dy: -6, anchor: "end" as const },
    { dx: 6, dy: 12, anchor: "start" as const },
    { dx: -6, dy: 12, anchor: "end" as const },
  ];

  for (const dot of order) {
    for (const c of candidates) {
      const tx = dot.cx + c.dx;
      const ty = dot.cy + c.dy;
      const x1 =
        c.anchor === "start" ? tx : c.anchor === "end" ? tx - labelW : tx - labelW / 2;
      const x2 = x1 + labelW;
      const y1 = ty - labelH + 2;
      const y2 = y1 + labelH;
      if (x1 < padL + 2 || x2 > padL + innerW - 2 || y1 < padT + 2 || y2 > padT + innerH - 2) {
        continue;
      }
      const box = { x1, y1, x2, y2 };
      if (placedLabels.some((r) => rectsOverlap(r, box))) continue;
      if (
        rawDots.some(
          (other) =>
            other.stat.cell !== dot.stat.cell &&
            rectsOverlap(box, {
              x1: other.cx - 4.5,
              y1: other.cy - 4.5,
              x2: other.cx + 4.5,
              y2: other.cy + 4.5,
            }),
        )
      ) {
        continue;
      }
      dot.labelPos = { x: tx, y: ty, anchor: c.anchor };
      placedLabels.push(box);
      break;
    }
  }

  rawDots.sort((a, b) => a.stat.cell - b.stat.cell);
  return {
    padL,
    padR,
    padT,
    padB,
    innerW,
    innerH,
    avgLiveMv,
    centerLiveMv,
    centerX,
    centerY,
    xTicks,
    yTicks,
    dots: rawDots,
  };
}

export function BmsCellsView({
  data,
  ratedCapFallback,
  liveCells,
  defaultViewMode = "grid",
}: {
  data: BmsHealthPayload | null;
  ratedCapFallback: number;
  liveCells?: BmsLiveCellSnapshot | null;
  defaultViewMode?: "grid" | "plot";
}) {
  const activeHelpTerm = useActiveSiteHelpTerm();
  const health = data ?? buildEmptyBmsHealthPayload(ratedCapFallback);

  const cardRef = useRef<HTMLDivElement | null>(null);
  const plotWrapRef = useRef<HTMLDivElement | null>(null);
  const cellBtnRefs = useRef<Map<number, Element>>(new Map());
  const [viewMode, setViewMode] = useState<"grid" | "plot">(defaultViewMode);
  const [plotWidth, setPlotWidth] = useState<number>(640);
  const [popover, setPopover] = useState<CellPopoverState | null>(null);

  useEffect(() => {
    if (viewMode !== "plot") return;
    const el = plotWrapRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 120) setPlotWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  const openPopoverForCell = (
    cell: number,
    btnEl: Element | null,
    mode: "hover" | "pin",
    fromPlot = viewMode === "plot",
  ) => {
    const cardEl = cardRef.current;
    if (!cardEl || !btnEl) return;
    const cardRect = cardEl.getBoundingClientRect();
    const btnRect = btnEl.getBoundingClientRect();
    const width = Math.min(246, Math.max(196, cardRect.width - 16));
    const cellCenterX = btnRect.left - cardRect.left + btnRect.width / 2;
    const left = Math.max(
      8,
      Math.min(cardRect.width - width - 8, cellCenterX - width / 2),
    );
    const caretX = Math.max(14, Math.min(width - 14, cellCenterX - left));
    const relTop = btnRect.top - cardRect.top;
    const relBottom = btnRect.bottom - cardRect.top;
    const placement: "top" | "bottom" = relTop < 126 ? "bottom" : "top";
    const top = placement === "top" ? relTop - 8 : relBottom + 8;
    setPopover({ cell, left, top, width, caretX, placement, mode, fromPlot });
  };

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (cardRef.current && cardRef.current.contains(target)) {
        const el = target instanceof Element ? target : null;
        if (
          el?.closest(".bms-dev-cell") ||
          el?.closest(".bms-plot-pt") ||
          el?.closest(".bms-cell-popover")
        ) {
          return;
        }
      }
      setPopover(null);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setPopover(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popover]);

  const activeCellStat = popover
    ? health.cellStats.find((s) => s.cell === popover.cell) ?? null
    : null;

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

  const liveMedianMv = useMemo(() => {
    if (cellsMv.length === 0) return null;
    const sorted = [...cellsMv].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }, [cellsMv]);

  const cellSeverities = useMemo(() => {
    const map = new Map<number, CellSeverityClass>();
    const counts = { high: 0, elevated: 0, mild: 0, normal: 0 };
    for (const s of health.cellStats) {
      const liveMv = cellsMv.length >= s.cell ? cellsMv[s.cell - 1] : null;
      const liveDiffMv =
        liveMv !== null && liveMedianMv !== null
          ? Math.round(liveMv - liveMedianMv)
          : null;
      const sev = getCellSeverityClass(s, liveDiffMv);
      map.set(s.cell, sev);
      if (sev === "is-high") counts.high += 1;
      else if (sev === "is-elevated") counts.elevated += 1;
      else if (sev === "is-mild") counts.mild += 1;
      else counts.normal += 1;
    }
    return { map, counts };
  }, [health.cellStats, cellsMv, liveMedianMv]);

  const activeLiveMv =
    activeCellStat && cellsMv.length >= activeCellStat.cell
      ? cellsMv[activeCellStat.cell - 1]
      : null;
  const activeLiveDiffMv =
    activeLiveMv !== null && liveMedianMv !== null
      ? Math.round(activeLiveMv - liveMedianMv)
      : null;

  const plotHeight = plotWidth < 430 ? 250 : 284;
  const crossLayout = useMemo(
    () =>
      viewMode === "plot"
        ? computeCrossPlotLayout({
            cellStats: health.cellStats,
            cellsMv,
            plotWidth,
            plotHeight,
            activeCell: popover?.cell ?? null,
          })
        : null,
    [viewMode, health.cellStats, cellsMv, plotWidth, plotHeight, popover?.cell],
  );

  return (
    <div className="bms-health-wrap">
      {/* 1段目: セル生涯偏差マップ (3モジュール一覧 / 十字散布図 タブ切替) */}
      <section className="summary-graph-block" aria-label="Cell Lifetime Deviation Map">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title pv-health-outer-title">
            <span>CELL LIFETIME DEVIATION MAP</span>
            <SiteHelpButton term="CELL_DEVIATION_MAP" activeTerm={activeHelpTerm} />
          </span>
          <div className="bms-filter-tabs" role="tablist" aria-label="セルマップ表示切替">
            {(
              [
                { key: "grid", label: "GRID" },
                { key: "plot", label: "PLOT" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={viewMode === tab.key}
                className={`bms-filter-tab${viewMode === tab.key ? " is-active" : ""}`}
                onClick={() => {
                  setPopover(null);
                  setViewMode(tab.key);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="sim-summary-card bms-cell-map-card" ref={cardRef}>
          <div className="bms-cell-map-topbar">
            <div className="bms-cell-map-legend" aria-label="Cell map legend">
              {viewMode === "grid" ? (
                <>
                  <span>LIVE (mV)</span>
                  <span className="bms-legend-sep" aria-hidden="true">/</span>
                  <span>[LIFETIME MAX DEV (±mV)]</span>
                </>
              ) : (
                <div className="bms-plot-legend">
                  <span className="bms-plot-leg-item">
                    <i className="bms-plot-leg-dot is-m1" aria-hidden="true" />
                    M1 (#01–16)
                  </span>
                  <span className="bms-plot-leg-item">
                    <i className="bms-plot-leg-dot is-m2" aria-hidden="true" />
                    M2 (#17–32)
                  </span>
                  <span className="bms-plot-leg-item">
                    <i className="bms-plot-leg-dot is-m3" aria-hidden="true" />
                    M3 (#33–48)
                  </span>
                </div>
              )}
            </div>
            <span className="ef-outline-badge bms-snap-badge">
              SAMPLES <ScrambleNum value={health.totalSnapshotsAnalyzed.toLocaleString("en-US")} />
            </span>
          </div>

          {viewMode === "grid" ? (
            <div className="bms-modules-grid">
              {moduleGroups.map((grp) => (
                <div key={grp.module} className="bms-module-box">
                  <div className="bms-module-label">{grp.label}</div>
                  <div className="bms-module-cells">
                    {health.cellStats
                      .filter((s) => s.cell >= grp.start && s.cell <= grp.end)
                      .map((s) => {
                        const sevCls = cellSeverities.map.get(s.cell) ?? "is-normal";
                        const isSel = popover?.cell === s.cell;
                        const liveMv = cellsMv.length >= s.cell ? cellsMv[s.cell - 1] : null;
                        return (
                          <button
                            key={s.cell}
                            ref={(el) => {
                              if (el) cellBtnRefs.current.set(s.cell, el);
                              else cellBtnRefs.current.delete(s.cell);
                            }}
                            type="button"
                            className={`bms-dev-cell ${sevCls}${isSel ? " is-selected" : ""}`}
                            aria-label={`${formatCellId(s.cell)} 詳細`}
                            aria-expanded={isSel}
                            onPointerEnter={(e) => {
                              if (e.pointerType !== "touch") {
                                if (!popover || popover.mode === "hover" || popover.cell === s.cell) {
                                  openPopoverForCell(s.cell, e.currentTarget, "hover", false);
                                }
                              }
                            }}
                            onPointerLeave={(e) => {
                              if (e.pointerType !== "touch" && popover?.mode === "hover" && popover.cell === s.cell) {
                                setPopover(null);
                              }
                            }}
                            onFocus={(e) => {
                              if (!popover || popover.mode === "hover") {
                                openPopoverForCell(s.cell, e.currentTarget, "hover", false);
                              }
                            }}
                            onBlur={() => {
                              if (popover?.mode === "hover") setPopover(null);
                            }}
                            onClick={(e) => {
                              if (popover?.mode === "pin" && popover.cell === s.cell) {
                                setPopover(null);
                              } else {
                                openPopoverForCell(s.cell, e.currentTarget, "pin", false);
                              }
                            }}
                          >
                            <span className="bms-dev-id">{formatCellId(s.cell)}</span>
                            <span className="bms-dev-mv">
                              {liveMv !== null ? <ScrambleNum value={String(liveMv)} /> : "—"}
                            </span>
                            <span className="bms-dev-val">
                              {s.sampleCount > 0 ? (
                                <>
                                  [
                                  <ScrambleNum
                                    value={`${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}`}
                                  />
                                  ]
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
          ) : (
            <div className="bms-cross-plot-wrap" ref={plotWrapRef}>
              {!crossLayout ? (
                <div className="bms-empty-note">リアルタイム セル電圧データを待機中です…</div>
              ) : (
                <svg
                  className="bms-cross-svg"
                  width="100%"
                  height={plotHeight}
                  viewBox={`0 0 ${plotWidth} ${plotHeight}`}
                  role="img"
                  aria-label="Lifetime max deviation vs LIVE cell voltage cross scatter plot"
                >
                  {/* 外枠・補助グリッド */}
                  <rect
                    x={crossLayout.padL}
                    y={crossLayout.padT}
                    width={crossLayout.innerW}
                    height={crossLayout.innerH}
                    fill={CSS_VAR.bgSurface}
                    stroke={CSS_VAR.borderSubtle}
                    rx={6}
                  />
                  {crossLayout.yTicks.map((t) => (
                    <g key={`y-${t.val}`}>
                      <line
                        x1={crossLayout.padL}
                        x2={crossLayout.padL + crossLayout.innerW}
                        y1={t.y}
                        y2={t.y}
                        stroke={CSS_VAR.borderSubtle}
                        strokeDasharray="2 3"
                      />
                      <text
                        x={crossLayout.padL - 5}
                        y={t.y + 3.5}
                        textAnchor="end"
                        fill={
                          t.val === crossLayout.centerLiveMv
                            ? CSS_VAR.textPrimary
                            : CSS_VAR.textMuted
                        }
                        fontWeight={t.val === crossLayout.centerLiveMv ? 700 : 400}
                        fontSize={9.5}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.val}
                      </text>
                    </g>
                  ))}
                  {crossLayout.xTicks.map((t) => (
                    <g key={`x-${t.val}`}>
                      {t.val !== 0 ? (
                        <line
                          x1={t.x}
                          x2={t.x}
                          y1={crossLayout.padT}
                          y2={crossLayout.padT + crossLayout.innerH}
                          stroke={CSS_VAR.borderSubtle}
                          strokeDasharray="2 3"
                        />
                      ) : null}
                      <text
                        x={t.x}
                        y={crossLayout.padT + crossLayout.innerH + 12}
                        textAnchor="middle"
                        fill={t.val === 0 ? CSS_VAR.textPrimary : CSS_VAR.textMuted}
                        fontWeight={t.val === 0 ? 700 : 400}
                        fontSize={9.5}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {t.val > 0 ? `+${t.val}` : t.val}
                      </text>
                    </g>
                  ))}

                  {/* 縦基準線: X = 0 (±mV) */}
                  <line
                    x1={crossLayout.centerX}
                    x2={crossLayout.centerX}
                    y1={crossLayout.padT}
                    y2={crossLayout.padT + crossLayout.innerH}
                    stroke={CSS_VAR.borderStrong}
                    strokeWidth={1.35}
                  />

                  {/* 軸タイトル */}
                  <text
                    x={crossLayout.padL - 4}
                    y={crossLayout.padT - 7}
                    textAnchor="start"
                    fill={CSS_VAR.textMuted}
                    fontSize={9}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    LIVE (mV)
                  </text>
                  <text
                    x={crossLayout.padL + crossLayout.innerW / 2}
                    y={plotHeight - 4}
                    textAnchor="middle"
                    fill={CSS_VAR.textMuted}
                    fontSize={9}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    LIFETIME MAX DEV (±mV)
                  </text>

                  {/* 48セル散布点(枠線なし) + 重ならない番号ラベル(色分け維持) */}
                  {crossLayout.dots.map((dot) => {
                    const s = dot.stat;
                    const sevCls = cellSeverities.map.get(s.cell) ?? "is-normal";
                    const modColor = getModuleCssColor(s.module);
                    const isSel = popover?.cell === s.cell;
                    const numStr = String(s.cell).padStart(2, "0");
                    return (
                      <g
                        key={s.cell}
                        ref={(el) => {
                          if (el) cellBtnRefs.current.set(s.cell, el);
                          else cellBtnRefs.current.delete(s.cell);
                        }}
                        className={`bms-plot-pt${isSel ? " is-selected" : ""}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${formatCellId(s.cell)} DEV ${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}mV LIVE ${dot.liveMv}mV`}
                        onPointerEnter={(e) => {
                          if (e.pointerType !== "touch") {
                            if (!popover || popover.mode === "hover" || popover.cell === s.cell) {
                              openPopoverForCell(s.cell, e.currentTarget, "hover", true);
                            }
                          }
                        }}
                        onPointerLeave={(e) => {
                          if (e.pointerType !== "touch" && popover?.mode === "hover" && popover.cell === s.cell) {
                            setPopover(null);
                          }
                        }}
                        onFocus={(e) => {
                          if (!popover || popover.mode === "hover") {
                            openPopoverForCell(s.cell, e.currentTarget, "hover", true);
                          }
                        }}
                        onBlur={() => {
                          if (popover?.mode === "hover") setPopover(null);
                        }}
                        onClick={(e) => {
                          if (popover?.mode === "pin" && popover.cell === s.cell) {
                            setPopover(null);
                          } else {
                            openPopoverForCell(s.cell, e.currentTarget, "pin", true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openPopoverForCell(s.cell, e.currentTarget, "pin", true);
                          }
                        }}
                      >
                        <title>
                          {`${formatCellId(s.cell)} (M${s.module}) MAX DEV ${s.peakDiffMv >= 0 ? "+" : ""}${s.peakDiffMv}mV / LIVE ${dot.liveMv}mV`}
                        </title>
                        <circle cx={dot.cx} cy={dot.cy} r={8} fill="transparent" />
                        <circle
                          cx={dot.cx}
                          cy={dot.cy}
                          r={isSel ? 5.5 : plotWidth < 430 ? 3.8 : 4.4}
                          fill={modColor}
                          stroke="none"
                        />
                        {dot.labelPos ? (
                          <text
                            x={dot.labelPos.x}
                            y={dot.labelPos.y}
                            textAnchor={dot.labelPos.anchor}
                            fill={
                              isSel
                                ? CSS_VAR.textStrong
                                : sevCls === "is-high"
                                  ? CSS_VAR.statusDanger
                                  : sevCls === "is-elevated"
                                    ? CSS_VAR.statusWarn
                                    : CSS_VAR.textSecondary
                            }
                            fontWeight={isSel || sevCls === "is-high" ? 700 : 500}
                            fontSize={8.5}
                            fontFamily="JetBrains Mono, monospace"
                            pointerEvents="none"
                          >
                            {numStr}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          )}

          <div className="bms-sev-legend" aria-label="Cell check status summary">
            <span className="bms-sev-item">
              <i className="bms-sev-dot is-high" aria-hidden="true" />
              CHECK {cellSeverities.counts.high}
            </span>
            <span className="bms-sev-item">
              <i className="bms-sev-dot is-elevated" aria-hidden="true" />
              WATCH {cellSeverities.counts.elevated}
            </span>
            <span className="bms-sev-item">
              <i className="bms-sev-dot is-mild" aria-hidden="true" />
              ACTIVE {cellSeverities.counts.mild}
            </span>
            <span className="bms-sev-item is-muted">
              NORMAL {cellSeverities.counts.normal}
            </span>
          </div>

          {popover && activeCellStat ? (
            <div
              className={`bms-cell-popover is-${popover.placement}`}
              role="dialog"
              aria-label="セル詳細情報"
              style={
                {
                  left: `${popover.left}px`,
                  top: `${popover.top}px`,
                  width: `${popover.width}px`,
                  "--caret-x": `${popover.caretX}px`,
                } as React.CSSProperties
              }
            >
              <div className="bms-popover-rows">
                {popover.fromPlot ? (
                  <div className="bms-popover-row bms-popover-plot-head">
                    <span>
                      {formatCellId(activeCellStat.cell)} · M{activeCellStat.module}
                    </span>
                    <code>
                      {activeLiveMv !== null ? `${activeLiveMv}mV` : "--"} ·{" "}
                      {activeCellStat.peakDiffMv >= 0 ? "+" : ""}
                      {activeCellStat.peakDiffMv}mV
                    </code>
                  </div>
                ) : null}
                {activeLiveDiffMv !== null ? (
                  <div className="bms-popover-row">
                    <span>現在 中央値比</span>
                    <code>
                      {activeLiveDiffMv >= 0 ? "+" : ""}
                      {activeLiveDiffMv} mV
                    </code>
                  </div>
                ) : null}
                {activeCellStat.peakMv !== null ? (
                  <>
                    <div className="bms-popover-row">
                      <span>最大乖離発生日時</span>
                      <code>
                        {activeCellStat.peakTs !== null
                          ? formatEventDateTime(activeCellStat.peakTs)
                          : "--"}
                      </code>
                    </div>
                    <div className="bms-popover-row">
                      <span>発生時 電圧 / SOC</span>
                      <code>
                        {activeCellStat.peakMv} mV
                        {activeCellStat.peakSoc !== null
                          ? ` · ${activeCellStat.peakSoc}%`
                          : ""}
                      </code>
                    </div>
                  </>
                ) : null}
                <div className="bms-popover-row">
                  <span>MID平均乖離</span>
                  <code>{activeCellStat.midAvgAbsDevMv.toFixed(1)} mV</code>
                </div>
                <div className="bms-popover-row">
                  <span>KNEE平均乖離</span>
                  <code>{activeCellStat.kneeAvgAbsDevMv.toFixed(1)} mV</code>
                </div>
                <div className="bms-popover-row">
                  <span>通算バイアス</span>
                  <code>
                    {activeCellStat.biasAvgMv >= 0 ? "+" : ""}
                    {activeCellStat.biasAvgMv.toFixed(1)} mV
                  </code>
                </div>
                <div className="bms-popover-row">
                  <span>最高/最低突出</span>
                  <code>
                    {activeCellStat.maxHits} / {activeCellStat.minHits}回
                    {activeCellStat.sampleCount >= 100
                      ? ` (${(((activeCellStat.maxHits + activeCellStat.minHits) / activeCellStat.sampleCount) * 100).toFixed(1)}%)`
                      : ""}
                  </code>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {/* 2段目: 高誤差セルイベント記録ログ */}
      <section className="summary-graph-block" aria-label="High Delta Cell Event Log">
        <div className="summary-subpage-head">
          <span className="summary-subpage-title pv-health-outer-title">
            <span>HIGH-ΔmV ANOMALY LOG</span>
            <SiteHelpButton term="ANOMALY_LOG" activeTerm={activeHelpTerm} />
          </span>
          <div className="bms-filter-tabs" role="tablist" aria-label="異常ログ絞り込み">
            {(
              [
                { key: "ALL", label: "ALL", count: health.events.length },
                { key: "MID", label: "MID", count: midEventsCount },
                { key: "KNEE", label: "KNEE", count: kneeEventsCount },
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
                <span className="bms-filter-count"> ({tab.count})</span>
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
                    <th>TIME</th>
                    <th>BAND</th>
                    <th className="is-num">SOC</th>
                    <th className="is-num">±CHG</th>
                    <th className="is-num">ΔmV</th>
                    <th>MAX CELL</th>
                    <th>MIN CELL</th>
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
                        <td className="is-num bms-ev-soc">
                          {ev.soc !== null ? `${ev.soc}%` : "--"}
                        </td>
                        <td className="is-num bms-ev-chg">
                          {ev.battW !== null
                            ? `${ev.battW > 0 ? `+${Math.round(ev.battW)}` : Math.round(ev.battW)}W`
                            : "--"}
                        </td>
                        <td className="is-num bms-ev-delta">
                          <span className={ev.band === "MID" || ev.deltaMv >= 60 ? "is-warn" : ""}>
                            {ev.deltaMv}
                            <span className="bms-ev-mv-unit">mV</span>
                          </span>
                        </td>
                        <td className="bms-ev-cell">
                          <button
                            type="button"
                            className="bms-ev-cell-btn"
                            onClick={() => {
                              const btn = cellBtnRefs.current.get(ev.maxCell) ?? null;
                              openPopoverForCell(ev.maxCell, btn, "pin");
                            }}
                          >
                            {formatCellId(ev.maxCell)}{" "}
                            <small>
                              {ev.maxMv} <span className="bms-ev-diff">(+{maxDiff})</span>
                            </small>
                          </button>
                        </td>
                        <td className="bms-ev-cell">
                          <button
                            type="button"
                            className="bms-ev-cell-btn"
                            onClick={() => {
                              const btn = cellBtnRefs.current.get(ev.minCell) ?? null;
                              openPopoverForCell(ev.minCell, btn, "pin");
                            }}
                          >
                            {formatCellId(ev.minCell)}{" "}
                            <small>
                              {ev.minMv} <span className="bms-ev-diff">({minDiff})</span>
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
      <BmsTempView data={data} liveCells={liveCells} />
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
    "bms-temp-root",
    <BmsTempView data={data} liveCells={liveCells} />,
  );
}
