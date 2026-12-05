import React from "react";

/** デフォルトのランダム数字アニメーション時間 (ms: 0.5秒) */
export const SCRAMBLE_DURATION_MS = 500;
/** フレーム間隔: 0ms で requestAnimationFrame のネイティブFPS (60〜120fps) に追従 */
const SCRAMBLE_STEP_MS = 0;

interface ActiveJob {
  target: string;
  startAt: number;
  durationMs: number;
  onFrame: (text: string) => void;
}

type WaveSubscriber = (waveId: number, startAt: number, durationMs: number) => void;

let currentWaveId = 0;
let currentWaveStartAt = 0;
let currentWaveDurationMs = SCRAMBLE_DURATION_MS;
let rafId: number | null = null;
let lastFrameRenderAt = 0;

const activeJobs = new Set<ActiveJob>();
const domJobs = new Set<ActiveJob>();
const waveSubscribers = new Set<WaveSubscriber>();

function hasAsciiDigit(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 48 && code <= 57) return true;
  }
  return false;
}

function escapeHtmlAttr(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 確定文字列に含まれる ASCII 数字 ('0'..'9') のみを同桁数のままランダム化する。
 * 小数点・カンマ・符号・コロン・単位記号などは維持し、最大桁数・文字数を絶対に超えない。
 */
export function computeScrambledText(
  target: string,
  elapsedMs: number,
  durationMs = SCRAMBLE_DURATION_MS,
): string {
  if (!target || typeof window === "undefined" || !hasAsciiDigit(target)) {
    return target;
  }
  if (durationMs <= 0 || elapsedMs >= durationMs) {
    return target;
  }

  let totalDigits = 0;
  for (let i = 0; i < target.length; i++) {
    const code = target.charCodeAt(i);
    if (code >= 48 && code <= 57) totalDigits++;
  }
  if (totalDigits === 0) return target;

  const progress = Math.max(0, Math.min(1, elapsedMs / durationMs));
  let out = "";
  let digitPos = 0;
  for (let i = 0; i < target.length; i++) {
    const code = target.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      digitPos++;
      // 終盤約48%で左から順に確定値へ収束 (1桁は80%で確定)
      const lockAt =
        totalDigits === 1 ? 0.8 : 0.52 + (0.48 * digitPos) / totalDigits;
      if (progress >= lockAt) {
        out += target[i];
      } else {
        out += String(Math.floor(Math.random() * 10));
      }
    } else {
      out += target[i];
    }
  }
  return out;
}

function stopRafIfIdle(): void {
  if (activeJobs.size === 0 && rafId !== null && typeof window !== "undefined") {
    window.cancelAnimationFrame(rafId);
    rafId = null;
  }
}

function stepAllJobs(now: number): void {
  const canScrambleStep =
    SCRAMBLE_STEP_MS <= 0 ||
    lastFrameRenderAt === 0 ||
    now - lastFrameRenderAt >= SCRAMBLE_STEP_MS;
  let stepped = false;

  for (const job of Array.from(activeJobs)) {
    const elapsed = Math.max(0, now - job.startAt);
    if (elapsed >= job.durationMs) {
      job.onFrame(job.target);
      activeJobs.delete(job);
      domJobs.delete(job);
      continue;
    }
    if (canScrambleStep) {
      job.onFrame(computeScrambledText(job.target, elapsed, job.durationMs));
      stepped = true;
    }
  }

  if (stepped) {
    lastFrameRenderAt = now;
  }
}

function rafTick(): void {
  rafId = null;
  const now = performance.now();
  stepAllJobs(now);
  if (activeJobs.size > 0 && typeof window !== "undefined") {
    rafId = window.requestAnimationFrame(rafTick);
  }
}

function ensureRafLoop(): void {
  if (typeof window === "undefined" || activeJobs.size === 0) return;
  if (rafId === null) {
    rafId = window.requestAnimationFrame(rafTick);
  }
}

export function getCurrentScrambleWave(): {
  waveId: number;
  startAt: number;
  durationMs: number;
} {
  return {
    waveId: currentWaveId,
    startAt: currentWaveStartAt,
    durationMs: currentWaveDurationMs,
  };
}

/**
 * ページ読込直後・データ更新(自動更新含む)の開始時に呼び出し、全体アニメーション波の時刻とIDを発行する
 */
