export interface LoopSnapPagerOptions {
  pager: HTMLElement;
  onPageChange?: (pageIndex: number) => void;
}

export interface SnapPagerController {
  goToPage: (pageIndex: number) => void;
  getCurrentPage: () => number;
  destroy: () => void;
}

function buildCenteredOrder(centerPage: number, count: number): number[] {
  const order = [(centerPage - 1 + count) % count, centerPage];
  for (let offset = 1; offset < count - 1; offset++) {
    order.push((centerPage + offset) % count);
  }
  return order;
}

function isCanonicalOrder(order: number[]): boolean {
  for (let i = 0; i < order.length; i++) {
    if (order[i] !== i) return false;
  }
  return true;
}

function hasScrollableXAncestor(target: EventTarget | null, boundary: HTMLElement): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== boundary) {
    if (el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 2) {
      const style = window.getComputedStyle(el);
      if (style.overflowX === "auto" || style.overflowX === "scroll") {
        return true;
      }
    }
    el = el.parentElement;
  }
  return false;
}

function isIgnoredTarget(target: EventTarget | null, pager: HTMLElement): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("model-viewer")) return true;
  return hasScrollableXAncestor(target, pager);
}

/**
 * 横スクロールスナップ要素に双方向ループ遷移 (末尾↔先頭) を付与する。
 * DOM要素を複製せず CSS Flexbox の order と scrollLeft 再配置で制御するため、
 * 子要素内の 3Dビューワ・React ルート・SVG ID の一意性を損なわない。
 */
