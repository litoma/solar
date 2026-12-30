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
import { CSS_VAR } from "./theme";
import { ScrambleNum } from "./randomText";

const PV_COLOR_MAP = new Map<PvKey, string>(
  PV_SERIES.map((s) => [s.key, s.textColor]),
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

export type HelpSectionKind = "summary" | "pv" | "payback" | "bms";

const HELP_SECTION_CLASS: Record<HelpSectionKind, string> = {
  summary: "is-sec-summary",
  pv: "is-sec-pv",
  payback: "is-sec-payback",
  bms: "is-sec-bms",
};

export type SiteHelpTermKey =
  | "CANATARO"
  | "CAP"
  | "DC"
  | "EFF"
  | "EQ_CYCLES"
  | "EST_LIFESPAN"
  | "EXP"
  | "FIT"
  | "GUARANTEE_FLOOR"
  | "LFP"
  | "MAX_DELTA_MV"
  | "MEAS"
  | "MID_DELTA_MV"
  | "PCS"
  | "POA"
  | "PR"
  | "PV_RETENTION"
  | "SIMULATED_PACE"
  | "SOC"
  | "SOH"
  | "USE"
  | "YIELD"
  | "TEMPERATURE_TREND"
  | "WARRANTY_CURVE"
  | "CAPACITY_TREND"
  | "CELL_DEVIATION_MAP"
  | "ANOMALY_LOG";

type HelpSegment = string | { code: string; target?: SiteHelpTermKey };

interface HelpTermEntry {
  key: SiteHelpTermKey;
  title: string;
  tabLabel?: string;
  section: HelpSectionKind;
  segments: HelpSegment[];
}

const SITE_HELP_TERMS: readonly SiteHelpTermKey[] = [
  "CANATARO",
  "CAP",
  "DC",
  "EFF",
  "EQ_CYCLES",
  "EST_LIFESPAN",
  "EXP",
  "FIT",
  "GUARANTEE_FLOOR",
  "LFP",
  "MAX_DELTA_MV",
  "MEAS",
  "MID_DELTA_MV",
  "PCS",
  "POA",
  "PR",
  "PV_RETENTION",
  "SIMULATED_PACE",
  "SOC",
  "SOH",
  "USE",
  "YIELD",
];

// TERMS・CHARTS ともに表示ラベル基準のアルファベット順
const SITE_HELP_CHARTS: readonly SiteHelpTermKey[] = [
  "TEMPERATURE_TREND",
  "CAPACITY_TREND",
  "CELL_DEVIATION_MAP",
  "ANOMALY_LOG",
  "WARRANTY_CURVE",
];

const SITE_HELP_ALL_KEYS: readonly SiteHelpTermKey[] = [
  ...SITE_HELP_TERMS,
  ...SITE_HELP_CHARTS,
];

function buildSiteHelpCatalog(
  validDays: number,
): Record<SiteHelpTermKey, HelpTermEntry> {
  const statusShort =
    validDays < 3
      ? `実測データ収集中（${validDays}/3日以上）`
      : validDays < 60
        ? `1年目基準値計測中（有効 ${validDays}日、冬場の影考慮により120日未満では異常判定なし）`
        : `有効実測 ${validDays}日分の年度累計（日射量加重平均）を更新中`;

  return {
    PR: {
      key: "PR",
      title: "PR",
      section: "pv",
      segments: [
        "温度補正後発電効率比（",
        { code: "POA+TEMP PR" },
        "、このサイトでは",
        { code: "PR" },
        "と表記）。",
        { code: "POA", target: "POA" },
        "に外気温と温度係数（-0.29%/°C）の温度補正を加えた",
        { code: "EXP", target: "EXP" },
        "に対する実測発電量の割合。80%以上で緑（OK / 正常）、70〜80%未満で黄（WATCH / 要経過観察）、70%未満で赤（CHECK / 要確認）を表示",
      ],
    },
    POA: {
      key: "POA",
      title: "POA",
      section: "pv",
      segments: [
        "パネル面内日射量（Plane of Array）。屋根勾配と各方位を考慮した入射日射量",
      ],
    },
    CANATARO: {
      key: "CANATARO",
      title: "CanaTARO",
      section: "pv",
      segments: [
        "カナディアンソーラー製の発電量シミュレーションツール（Ver2.46.0・東京都練馬区 6.065kW条件で試算）。月別予測発電量や ",
        { code: "SIMULATED PACE", target: "SIMULATED_PACE" },
        " の比較基準値",
      ],
    },
    CAP: {
      key: "CAP",
      title: "CAP.",
      section: "pv",
      segments: [
        "公称最大出力（Rated Capacity）。各系統またはパネルごとの定格容量（kW）",
      ],
    },
    DC: {
      key: "DC",
      title: "DC",
      section: "pv",
      segments: [
        "直流電力（Direct Current）。太陽光パネルが発電した直後の電力で、",
        { code: "PCS", target: "PCS" },
        " による交流（AC）変換前の系統別（PV1〜4）実測値",
      ],
    },
    EFF: {
      key: "EFF",
      title: "EFF.",
      section: "pv",
      segments: [
        "モジュール変換効率（Module Efficiency）。太陽光エネルギーを電気エネルギーへ変換する効率（%）",
      ],
    },
    EQ_CYCLES: {
      key: "EQ_CYCLES",
      title: "eq. cycles",
      section: "bms",
      segments: [
        "定格容量（13.3 kWh）換算の累計等価サイクル数（総放電kWh ÷ 定格容量）。満充電→全放電を 1 回として蓄電池の稼働総量を測ります（LFP 一般目安: 約 4,000〜6,000 回）。\n・正常の目安：併記の ",
        { code: "DC" },
        " 往復効率（総放電 ÷ 総充電）が 75〜92% 前後で安定（待機消費や短期間の蓄残差で数%上下します）。冬期は日照制約で回数が少なくても、春夏を含む通年見込（250〜330 cycles/yr）で極端な偏りがなければ正常です。\n・要確認：同季節・同負荷条件下で DC 往復効率が明確に低下し続ける場合や、充放電電力量と実 ",
        { code: "SOC", target: "SOC" },
        " 変化の乖離拡大が続く場合。",
      ],
    },
    EST_LIFESPAN: {
      key: "EST_LIFESPAN",
      title: "EST. LIFESPAN",
      section: "bms",
      segments: [
        "蓄電池の寿命見通し（",
        { code: "SOH", target: "SOH" },
        " 80% 到達目安）。通常は通年標準稼働目安（~10–15+ yrs）を表示し、十分な長期低下傾向が観測された段階で実測傾き外挿へ自動切替します。\n・初期目安の根拠：",
        { code: "LFP", target: "LFP" },
        "（リン酸鉄リチウム）の一般的なサイクル寿命（約 4,000〜6,000 回・年 250〜330 cycles/yr 運用）とカレンダー経年（年 1〜2% 前後）から、10〜15年で SOH 80% 前後・実用下限 70% まで 15年以上を見込みます。\n・実測外挿の切替条件：BMS 実容量レジスタ（",
        { code: "0x5046" },
        "）は 0.1 kWh（約 0.75% SOH）刻みで更新されるため、初期の 1 ステップ変化（例: 13.3 → 13.2 kWh）を数週間分で直線外挿すると過大予測になります。これを防ぐため、180日以上かつ 0.3 kWh 以上の減少が観測された段階で実測傾き外挿へ切り替えます。",
      ],
    },
    YIELD: {
      key: "YIELD",
      title: "YIELD",
      section: "pv",
      segments: ["設置容量 1kWp あたりの累計比発電量（kWh/kWp）"],
    },
    MEAS: {
      key: "MEAS",
      title: "MEAS",
      section: "pv",
      segments: ["対象期間の実測発電量の合計値"],
    },
    EXP: {
      key: "EXP",
      title: "EXP",
      section: "pv",
      segments: [
        "期待発電量（Expected Energy）。BOS損失や影を除いた、",
        { code: "PR", target: "PR" },
        "算出の理論基準値",
      ],
    },
    FIT: {
      key: "FIT",
      title: "FIT",
      section: "payback",
      segments: [
        "固定価格買取制度（Feed-in Tariff）。住宅用太陽光（10kW未満）では売電開始から10年間が対象となり、本計画では初期投資回収型（階段式）により第1期（2027〜2030 / 1〜4年目）を ",
        { code: "¥24/kWh" },
        "、第2期（2031〜2036 / 5〜10年目）を ",
        { code: "¥8.3/kWh" },
        " として試算しています。\n11年目以降（2037〜・卒FIT）はFIT満了後の自由売電期間となるため、参考単価 ",
        { code: "¥8.5/kWh" },
        " で試算しています。",
      ],
    },
    PCS: {
      key: "PCS",
      title: "PCS",
      section: "pv",
      segments: [
        "パワーコンディショナ（Power Conditioning System）。パネルの ",
        { code: "DC", target: "DC" },
        " 出力を家庭・売電用の交流（AC）へ変換し蓄電池と連系制御する装置（本構成では変換損失・補機消費等が発生）",
      ],
    },
    WARRANTY_CURVE: {
      key: "WARRANTY_CURVE",
      title: "30-YEAR OUTPUT WARRANTY CURVE",
      tabLabel: "WARRANTY CURVE",
      section: "pv",
      segments: [
        "30年出力保証ラインに対する余裕度とメーカー試算比の把握\n状態：",
        statusShort,
        "\n注意：気象モデルに基づく参考値（公式保証判定は IEC 61215 / JIS C 61215 準拠の STC 試験）",
      ],
    },
    GUARANTEE_FLOOR: {
      key: "GUARANTEE_FLOOR",
      title: "GUARANTEE FLOOR",
      section: "pv",
      segments: ["最低保証ライン（2026年 99.0% → 年-0.4% → 2055年度 87.4%）"],
    },
    LFP: {
      key: "LFP",
      title: "LFP",
      section: "bms",
      segments: [
        "リン酸鉄リチウムイオン電池（Lithium Iron Phosphate / LiFePO₄）。熱安定性が高く発火リスクが極めて低い長寿命（約 4,000〜6,000 サイクル目安）な蓄電池化学系です。\nEP CUBE は 48直列構成（定格 13.3 kWh）を採用しており、",
        { code: "SOC", target: "SOC" },
        " 20〜85% の平坦域では電圧変化がごく緩やかなため ",
        { code: "MID ΔmV", target: "MID_DELTA_MV" },
        " による劣化・偏り監視に適する一方、端域（<20% / >85%）では電圧が急変して ",
        { code: "MAX ΔmV", target: "MAX_DELTA_MV" },
        " が開きやすい特性があります。",
      ],
    },
    PV_RETENTION: {
      key: "PV_RETENTION",
      title: "PV RETENTION",
      section: "pv",
      segments: [
        "年度累計の実測ベース推定出力維持率（保証下限の大幅下回り時は赤点表示）\n1年目（",
        { code: "PR ÷ 0.945" },
        "）：前年比較不可のため ",
        { code: "DC", target: "DC" },
        " 損失（5.5%）を割り戻し算出（周囲の影を含む暫定値）\n2年目〜（",
        { code: "(当年PR ÷ 1年目PR) × 99.5%" },
        "）：1年目（60日以上蓄積後）基準化による建物・山の影の固定差相殺と経年劣化抽出",
      ],
    },
    SIMULATED_PACE: {
      key: "SIMULATED_PACE",
      title: "SIMULATED PACE",
      section: "pv",
      segments: [
        "同期間のメーカー試算（",
        { code: "CanaTARO", target: "CANATARO" },
        " 日割り・年-0.4%減衰考慮）に対する実測ペース比\n算出条件：全日実測日（900分以上）のPV系統合算値（",
        { code: "DC", target: "DC" },
        "）のみ対象（不完全日・推計日・当日は除外のため、全日・",
        { code: "PCS", target: "PCS" },
        " 出力集計の月別グラフと数値差あり）",
      ],
    },
    USE: {
      key: "USE",
      title: "USE",
      section: "payback",
      segments: [
        "月間消費電力量（Consumption）。投資回収計算では、15日以上の確定実測月がある月は日割り実績値を使用し、未観測月は過去の同月実績から直近重視の指数加重平均 ",
        { code: "wᵢ = 2ⁱ" },
        "（1:2:4…）で算出しています。",
      ],
    },
    SOC: {
      key: "SOC",
      title: "SOC",
      section: "bms",
      segments: [
        "蓄電池の充電率（State of Charge）。現在の蓄電残量を定格容量に対する割合（%）で示します。\nEP CUBE（LFP）では ",
        { code: "20〜85%" },
        " が電圧変化の小さい平坦域（MID）、",
        { code: "<20% / >85%" },
        " が電位差の出やすい端域（KNEE）となり、通常運用は下限 MIN 10%〜満充電 100% で制御されます（劣化度を示す ",
        { code: "SOH", target: "SOH" },
        " とは別指標です）。",
      ],
    },
    SOH: {
      key: "SOH",
      title: "SOH",
      section: "bms",
      segments: [
        "蓄電池の健全度（State of Health）。定格容量 ",
        { code: "13.3 kWh" },
        " に対する ",
        { code: "EP CUBE BMS (0x5046)" },
        " の実容量割合に加え、平坦域（",
        { code: "SOC", target: "SOC" },
        " 20〜85%）でのセル電圧バラつきや高誤差イベントの長期推移を併せて検証します。",
      ],
    },
    MID_DELTA_MV: {
      key: "MID_DELTA_MV",
      title: "MID ΔmV",
      section: "bms",
      segments: [
        { code: "LFP", target: "LFP" },
        " 平坦域（",
        { code: "SOC", target: "SOC" },
        " 20〜85%・低負荷 |W| ≤ 400W）におけるセル間電位差 ΔmV。端域（KNEE）の一時的な分極誤差を除き、内部抵抗の偏り・自己放電増大・バランシング追従限界を直接捉える指標です。\n・正常（HEALTHY）：平均 ≤ 15 mV（理想 ≤ 5 mV）\n・注意（WATCH）：平均 15〜30 mV が継続\n・要確認（CHECK）：平均 > 30 mV（関連：",
        { code: "MAX ΔmV", target: "MAX_DELTA_MV" },
        " / ",
        { code: "CAPACITY & IMBALANCE TREND", target: "CAPACITY_TREND" },
        "）。",
      ],
    },
    MAX_DELTA_MV: {
      key: "MAX_DELTA_MV",
      title: "MAX ΔmV",
      section: "bms",
      segments: [
        "満充電付近（",
        { code: "SOC", target: "SOC" },
        " > 85%）や放電末期（< 20%）などの端域（KNEE）を含むパック全体の最大セル電圧差 ΔmV。\nLFP は端域で電圧変化が急峻になるため一時的に 30〜100 mV 程度開いても、バランス調整後や平坦域へ戻った際に数 mV へ収束すれば正常範囲です。平坦域へ戻っても差が残る場合や ",
        { code: "HIGH-ΔmV LOG", target: "ANOMALY_LOG" },
        " で特定セル固定の反復が見られる場合は要注意（関連：",
        { code: "MID ΔmV", target: "MID_DELTA_MV" },
        "）。",
      ],
    },
    TEMPERATURE_TREND: {
      key: "TEMPERATURE_TREND",
      title: "24H TEMPERATURE TREND & PRE-HEAT",
      tabLabel: "24H TEMP TREND",
      section: "bms",
      segments: [
        "過去 24 時間の蓄電池内部温度センサー（T01〜T16）とパワーコンディショナ温度（PCS P01〜P05 · 0x3018〜0x301C）に外気温（OUTDOOR）を重ねて表示するチャートです。下部には冬季 0℃ 前後で作動する充電準備機能（早朝予熱）の自動検知ログと生レジスタダンプ記録も表示します。\n・正常の目安：T01〜T16 が狭い帯域（差 Δ < 5°C）で推移し、PCS 温度は運転負荷に応じて電池より高めで安定。\n・注意・異常：T01〜T16 の特定セルだけ局所発熱（Δ ≥ 5°C や 40°C 超）、5°C 以下の低温域、または充電準備作動中の電力・レジスタ挙動を確認してください（関連：",
        { code: "LFP", target: "LFP" },
        " / ",
        { code: "SOC", target: "SOC" },
        "）。",
      ],
    },
    CAPACITY_TREND: {
      key: "CAPACITY_TREND",
      title: "CAPACITY & IMBALANCE TREND",
      tabLabel: "CAPACITY & IMBALANCE TREND",
      section: "bms",
      segments: [
        "BMS 登録実容量（0x5046・0.1kWh 刻みの紫段差）と低負荷換算推計（",
        { code: "SOC", target: "SOC" },
        " 25〜95%・|W| ≤ 150W 時の batt_kwh ÷ SOC・水色破線）を左軸に、平坦域の平均乖離（",
        { code: "MID ΔmV", target: "MID_DELTA_MV" },
        "・緑面）と日別最大差（",
        { code: "MAX ΔmV", target: "MAX_DELTA_MV" },
        "・黄線）を右軸に重ねて、容量とセルバランスの経日トレンドを追跡するグラフです。\n・正常の目安：BMS 実容量と換算推計が年 1〜2% 程度の緩やかな範囲で安定し、緑面（MID ΔmV）が低位横ばい（≤15 mV）。満充電日に黄線（MAX ΔmV）が瞬間的に跳ねても、翌日の MID 帯に引きずらなければ正常です。\n・注意・異常：BMS 実容量と換算推計の双方が数週〜数ヶ月にわたり右肩下がりで一致し、同時に緑面が段階的に上昇する状態（劣化加速や弱セル進行の疑い）。",
      ],
    },
    CELL_DEVIATION_MAP: {
      key: "CELL_DEVIATION_MAP",
      title: "CELL LIFETIME DEVIATION MAP",
      tabLabel: "CELL DEVIATION MAP",
      section: "bms",
      segments: [
        "EP CUBE の直列セルを実機モジュール（M1: #01–#16 / M2: #17–#32 / M3: #33–#48）ごとに整理し、各枠に 上段=#セル番号 / 中段=現在値(mV) / 下段=[生涯最大乖離±mV] を集約したマップです。右上の GRID / PLOT 切替では、横軸=生涯最大乖離(±mV)・縦軸=現在LIVE(mV)の十字散布図（交点: 0 × 平均LIVE）も表示できます。\n・セル枠色の判定仕様：単発の端域ピーク値（[±mV]）では警告固定せず、現在LIVE中央値比・平坦域（MID）平均乖離・通算バイアス・突出発生率から判定します（赤 CHECK=要注意 / 黄 WATCH=経過観察 / 紫 ACTIVE=やや動きあり / 無色=正常）。\n・正常の目安：満充電付近（",
        { code: "SOC", target: "SOC" },
        " 95〜100%）で一部セル（例: #25）が +30〜90 mV 先に頭打ちになっても、詳細ポップアップの MID平均乖離 が ≤3 mV・通算バイアス小 であれば個体容量差（バランス調整前後の先行）の範囲内です。\n・注意・異常：充電時に最高（maxHits増）、放電時に最低（minHits増）へ符号が反転するセルは内部抵抗上昇（または接続抵抗増）の典型兆候です。また特定セルだけ通算バイアスが大きくマイナス固定し最低突出が集中する場合は弱セル化の懸念があります。",
      ],
    },
    ANOMALY_LOG: {
      key: "ANOMALY_LOG",
      title: "HIGH-ΔmV ANOMALY LOG",
      tabLabel: "HIGH-ΔmV LOG",
      section: "bms",
      segments: [
        "MID帯 ≥ 15 mV または KNEE帯 ≥ 30 mV を検知すると高頻度スナップショット取得を起動し、3時間枠ごとに最大 ΔmV イベントを時刻・帯域・",
        { code: "SOC", target: "SOC" },
        "/充放電W・最大/最小セルと共に永久保存する履歴ログです。\n・正常の目安：ログのほとんどが KNEE（SOC > 85% の満充電直前または < 20% 付近）に集中し、発生後に電圧差が収まっている状態。フィルタで MID タブを開いた際に 0件〜ごく散発的なら健全です。\n・注意・異常：MID タブで 15 mV 超（特に 30 mV 超や低負荷時）のイベントが継続発生し、MAX CELL または MIN CELL 欄に毎回同じセル番号が固定出現して ΔmV が拡大傾向にある場合は要点検です。",
      ],
    },
  };
}

let activeSiteHelpTerm: SiteHelpTermKey | null = null;
const siteHelpListeners = new Set<() => void>();

function notifySiteHelpListeners(): void {
  for (const listener of siteHelpListeners) listener();
}

function setSiteHelpTerm(term: SiteHelpTermKey | null): void {
  activeSiteHelpTerm = term;
  notifySiteHelpListeners();
}

function toggleSiteHelpTerm(term: SiteHelpTermKey): void {
  activeSiteHelpTerm = activeSiteHelpTerm === term ? null : term;
  notifySiteHelpListeners();
}

if (typeof window !== "undefined") {
  window.addEventListener("pv-open-help", (ev: Event) => {
    const detail = (ev as CustomEvent<string>).detail as SiteHelpTermKey | undefined;
    if (detail && SITE_HELP_ALL_KEYS.includes(detail)) {
      toggleSiteHelpTerm(detail);
    }
  });
}

export function useActiveSiteHelpTerm(): SiteHelpTermKey | null {
  const [term, setTerm] = useState<SiteHelpTermKey | null>(activeSiteHelpTerm);
  useEffect(() => {
    const sync = () => setTerm(activeSiteHelpTerm);
    siteHelpListeners.add(sync);
    return () => {
      siteHelpListeners.delete(sync);
    };
  }, []);
  return term;
}

export function SiteHelpButton({
  term,
  activeTerm,
}: {
  term: SiteHelpTermKey;
  activeTerm: SiteHelpTermKey | null;
}) {
  const catalog = buildSiteHelpCatalog(0);
  const entry = catalog[term];
  const isActive = activeTerm === term;
  const secClass = HELP_SECTION_CLASS[entry.section];
  return (
    <button
      type="button"
      className={`pv-health-help-btn ${secClass} ${isActive ? "is-active" : ""}`}
      aria-label={`${entry.title}の解説を表示`}
      aria-expanded={isActive}
      title={`${entry.title}の用語解説`}
      onClick={(e) => {
        e.stopPropagation();
        toggleSiteHelpTerm(term);
      }}
    >
      ?
    </button>
  );
}

function SiteHelpModal({
  activeTerm,
  validDays,
}: {
  activeTerm: SiteHelpTermKey | null;
  validDays: number;
}) {
  useEffect(() => {
    if (!activeTerm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSiteHelpTerm(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTerm]);

  if (!activeTerm || typeof document === "undefined") return null;
  const catalog = buildSiteHelpCatalog(validDays);
  const entry = catalog[activeTerm];
  const secClass = HELP_SECTION_CLASS[entry.section];

  return createPortal(
    <div
      className="pv-help-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pv-help-modal-title"
      onClick={() => setSiteHelpTerm(null)}
    >
      <div className="pv-help-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pv-help-modal-head">
          <span
            id="pv-help-modal-title"
            className={`pv-guide-key ${secClass}`}
          >
            {entry.title}
          </span>
          <button
            type="button"
            className="pv-help-close-btn"
            aria-label="解説を閉じる"
            onClick={() => setSiteHelpTerm(null)}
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
              const targetSecClass = HELP_SECTION_CLASS[catalog[seg.target].section];
              return (
                <button
                  key={idx}
                  type="button"
                  className={`pv-inline-code is-link ${targetSecClass}`}
                  onClick={() => setSiteHelpTerm(seg.target!)}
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

        <div className="pv-help-modal-groups">
          <div className="pv-help-modal-group">
            <span className="pv-help-group-label is-term">TERMS</span>
            <div className="pv-help-modal-tabs" role="tablist" aria-label="TERMS">
              {SITE_HELP_TERMS.map((k) => {
                const item = catalog[k];
                const isSelected = k === activeTerm;
                const itemSecClass = HELP_SECTION_CLASS[item.section];
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`pv-help-tab ${itemSecClass} ${isSelected ? "is-active" : ""}`}
                    onClick={() => setSiteHelpTerm(k)}
                  >
                    {item.tabLabel ?? item.title}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pv-help-modal-group">
            <span className="pv-help-group-label is-chart">CHARTS</span>
            <div className="pv-help-modal-tabs" role="tablist" aria-label="CHARTS">
              {SITE_HELP_CHARTS.map((k) => {
                const item = catalog[k];
                const isSelected = k === activeTerm;
                const itemSecClass = HELP_SECTION_CLASS[item.section];
                return (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`pv-help-tab ${itemSecClass} ${isSelected ? "is-active" : ""}`}
                    onClick={() => setSiteHelpTerm(k)}
                  >
                    {item.tabLabel ?? item.title}
                  </button>
                );
              })}
            </div>
          </div>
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
      simulatedPacePct: null,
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
      <div className="sim-tooltip-row">
        <span className="pv-health-tip-key">
          <span className="sim-tooltip-dot is-floor" />
          <span className="sim-tooltip-label">Guarantee Floor</span>
        </span>
        <span className="sim-tooltip-val">{pt.guaranteeFloorPct.toFixed(1)}%</span>
      </div>
      <div className="sim-tooltip-row">
        <span className="pv-health-tip-key">
          <span className="sim-tooltip-dot is-meas" />
          <span className="sim-tooltip-label">PV Retention</span>
        </span>
        <span className="sim-tooltip-val">
          {pt.measuredRetentionPct !== null
            ? `${pt.measuredRetentionPct.toFixed(1)}%`
            : "—"}
        </span>
      </div>
      <div className="sim-tooltip-row">
        <span className="pv-health-tip-key">
          <span className="sim-tooltip-dot is-pace" />
          <span className="sim-tooltip-label">Simulated Pace</span>
        </span>
        <span className="sim-tooltip-val">
          {pt.simulatedPacePct !== null
            ? `${pt.simulatedPacePct.toFixed(1)}%`
            : "—"}
        </span>
      </div>
    </div>
  );
}

function formatPct(val: number | null): string {
  return val !== null && Number.isFinite(val) ? `${val.toFixed(1)}%` : "—";
}

function prToneClass(status: HealthStatus): string {
  return STATUS_META[status].className;
}

export function PvHealthView({ data }: { data: PvHealthPayload | null }) {
  const activeHelpTerm = useActiveSiteHelpTerm();
  const health = data ?? buildFallbackHealthPayload();
  const pairMeta = STATUS_META[health.pv1VsPv3.status];
  const arrayPrStatus = classifyStringStatus(health.arrayPrPct, health.measuredValidDays);
  const totalRatedKw =
    health.arrayRatedKw > 0
      ? health.arrayRatedKw
      : health.strings.reduce((acc, row) => acc + row.ratedKw, 0);
  const totalSpecificYield =
    totalRatedKw > 0 ? health.totalMeasuredKwh / totalRatedKw : 0;

  const prRawPct = health.arrayPrPct ?? 50;
  const prBarPct = Math.min(100, Math.max(0, ((prRawPct - 50) / 50) * 100));
  const prAriaVal =
    health.arrayPrPct !== null
      ? Math.round(Math.min(100, Math.max(50, health.arrayPrPct)))
      : 50;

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
          <div className="pv-health-top-row">
            <div className="pv-health-card-kicker">
              <span>POA+TEMP PR</span>
              <SiteHelpButton term="PR" activeTerm={activeHelpTerm} />
            </div>
            <span
              className={`pv-health-valid-pill ${health.measuredValidDays > 0 ? "is-healthy" : ""}`}
            >
              {health.measuredValidDays > 0 ? (
                <>
                  <ScrambleNum value={String(health.measuredValidDays)} /> valid days
                </>
              ) : (
                "Collecting"
              )}
            </span>
          </div>

          <div className="pv-health-term-box">
            <div className="pv-health-term-main">
              <span className="pv-health-term-val-group">
                <span className={`pv-health-year-num ${prToneClass(arrayPrStatus)}`}>
                  <ScrambleNum value={formatPct(health.arrayPrPct)} />
                </span>
                <span className="pv-health-year-denom">/ 100%</span>
              </span>
              <div className="pv-health-bar-guide">
                <span className="is-check">&lt;70% CHECK</span>
                <span className="pv-health-bar-sep">/</span>
                <span className="is-warn">70–80% WATCH</span>
                <span className="pv-health-bar-sep">/</span>
                <span className="is-ok">≥80% OK</span>
              </div>
            </div>
            <div
              className="pv-health-term-track"
              role="progressbar"
              aria-valuenow={prAriaVal}
              aria-valuemin={50}
              aria-valuemax={100}
              aria-label={`PR ${formatPct(health.arrayPrPct)}`}
            >
              <div
                className="pv-health-term-fill-tri"
                style={{
                  clipPath: `inset(0 ${(100 - prBarPct).toFixed(1)}% 0 0)`,
                }}
              />
              <div className="pv-health-term-tick is-70" aria-hidden="true" />
              <div className="pv-health-term-tick is-80" aria-hidden="true" />
            </div>
            <div className="pv-health-term-scale" aria-hidden="true">
              <span className="pv-health-term-tick-lbl is-start">50%</span>
              <span className="pv-health-term-tick-lbl is-70">70%</span>
              <span className="pv-health-term-tick-lbl is-80">80%</span>
              <span className="pv-health-term-tick-lbl is-end">100%</span>
            </div>
            <div className="pv-health-sub-note">
              Evaluates full days (≥900 min) only; today &amp; estimates excluded.
            </div>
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
                    <SiteHelpButton term="CAP" activeTerm={activeHelpTerm} />
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>YIELD</span>
                    <SiteHelpButton term="YIELD" activeTerm={activeHelpTerm} />
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>MEAS</span>
                    <SiteHelpButton term="MEAS" activeTerm={activeHelpTerm} />
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>EXP</span>
                    <SiteHelpButton term="EXP" activeTerm={activeHelpTerm} />
                  </span>
                </th>
                <th className="is-num">
                  <span className="pv-health-th-inline">
                    <span>PR</span>
                    <SiteHelpButton term="PR" activeTerm={activeHelpTerm} />
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {health.strings.map((s) => {
                const color = PV_COLOR_MAP.get(s.key) ?? CSS_VAR.textSecondary;
                return (
                  <tr key={s.key}>
                    <td className="pv-health-str-col">
                      <span className="pv-health-str-label" style={{ color }}>
                        {s.label}
                      </span>
                    </td>
                    <td className="pv-health-dir-col">{s.direction}</td>
                    <td className="is-num">
                      <ScrambleNum value={s.ratedKw.toFixed(3)} />
                      <span className="pv-spec-unit">kW</span>
                    </td>
                    <td className="is-num">
                      <ScrambleNum value={s.specificYieldKwhPerKwp.toFixed(1)} />
                      <span className="pv-spec-unit pv-health-yield-unit">kWh/kWp</span>
                    </td>
                    <td className="is-num">
                      <ScrambleNum value={s.actualKwh.toFixed(1)} />
                      <span className="pv-spec-unit">kWh</span>
                    </td>
                    <td className="is-num">
                      <ScrambleNum value={s.expectedPoaTempKwh.toFixed(1)} />
                      <span className="pv-spec-unit">kWh</span>
                    </td>
                    <td className={`is-num pv-health-pr-cell ${prToneClass(s.status)}`}>
                      <ScrambleNum value={formatPct(s.prPct)} />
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
                  <ScrambleNum value={totalRatedKw.toFixed(3)} />
                  <span className="pv-spec-unit">kW</span>
                </td>
                <td className="is-num">
                  <ScrambleNum value={totalSpecificYield.toFixed(1)} />
                  <span className="pv-spec-unit pv-health-yield-unit">kWh/kWp</span>
                </td>
                <td className="is-num">
                  <ScrambleNum value={health.totalMeasuredKwh.toFixed(1)} />
                  <span className="pv-spec-unit">kWh</span>
                </td>
                <td className="is-num">
                  <ScrambleNum value={health.totalExpectedPoaTempKwh.toFixed(1)} />
                  <span className="pv-spec-unit">kWh</span>
                </td>
                <td className={`is-num pv-health-pr-cell ${prToneClass(arrayPrStatus)}`}>
                  <ScrambleNum value={formatPct(health.arrayPrPct)} />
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
              <ScrambleNum value={formatPct(ratioVal)} />
            </span>
            {health.pv1VsPv3.deltaPct !== null && (
              <span className="pv-health-pair-delta">
                <ScrambleNum
                  value={`${health.pv1VsPv3.deltaPct >= 0 ? "+" : ""}${health.pv1VsPv3.deltaPct.toFixed(1)}%`}
                />{" "}
                vs matched
              </span>
            )}
          </div>

          <div className="pv-health-pair-labels">
            <span className="pv-health-pair-key">PV1</span>
            <span className="pv-health-pair-key">PV3</span>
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
              <span className="pv-health-gauge-lbl is-0">90%</span>
              <span className="pv-health-gauge-lbl is-25">95%</span>
              <span className="pv-health-gauge-lbl is-50">100%</span>
              <span className="pv-health-gauge-lbl is-75">105%</span>
              <span className="pv-health-gauge-lbl is-100">110%</span>
            </div>
          </div>

          <div className="pv-health-pair-values">
            <span className="pv-health-pair-num">
              <ScrambleNum value={health.pv1VsPv3.pv1SpecificYield.toFixed(1)} />
              <span className="pv-unit-tight">kWh/kWp</span>
            </span>
            <span className="pv-health-pair-num">
              <ScrambleNum value={health.pv1VsPv3.pv3SpecificYield.toFixed(1)} />
              <span className="pv-unit-tight">kWh/kWp</span>
            </span>
          </div>
        </div>
      </div>

      <SiteHelpModal
        activeTerm={activeHelpTerm}
        validDays={health.measuredValidDays}
      />
    </div>
  );
}

function WarrantyXAxisTick({
  x = 0,
  y = 0,
  payload,
}: {
  x?: number;
  y?: number;
  payload?: { value?: number };
}) {
  const calYr = Number(payload?.value ?? 2026);
  const yrNum = calYr - 2026 + 1;
  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={0}
        y={0}
        dy={10}
        textAnchor="middle"
        fill={CSS_VAR.textMuted}
        fontSize={9.5}
        fontFamily="JetBrains Mono"
      >
        {calYr}
      </text>
      <text
        x={0}
        y={0}
        dy={21}
        textAnchor="middle"
        fill={CSS_VAR.textMuted}
        fontSize={8.5}
        fontFamily="JetBrains Mono"
      >
        Y{yrNum}
      </text>
    </g>
  );
}

export function WarrantyCurveView({ data }: { data: PvHealthPayload | null }) {
  const activeHelpTerm = useActiveSiteHelpTerm();
  const health = data ?? buildFallbackHealthPayload();

  const curveData: WarrantyYearPoint[] = health.warrantyCurve.map((pt) => ({
    ...pt,
    simulatedPacePct:
      pt.simulatedPacePct ?? (pt.isCurrentYear ? health.canataroPacePct : null),
  }));

  // 30年保証カーブのY軸は基本 85〜105% とし、範囲外データがある年のみ拡張する
  let minY = 85;
  let maxY = 105;
  for (const pt of curveData) {
    for (const val of [pt.measuredRetentionPct, pt.simulatedPacePct]) {
      if (val === null) continue;
      if (val < minY) minY = Math.max(50, Math.floor(val / 5) * 5);
      if (val > maxY) maxY = Math.ceil(val / 5) * 5;
    }
  }

  const renderPointDot = (
    keyPrefix: string,
    getValue: (pt: WarrantyYearPoint) => number | null,
    getColor: (pt: WarrantyYearPoint) => string,
  ) => {
    return (dotProps: {
      cx?: number;
      cy?: number;
      payload?: WarrantyYearPoint;
      index?: number;
    }) => {
      const pt = dotProps.payload;
      if (
        !pt ||
        getValue(pt) === null ||
        dotProps.cx === undefined ||
        dotProps.cy === undefined
      ) {
        return <g key={`empty-${keyPrefix}-${dotProps.index ?? 0}`} />;
      }
      return (
        <circle
          key={`${keyPrefix}-dot-${pt.year}`}
          cx={dotProps.cx}
          cy={dotProps.cy}
          r={4.5}
          fill={getColor(pt)}
          stroke={CSS_VAR.bgCard}
          strokeWidth={1.5}
        />
      );
    };
  };

  return (
    <div className="summary-subpage pv-warranty-curve-subpage">
      <section
        className="summary-graph-block"
        aria-label="30-Year Output Warranty Curve"
      >
        <div className="summary-subpage-head">
          <span className="summary-subpage-title pv-health-outer-title">
            <span>30-YEAR OUTPUT WARRANTY CURVE</span>
            <SiteHelpButton term="WARRANTY_CURVE" activeTerm={activeHelpTerm} />
          </span>
        </div>

        <div className="sim-chart-box pv-health-chart-box">
          <div className="pv-health-chart-legend pv-warranty-legend-bar">
            <span className="pv-health-leg-item">
              <span className="pv-health-leg-line" />
              <span>GUARANTEE FLOOR</span>
              <SiteHelpButton term="GUARANTEE_FLOOR" activeTerm={activeHelpTerm} />
            </span>
            <span className="pv-health-leg-item">
              <span className="pv-health-leg-dot" />
              <span>PV RETENTION</span>
              <SiteHelpButton term="PV_RETENTION" activeTerm={activeHelpTerm} />
            </span>
            <span className="pv-health-leg-item">
              <span className="pv-health-leg-dot is-pace" />
              <span>SIMULATED PACE</span>
              <SiteHelpButton term="SIMULATED_PACE" activeTerm={activeHelpTerm} />
            </span>
          </div>

          <div className="pv-health-chart-inner">
            <ResponsiveContainer width="100%" height={164}>
              <ComposedChart
                data={curveData}
                margin={{ top: 8, right: 16, left: -14, bottom: 2 }}
              >
                <defs>
                  <linearGradient id="warrantyFloorFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CSS_VAR.solar} stopOpacity={0.22} />
                    <stop offset="100%" stopColor={CSS_VAR.solar} stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  stroke={CSS_VAR.borderSubtle}
                  strokeDasharray="3 3"
                  vertical={false}
                />
                <XAxis
                  dataKey="calendarYear"
                  ticks={[2026, 2030, 2035, 2040, 2045, 2050, 2055]}
                  interval={0}
                  height={32}
                  tick={<WarrantyXAxisTick />}
                  axisLine={{ stroke: CSS_VAR.borderDefault }}
                  tickLine={false}
                />
                <YAxis
                  domain={[minY, maxY]}
                  ticks={minY === 85 && maxY === 105 ? [85, 90, 95, 100, 105] : undefined}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fill: CSS_VAR.textMuted, fontSize: 10, fontFamily: "JetBrains Mono" }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  content={<WarrantyCurveTooltip />}
                  cursor={{ stroke: CSS_VAR.borderStrong, strokeDasharray: "3 3" }}
                />
                <ReferenceLine
                  y={87.4}
                  stroke={CSS_VAR.borderStrong}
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
                  stroke={CSS_VAR.solar}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, fill: CSS_VAR.solar, stroke: CSS_VAR.bgCard, strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="measuredRetentionPct"
                  stroke={CSS_VAR.statusInfo}
                  strokeWidth={2}
                  connectNulls={false}
                  dot={renderPointDot(
                    "meas",
                    (pt) => pt.measuredRetentionPct,
                    (pt) => (pt.belowFloor ? CSS_VAR.statusDanger : CSS_VAR.statusInfo),
                  )}
                  activeDot={{ r: 5.5, fill: CSS_VAR.statusInfo, stroke: CSS_VAR.bgCard, strokeWidth: 1.5 }}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="simulatedPacePct"
                  stroke={CSS_VAR.statusPoa}
                  strokeWidth={2}
                  connectNulls={false}
                  dot={renderPointDot(
                    "pace",
                    (pt) => pt.simulatedPacePct,
                    () => CSS_VAR.statusPoa,
                  )}
                  activeDot={{ r: 5.5, fill: CSS_VAR.statusPoa, stroke: CSS_VAR.bgCard, strokeWidth: 1.5 }}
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