export function beginScrambleWave(durationMs = SCRAMBLE_DURATION_MS): void {
  if (typeof window === "undefined") return;
  currentWaveId += 1;
  currentWaveStartAt = performance.now();
  currentWaveDurationMs = durationMs;
}

/**
 * 最新の DOM ([data-rand-target]) とマウント済み React 要素を現在の波へ同期してアニメーションを開始する
 */
export function commitScrambleWave(): void {
  if (typeof window === "undefined") return;
  if (currentWaveId === 0) {
    beginScrambleWave();
  }

  for (const oldDomJob of domJobs) {
    activeJobs.delete(oldDomJob);
  }
  domJobs.clear();

  const nodes = document.querySelectorAll<Element>("[data-rand-target]");
  nodes.forEach((node) => {
    const target = node.getAttribute("data-rand-target") ?? "";
    if (!hasAsciiDigit(target)) return;
    const job: ActiveJob = {
      target,
      startAt: currentWaveStartAt,
      durationMs: currentWaveDurationMs,
      onFrame: (text: string) => {
        if (!node.isConnected) {
          activeJobs.delete(job);
          domJobs.delete(job);
          return;
        }
        if (node.textContent !== text) {
          node.textContent = text;
        }
      },
    };
    domJobs.add(job);
    activeJobs.add(job);
  });

  for (const subscriber of waveSubscribers) {
    subscriber(currentWaveId, currentWaveStartAt, currentWaveDurationMs);
  }

  lastFrameRenderAt = 0;
  stepAllJobs(performance.now());
  stopRafIfIdle();
  ensureRafLoop();
}

/**
 * 通常の HTML テンプレート内にランダム数字 span を埋め込むヘルパー
 */
export function animNumHtml(finalText: string, extraClass = ""): string {
  const safeClass = extraClass ? `rand-num ${extraClass}` : "rand-num";
  if (!hasAsciiDigit(finalText)) {
    return `<span class="${safeClass}">${escapeHtmlAttr(finalText)}</span>`;
  }
  const initial =
    typeof window !== "undefined" && currentWaveId > 0
      ? computeScrambledText(
          finalText,
          Math.max(0, performance.now() - currentWaveStartAt),
          currentWaveDurationMs,
        )
      : finalText;
  return `<span class="${safeClass}" data-rand-target="${escapeHtmlAttr(finalText)}">${escapeHtmlAttr(initial)}</span>`;
}

/**
 * SVG <text> やテキスト専用要素へ data-rand-target と初期フレームを設定する
 */
export function setRandElementText(
  node: Element | null,
  finalText: string,
): void {
  if (!node) return;
  if (!hasAsciiDigit(finalText)) {
    node.removeAttribute("data-rand-target");
    node.textContent = finalText;
    return;
  }
  node.setAttribute("data-rand-target", finalText);
  const initial =
    typeof window !== "undefined" && currentWaveId > 0
      ? computeScrambledText(
          finalText,
          Math.max(0, performance.now() - currentWaveStartAt),
          currentWaveDurationMs,
        )
      : finalText;
  node.textContent = initial;
}

/**
 * サイト更新・自動更新の波および値変化時のみ数字をランダムアニメーション表示する React Hook。
 * ホバー・スクロール・ページ切替・テーマ変更などの無関係な再描画では再実行しない。
 */