export function attachLoopSnapPager({
  pager,
  onPageChange,
}: LoopSnapPagerOptions): SnapPagerController {
  const pages = Array.from(pager.children).filter(
    (el): el is HTMLElement => el instanceof HTMLElement,
  );
  const count = pages.length;

  if (count <= 1) {
    pager.dataset.activePage = "0";
    onPageChange?.(0);
    return {
      goToPage: () => {},
      getCurrentPage: () => 0,
      destroy: () => {},
    };
  }

  let currentPage = 0;
  let slotOrder = Array.from({ length: count }, (_, i) => i);
  let isTouching = false;
  let touchIgnored = false;
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  let startScrollLeft = 0;
  let settleTimer: number | null = null;
  let wrapRafId: number | null = null;
  let programmaticTargetPage: number | null = null;
  let wheelCooldownUntil = 0;
  let lastNativeScrollAt = 0;

  const syncPageUI = (pageIdx: number) => {
    pager.dataset.activePage = String(pageIdx);
    onPageChange?.(pageIdx);
  };

  const applyOrderAndScroll = (
    newOrder: number[],
    targetSlot: number,
    cancelMomentum = false,
  ) => {
    slotOrder = newOrder;
    for (let slot = 0; slot < count; slot++) {
      pages[newOrder[slot]].style.order = String(slot);
    }
    const w = pager.clientWidth;
    if (w <= 0) return;

    pager.style.scrollSnapType = "none";
    pager.style.scrollBehavior = "auto";
    if (cancelMomentum) {
      pager.style.overflowX = "hidden";
    }
    pager.scrollLeft = targetSlot * w;
    void pager.offsetWidth;
    if (cancelMomentum) {
      pager.style.overflowX = "";
    }
    pager.style.scrollSnapType = "";
    pager.style.scrollBehavior = "";
  };

  const recenterIfNeeded = () => {
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
      settleTimer = null;
    }
    const w = pager.clientWidth;
    if (w <= 0 || isTouching) return;

    const slot = Math.max(
      0,
      Math.min(count - 1, Math.round(pager.scrollLeft / w)),
    );
    if (Math.abs(pager.scrollLeft - slot * w) > 2) {
      scheduleSettle(90);
      return;
    }

    programmaticTargetPage = null;
    const settledPage = slotOrder[slot];
    if (settledPage !== currentPage) {
      currentPage = settledPage;
      syncPageUI(settledPage);
    }

    if (count >= 3) {
      if (slot !== 1) {
        applyOrderAndScroll(buildCenteredOrder(settledPage, count), 1);
      }
    } else if (!isCanonicalOrder(slotOrder)) {
      applyOrderAndScroll([0, 1], settledPage);
    }
  };

  const scheduleSettle = (delayMs = 95) => {
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
    }
    settleTimer = window.setTimeout(() => {
      settleTimer = null;
      recenterIfNeeded();
    }, delayMs);
  };

  const triggerTwoPageWrap = (dir: 1 | -1) => {
    const w = pager.clientWidth;
    if (w <= 0) return;
    if (wrapRafId !== null) {
      window.cancelAnimationFrame(wrapRafId);
      wrapRafId = null;
    }

    const fromPage = currentPage;
    const targetPage = (fromPage + dir + count) % count;
    // dir === 1 (次へ: 2→1): 現在のページを左(0)、移動先を右(1)へ配置して左→右へ滑らかに送る
    // dir === -1 (前へ: 1→2): 移動先を左(0)、現在のページを右(1)へ配置して右→左へ戻す
    const wrappedOrder = dir === 1 ? [fromPage, targetPage] : [targetPage, fromPage];
    const startSlot = dir === 1 ? 0 : 1;
    const destSlot = dir === 1 ? 1 : 0;

    programmaticTargetPage = targetPage;
    currentPage = targetPage;
    syncPageUI(targetPage);
    applyOrderAndScroll(wrappedOrder, startSlot, true);

    wrapRafId = window.requestAnimationFrame(() => {
      wrapRafId = null;
      pager.scrollTo({
        left: destSlot * pager.clientWidth,
        behavior: "smooth",
      });
      scheduleSettle(420);
    });
  };

  const goToPage = (targetIndex: number) => {
    const targetPage = ((targetIndex % count) + count) % count;
    const w = pager.clientWidth;
    if (w <= 0) return;

    if (wrapRafId !== null) {
      window.cancelAnimationFrame(wrapRafId);
      wrapRafId = null;
    }
    if (!isTouching) {
      recenterIfNeeded();
    }

    const targetSlot = slotOrder.indexOf(targetPage);
    if (targetSlot === -1) return;

    programmaticTargetPage = targetPage;
    if (targetPage !== currentPage) {
      currentPage = targetPage;
      syncPageUI(targetPage);
    }
    pager.scrollTo({
      left: targetSlot * w,
      behavior: "smooth",
    });
    scheduleSettle(420);
  };

  const onScroll = () => {
    lastNativeScrollAt = Date.now();
    const w = pager.clientWidth;
    if (w <= 0) return;

    if (programmaticTargetPage === null) {
      const slot = Math.max(
        0,
        Math.min(count - 1, Math.round(pager.scrollLeft / w)),
      );
      const visiblePage = slotOrder[slot];
      if (visiblePage !== currentPage) {
        currentPage = visiblePage;
        syncPageUI(visiblePage);
      }
    }
    scheduleSettle(95);
  };

  const onScrollEnd = () => {
    recenterIfNeeded();
  };

  const onTouchStart = (ev: TouchEvent) => {
    if (ev.touches.length !== 1 || isIgnoredTarget(ev.target, pager)) {
      touchIgnored = true;
      return;
    }
    touchIgnored = false;
    isTouching = true;
    programmaticTargetPage = null;
    if (wrapRafId !== null) {
      window.cancelAnimationFrame(wrapRafId);
      wrapRafId = null;
    }
    if (settleTimer !== null) {
      window.clearTimeout(settleTimer);
      settleTimer = null;
    }
    const touch = ev.touches[0];
    startX = touch.clientX;
    startY = touch.clientY;
    startTime = Date.now();
    startScrollLeft = pager.scrollLeft;
  };

  const onTouchEnd = (ev: TouchEvent) => {
    if (!isTouching) return;
    isTouching = false;
    if (touchIgnored || ev.changedTouches.length === 0) return;

    const w = pager.clientWidth;
    if (w <= 0) return;

    const touch = ev.changedTouches[0];
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const dt = Date.now() - startTime;
    const isHorizSwipe =
      dt < 750 && Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy) * 1.15;

    if (isHorizSwipe) {
      if (count >= 3) {
        // 3ページ以上で連続スワイプ時に中央再配置が未完了だった場合の保護
        if (dx <= -28 && startScrollLeft >= (count - 1) * w - 4) {
          recenterIfNeeded();
          goToPage((currentPage + 1) % count);
          return;
        }
        if (dx >= 28 && startScrollLeft <= 4) {
          recenterIfNeeded();
          goToPage((currentPage - 1 + count) % count);
          return;
        }
      } else {
        // 2ページ構成の端でのループスワイプ
        if (dx <= -28 && startScrollLeft >= w - 4 && pager.scrollLeft >= w - 16) {
          triggerTwoPageWrap(1);
          return;
        }
        if (dx >= 28 && startScrollLeft <= 4 && pager.scrollLeft <= 16) {
          triggerTwoPageWrap(-1);
          return;
        }
      }
    }

    scheduleSettle(95);
  };

  const onTouchCancel = () => {
    isTouching = false;
    scheduleSettle(95);
  };

  const onWheel = (ev: WheelEvent) => {
    if (isIgnoredTarget(ev.target, pager)) return;
    const hDelta =
      Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)
        ? ev.deltaX
        : ev.shiftKey
          ? ev.deltaY
          : 0;
    if (Math.abs(hDelta) < 16) return;

    const now = Date.now();
    // 慣性スクロールの残りや遷移直後の多重発火を抑制する
    if (now < wheelCooldownUntil || now - lastNativeScrollAt < 260) return;

    const w = pager.clientWidth;
    if (w <= 0) return;

    if (count === 2) {
      if (hDelta > 0 && pager.scrollLeft >= w - 2) {
        wheelCooldownUntil = now + 550;
        triggerTwoPageWrap(1);
      } else if (hDelta < 0 && pager.scrollLeft <= 2) {
        wheelCooldownUntil = now + 550;
        triggerTwoPageWrap(-1);
      }
    } else if (count >= 3) {
      if (hDelta > 0 && pager.scrollLeft >= (count - 1) * w - 2) {
        wheelCooldownUntil = now + 450;
        recenterIfNeeded();
        goToPage((currentPage + 1) % count);
      } else if (hDelta < 0 && pager.scrollLeft <= 2) {
        wheelCooldownUntil = now + 450;
        recenterIfNeeded();
        goToPage((currentPage - 1 + count) % count);
      }
    }
  };

  // 初期化: 3ページ以上は常に中央スロット(1)に現在ページを据えて左右シームレス遷移を可能にする
  syncPageUI(0);
  if (count >= 3 && pager.clientWidth > 0) {
    applyOrderAndScroll(buildCenteredOrder(0, count), 1);
  }

  let needsInitialCenter = count >= 3 && pager.clientWidth === 0;
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(() => {
      const w = pager.clientWidth;
      if (w <= 0 || isTouching) return;
      if (needsInitialCenter) {
        needsInitialCenter = false;
        applyOrderAndScroll(buildCenteredOrder(currentPage, count), 1);
        return;
      }
      const activeSlot = slotOrder.indexOf(currentPage);
      if (activeSlot !== -1 && Math.abs(pager.scrollLeft - activeSlot * w) > 2) {
        applyOrderAndScroll(slotOrder, activeSlot);
      }
    });
    ro.observe(pager);
  }

  const onPageShow = () => {
    if (pager.clientWidth <= 0) return;
    if (count >= 3) {
      applyOrderAndScroll(buildCenteredOrder(currentPage, count), 1);
    } else {
      applyOrderAndScroll(slotOrder, slotOrder.indexOf(currentPage));
    }
  };

  pager.addEventListener("scroll", onScroll, { passive: true });
  pager.addEventListener("scrollend", onScrollEnd, { passive: true });
  pager.addEventListener("touchstart", onTouchStart, { passive: true });
  pager.addEventListener("touchend", onTouchEnd, { passive: true });
  pager.addEventListener("touchcancel", onTouchCancel, { passive: true });
  pager.addEventListener("wheel", onWheel, { passive: true });
  window.addEventListener("pageshow", onPageShow);

  return {
    goToPage,
    getCurrentPage: () => currentPage,
    destroy: () => {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (wrapRafId !== null) window.cancelAnimationFrame(wrapRafId);
      ro?.disconnect();
      pager.removeEventListener("scroll", onScroll);
      pager.removeEventListener("scrollend", onScrollEnd);
      pager.removeEventListener("touchstart", onTouchStart);
      pager.removeEventListener("touchend", onTouchEnd);
      pager.removeEventListener("touchcancel", onTouchCancel);
      pager.removeEventListener("wheel", onWheel);
      window.removeEventListener("pageshow", onPageShow);
    },
  };
}
