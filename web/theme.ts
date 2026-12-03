/**
 * アプリ全体の正規化カラーシステム定義
 * - CSS カスタムプロパティ (`:root` in style.css) と JS/TS ロジック側の色を統一管理する
 * - SOLAR / USE / BUY / SELL / BATTERY / PV1〜4 および 3D 季節軌道色はそのまま維持する
 * - 将来のライトモード対応時は `[data-theme="light"]` の CSS 変数を切り替えるだけで連動する
 */

export type RGB = [number, number, number];

/** DOM/SVG 属性に直接渡せる CSS 変数参照 */
export const CSS_VAR = {
  // 背景・サーフェス (5段階)
  bgPage: "var(--bg-page)",
  bgShell: "var(--bg-shell)",
  bgCard: "var(--bg-card)",
  bgSurface: "var(--bg-surface)",
  bgElevated: "var(--bg-elevated)",

  // ボーダー・線・グリッド (3段階)
  borderSubtle: "var(--border-subtle)",
  borderDefault: "var(--border-default)",
  borderStrong: "var(--border-strong)",

  // テキスト・前景色 (4段階)
  textStrong: "var(--text-strong)",
  textPrimary: "var(--text-primary)",
  textSecondary: "var(--text-secondary)",
  textMuted: "var(--text-muted)",

  // ステータス・チャート補助 (4系統 + 正常色は --color-use と統一)
  statusOk: "var(--status-ok)",
  statusWarn: "var(--status-warn)",
  statusDanger: "var(--status-danger)",
  statusInfo: "var(--status-info)",
  statusPoa: "var(--status-poa)",

  // Energy Flow 5大カテゴリ (現行色厳密維持)
  solar: "var(--color-solar)",
  solarStroke: "var(--color-solar-stroke)",
  solarSub: "var(--color-solar-sub)",
  solarBg: "var(--color-solar-bg)",
  solarSoft: "var(--color-solar-soft)",

  use: "var(--color-use)",
  useStroke: "var(--color-use-stroke)",
  useSub: "var(--color-use-sub)",
  useBg: "var(--color-use-bg)",

  buy: "var(--color-buy)",
  buyStroke: "var(--color-buy-stroke)",
  buySub: "var(--color-buy-sub)",
  buyBg: "var(--color-buy-bg)",

  sell: "var(--color-sell)",
  sellStroke: "var(--color-sell-stroke)",
  sellSub: "var(--color-sell-sub)",
  sellBg: "var(--color-sell-bg)",

  battery: "var(--color-battery)",
  batteryStroke: "var(--color-battery-stroke)",
  batterySub: "var(--color-battery-sub)",
  batteryBg: "var(--color-battery-bg)",
  batteryFill1: "var(--color-battery-fill-1)",
  batteryFill2: "var(--color-battery-fill-2)",
  batteryTrack: "var(--color-battery-track)",
  batteryIdle: "var(--color-battery-idle)",

  // PV1〜4 (現行色厳密維持 + ライトモード文字視認用テキスト変数)
  pv1: "var(--color-pv1)",
  pv2: "var(--color-pv2)",
  pv3: "var(--color-pv3)",
  pv4: "var(--color-pv4)",
  pv1Text: "var(--color-pv1-text)",
  pv2Text: "var(--color-pv2-text)",
  pv3Text: "var(--color-pv3-text)",
  pv4Text: "var(--color-pv4-text)",

  // 方位リング (PV1〜4対向外周リング)
  dirWestStroke: "var(--color-dir-west-stroke)",
  dirWestText: "var(--color-dir-west-text)",
  dirWestFill: "var(--color-dir-west-fill)",
  dirNorthStroke: "var(--color-dir-north-stroke)",
  dirNorthText: "var(--color-dir-north-text)",
  dirNorthFill: "var(--color-dir-north-fill)",
  dirSouthStroke: "var(--color-dir-south-stroke)",
  dirSouthText: "var(--color-dir-south-text)",
  dirSouthFill: "var(--color-dir-south-fill)",
  dirEastStroke: "var(--color-dir-east-stroke)",
  dirEastText: "var(--color-dir-east-text)",
  dirEastFill: "var(--color-dir-east-fill)",
} as const;

/** PV1〜4 正規化 sRGB / Hex 定義 (3D屋根 glTF と 2D チャートで共通) */
export const PV_HEX_COLORS: Record<1 | 2 | 3 | 4, string> = {
  1: "#ff7a18",
  2: "#ff3ca6",
  3: "#9eff14",
  4: "#00e5ff",
};

export const PV_RGB_COLORS: Record<1 | 2 | 3 | 4, RGB> = {
  1: [255 / 255, 122 / 255, 24 / 255], // #ff7a18
  2: [255 / 255, 60 / 255, 166 / 255], // #ff3ca6
  3: [158 / 255, 255 / 255, 20 / 255], // #9eff14
  4: [0 / 255, 229 / 255, 255 / 255], // #00e5ff
};

/** 太陽軌道 3D モデル・凡例 共通の季節軌道色 */
export const ORBIT_SEASON_RGB: Record<"summer" | "equinox" | "winter" | "today", RGB> = {
  summer: [229 / 255, 52 / 255, 61 / 255], // #e5343d
  equinox: [166 / 255, 60 / 255, 200 / 255], // #a63cc8
  winter: [38 / 255, 93 / 255, 224 / 255], // #265de0
  today: [251 / 255, 221 / 255, 132 / 255], // #fbdd84
};

/** 3D シーン用ベースニュートラル色 (--bg-shell / --bg-card / --bg-elevated 準拠) */
export const SCENE_SURFACE_RGB = {
  roofSurface: [15 / 255, 16 / 255, 18 / 255] as RGB, // #0f1012 (--bg-shell)
  roofTrim: [24 / 255, 25 / 255, 29 / 255] as RGB, // #18191d (--bg-card)
  roofRidge: [36 / 255, 38 / 255, 44 / 255] as RGB, // #24262c (--bg-elevated)
};

/** CSS カスタムプロパティの実測 hex / rgb をブラウザ上で取得 (未定義やSSR時はフォールバック) */
export function resolveCssColor(varName: string, fallback: string): string {
  if (typeof document === "undefined" || typeof getComputedStyle === "undefined") {
    return fallback;
  }
  const val = getComputedStyle(document.documentElement)
    .getPropertyValue(varName)
    .trim();
  return val || fallback;
}

export type ThemeMode = "dark" | "light";
export const THEME_STORAGE_KEY = "solar_theme";
export const THEME_CHANGE_EVENT = "solar-theme-change";

export function getActiveTheme(): ThemeMode {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function applyTheme(theme: ThemeMode, persist = true): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) {
    meta.content = theme === "light" ? "#eef0f2" : "#2b2c32";
  }
  if (persist) {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ストレージ制限環境では無視
    }
  }
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: theme }));
}