export function useScrambleText(
  target: string,
  durationMs = SCRAMBLE_DURATION_MS,
): string {
  const [{ target: stateTarget, displayed }, setRenderState] = React.useState<{
    target: string;
    displayed: string;
  }>(() => {
    if (typeof window === "undefined" || !hasAsciiDigit(target)) {
      return { target, displayed: target };
    }
    const wave = getCurrentScrambleWave();
    if (wave.waveId > 0) {
      const elapsed = Math.max(0, performance.now() - wave.startAt);
      if (elapsed < durationMs) {
        return {
          target,
          displayed: computeScrambledText(target, elapsed, durationMs),
        };
      }
    }
    return { target, displayed: target };
  });

  const latestTargetRef = React.useRef(target);
  latestTargetRef.current = target;
  const startedWaveRef = React.useRef(0);
  const prevEffectTargetRef = React.useRef(target);
  const mountedRef = React.useRef(false);
  const jobRef = React.useRef<ActiveJob | null>(null);

  const startAnimation = React.useCallback(
    (nextTarget: string, startAt: number, durMs: number) => {
      if (typeof window === "undefined") return;
      if (!hasAsciiDigit(nextTarget)) {
        if (jobRef.current) {
          activeJobs.delete(jobRef.current);
          jobRef.current = null;
        }
        setRenderState((prev) =>
          prev.target === nextTarget && prev.displayed === nextTarget
            ? prev
            : { target: nextTarget, displayed: nextTarget },
        );
        return;
      }

      const job: ActiveJob = jobRef.current ?? {
        target: nextTarget,
        startAt,
        durationMs: durMs,
        onFrame: (text: string) => {
          const curTarget = latestTargetRef.current;
          setRenderState((prev) =>
            prev.target === curTarget && prev.displayed === text
              ? prev
              : { target: curTarget, displayed: text },
          );
        },
      };
      job.target = nextTarget;
      job.startAt = startAt;
      job.durationMs = durMs;
      jobRef.current = job;
      activeJobs.add(job);
      lastFrameRenderAt = 0;
      const elapsed = Math.max(0, performance.now() - startAt);
      const immediate = computeScrambledText(nextTarget, elapsed, durMs);
      setRenderState((prev) =>
        prev.target === nextTarget && prev.displayed === immediate
          ? prev
          : { target: nextTarget, displayed: immediate },
      );
      ensureRafLoop();
    },
    [],
  );

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const onWave: WaveSubscriber = (nextWaveId, nextStartAt) => {
      startedWaveRef.current = nextWaveId;
      startAnimation(latestTargetRef.current, nextStartAt, durationMs);
    };
    waveSubscribers.add(onWave);
    return () => {
      waveSubscribers.delete(onWave);
      mountedRef.current = false;
      if (jobRef.current) {
        activeJobs.delete(jobRef.current);
        jobRef.current = null;
      }
      stopRafIfIdle();
    };
  }, [durationMs, startAnimation]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const wave = getCurrentScrambleWave();
    const elapsedWave =
      wave.waveId > 0 ? Math.max(0, performance.now() - wave.startAt) : Infinity;

    if (!mountedRef.current) {
      mountedRef.current = true;
      prevEffectTargetRef.current = target;
      if (wave.waveId > 0 && elapsedWave < durationMs && hasAsciiDigit(target)) {
        startedWaveRef.current = wave.waveId;
        startAnimation(target, wave.startAt, durationMs);
      } else {
        setRenderState((prev) =>
          prev.target === target && prev.displayed === target
            ? prev
            : { target, displayed: target },
        );
      }
      return;
    }

    if (target !== prevEffectTargetRef.current) {
      prevEffectTargetRef.current = target;
      if (wave.waveId !== startedWaveRef.current && elapsedWave < durationMs) {
        startedWaveRef.current = wave.waveId;
        startAnimation(target, wave.startAt, durationMs);
      } else {
        const startAt =
          wave.waveId > 0 && elapsedWave < 300 ? wave.startAt : performance.now();
        startAnimation(target, startAt, durationMs);
      }
    }
  }, [target, durationMs, startAnimation]);

  if (typeof window === "undefined" || !hasAsciiDigit(target)) {
    return target;
  }
  if (target !== stateTarget) {
    const wave = getCurrentScrambleWave();
    const elapsed =
      wave.waveId > 0 ? Math.max(0, performance.now() - wave.startAt) : 0;
    return computeScrambledText(
      target,
      elapsed < durationMs ? elapsed : 0,
      durationMs,
    );
  }
  return displayed;
}

/** SVG <text> / <tspan> や素テキスト内で使えるランダム数値アニメーションコンポーネント */
export function ScrambleText({
  text,
  durationMs = SCRAMBLE_DURATION_MS,
}: {
  text: string;
  durationMs?: number;
}) {
  const displayed = useScrambleText(text, durationMs);
  return <>{displayed}</>;
}

/** tabular-nums を保証する HTML インライン用ランダム数値アニメーションコンポーネント */
export function ScrambleNum({
  value,
  className,
  durationMs = SCRAMBLE_DURATION_MS,
}: {
  value: string;
  className?: string;
  durationMs?: number;
}) {
  const displayed = useScrambleText(value, durationMs);
  return (
    <span className={className ? `rand-num ${className}` : "rand-num"}>
      {displayed}
    </span>
  );
}
