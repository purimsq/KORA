import { useEffect, useRef, useState } from "react";

export interface VisualViewportMetrics {
  height: number;
  offsetTop: number;
  keyboardHeight: number;
  keyboardOpen: boolean;
}

export function useVisualViewportMetrics(enabled = true): VisualViewportMetrics {
  const readMetrics = (): VisualViewportMetrics => {
    if (typeof window === "undefined") {
      return { height: 800, offsetTop: 0, keyboardHeight: 0, keyboardOpen: false };
    }
    const vv = window.visualViewport;
    const height = vv ? Math.round(vv.height) : window.innerHeight;
    const offsetTop = vv ? Math.round(vv.offsetTop) : 0;
    const scale = vv?.scale ?? 1;
    const keyboardHeight =
      vv && scale < 1.05 ? Math.max(0, Math.round(window.innerHeight - vv.height)) : 0;
    return {
      height,
      offsetTop,
      keyboardHeight,
      keyboardOpen: keyboardHeight > 110,
    };
  };

  const [metrics, setMetrics] = useState<VisualViewportMetrics>(readMetrics);

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const sync = () => {
      const next = readMetrics();
      setMetrics((prev) =>
        prev.height === next.height &&
        prev.offsetTop === next.offsetTop &&
        prev.keyboardHeight === next.keyboardHeight &&
        prev.keyboardOpen === next.keyboardOpen
          ? prev
          : next
      );
    };

    sync();
    const vv = window.visualViewport;
    vv?.addEventListener("resize", sync);
    vv?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    window.addEventListener("scroll", sync, { passive: true });
    return () => {
      vv?.removeEventListener("resize", sync);
      vv?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("scroll", sync);
    };
  }, [enabled]);

  return metrics;
}

// LIFO hardware Back-button / mobile swipe-back stack across drawers, sheets, and modals
interface BackLayer {
  id: string;
  onClose: () => void;
  pushed: boolean;
  originHref: string;
}

const backStack: BackLayer[] = [];
const poppedIds = new Set<string>();
const consumedIds = new Set<string>();
let pushedCount = 0;
let pendingProgrammaticPops = 0;
let syncQueued = false;

function currentHrefKey() {
  return typeof window === "undefined"
    ? ""
    : `${window.location.pathname}${window.location.search}`;
}

export function navigateOverBackLayers(navigateFn: (replace: boolean) => void) {
  if (typeof window === "undefined") {
    navigateFn(false);
    return;
  }
  const hasPushed = backStack.some((l) => l.pushed);
  for (const layer of backStack) {
    consumedIds.add(layer.id);
  }
  if (hasPushed && pushedCount > 0) {
    pushedCount = Math.max(0, pushedCount - 1);
    navigateFn(true);
    return;
  }
  navigateFn(false);
}

function scheduleHistorySync() {
  if (syncQueued || typeof window === "undefined") return;
  syncQueued = true;
  queueMicrotask(() => {
    syncQueued = false;
    const activePushed = backStack.filter((l) => l.pushed).length;
    if (pushedCount > activePushed) {
      const delta = pushedCount - activePushed;
      pushedCount = activePushed;
      pendingProgrammaticPops += 1;
      window.history.go(-delta);
    }
  });
}

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (pendingProgrammaticPops > 0) {
      pendingProgrammaticPops--;
      return;
    }
    const top = backStack[backStack.length - 1];
    if (!top) return;
    backStack.pop();
    if (top.pushed) {
      pushedCount = Math.max(0, pushedCount - 1);
    }
    poppedIds.add(top.id);
    top.onClose();
  });
}

export function useBackCloseLayer(isOpen: boolean, onClose: () => void, layerId: string) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen || typeof window === "undefined") return;

    poppedIds.delete(layerId);
    consumedIds.delete(layerId);
    const originHref = currentHrefKey();
    const entry: BackLayer = {
      id: layerId,
      onClose: () => onCloseRef.current(),
      pushed: true,
      originHref,
    };
    backStack.push(entry);
    pushedCount += 1;
    window.history.pushState(
      { ...(window.history.state || {}), __koraLayer: layerId },
      "",
      window.location.href
    );

    return () => {
      const idx = backStack.findIndex((item) => item === entry);
      if (idx !== -1) {
        backStack.splice(idx, 1);
      }
      if (poppedIds.has(layerId)) {
        poppedIds.delete(layerId);
        return;
      }
      if (consumedIds.has(layerId) || currentHrefKey() !== originHref) {
        consumedIds.delete(layerId);
        pushedCount = backStack.filter((l) => l.pushed).length;
        return;
      }
      scheduleHistorySync();
    };
  }, [isOpen, layerId]);
}

export interface SwipeGestureOptions {
  direction: "down" | "left" | "right" | "horizontal";
  threshold?: number;
  onDismiss?: () => void;
  onSwipeLeft?: () => void;
  onSwipeRight?: () => void;
}

/**
 * Lightweight directional touch swipe handlers for bottom sheets, drawers, and cards.
 * Skips vertical/horizontal triggers when an inner scrollable container still has room to scroll.
 */
export function useSwipeGesture(opts: SwipeGestureOptions) {
  const startRef = useRef<{ x: number; y: number; scrollTop: number; target: EventTarget | null } | null>(null);
  const threshold = opts.threshold ?? 56;

  const hasScrollableX = (el: EventTarget | null): boolean => {
    let cur = el instanceof HTMLElement ? el : null;
    while (cur && cur !== document.body) {
      if (cur.scrollWidth > cur.clientWidth + 4) {
        const style = window.getComputedStyle(cur);
        if (style.overflowX === "auto" || style.overflowX === "scroll") {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const hasScrolledDownY = (el: EventTarget | null): boolean => {
    let cur = el instanceof HTMLElement ? el : null;
    while (cur && cur !== document.body) {
      if (cur.scrollTop > 4) return true;
      cur = cur.parentElement;
    }
    return false;
  };

  return {
    onTouchStart: (e: React.TouchEvent) => {
      if (e.touches.length !== 1) {
        startRef.current = null;
        return;
      }
      const touch = e.touches[0];
      startRef.current = {
        x: touch.clientX,
        y: touch.clientY,
        scrollTop: (e.currentTarget as HTMLElement)?.scrollTop || 0,
        target: e.target,
      };
    },
    onTouchEnd: (e: React.TouchEvent) => {
      const start = startRef.current;
      startRef.current = null;
      if (!start || e.changedTouches.length !== 1) return;
      const touch = e.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;

      if (opts.direction === "down") {
        if (
          dy > threshold &&
          dy > Math.abs(dx) * 1.3 &&
          start.scrollTop <= 4 &&
          !hasScrolledDownY(start.target)
        ) {
          opts.onDismiss?.();
        }
      } else if (opts.direction === "left") {
        if (dx < -threshold && Math.abs(dx) > Math.abs(dy) * 1.35 && !hasScrollableX(start.target)) {
          opts.onDismiss?.();
        }
      } else if (opts.direction === "right") {
        if (dx > threshold && Math.abs(dx) > Math.abs(dy) * 1.35 && !hasScrollableX(start.target)) {
          opts.onDismiss?.();
        }
      } else if (opts.direction === "horizontal") {
        if (Math.abs(dx) > threshold && Math.abs(dx) > Math.abs(dy) * 1.5 && !hasScrollableX(start.target)) {
          if (dx < 0) opts.onSwipeLeft?.();
          else opts.onSwipeRight?.();
        }
      }
    },
  };
}

