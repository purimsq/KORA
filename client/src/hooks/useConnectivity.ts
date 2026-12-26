import { useEffect, useState } from "react";

export type ClientConnectivityReason =
  | "ok"
  | "no-internet"
  | "captive-portal"
  | "browser-offline"
  | "server-unreachable";

export interface ConnectivitySnapshot {
  /** True only when real internet connectivity works (false even if Wi-Fi/data is active without internet). */
  internetOnline: boolean;
  /** Raw navigator.onLine flag from OS/browser. */
  browserOnline: boolean;
  /** True when local KORA Express backend (/api/connectivity) responds. */
  serverReachable: boolean;
  /** Connected to Wi-Fi/mobile data (navigator.onLine === true) but actual internet probe failed. */
  lieFi: boolean;
  reason: ClientConnectivityReason;
  checking: boolean;
  lastCheckedAt: number | null;
}

const ONLINE_POLL_MS = 30_000;
const OFFLINE_POLL_MS = 8_000;
const SOFT_CONFIRM_DELAY_MS = 2_800;
const BROWSER_OFFLINE_GRACE_MS = 1_500;
const REQUIRED_CONSECUTIVE_FAILS = 2;

let state: ConnectivitySnapshot = {
  internetOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  browserOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
  serverReachable: true,
  lieFi: false,
  reason: typeof navigator !== "undefined" && !navigator.onLine ? "browser-offline" : "ok",
  checking: false,
  lastCheckedAt: null,
};

const listeners = new Set<() => void>();
let inFlightCheck: Promise<boolean> | null = null;
let subscriberRefs = 0;
let pollTimer: number | null = null;
let softConfirmTimer: number | null = null;
let browserOfflineTimer: number | null = null;
let eventsAttached = false;
let consecutiveInternetFails = 0;
let consecutiveServerFails = 0;

function notify() {
  listeners.forEach((fn) => fn());
}

function clearSoftTimers() {
  if (softConfirmTimer !== null) {
    window.clearTimeout(softConfirmTimer);
    softConfirmTimer = null;
  }
}

function scheduleNextPoll() {
  if (typeof window === "undefined") return;
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (subscriberRefs <= 0) return;
  const interval = state.internetOnline && state.serverReachable ? ONLINE_POLL_MS : OFFLINE_POLL_MS;
  pollTimer = window.setTimeout(() => {
    if (document.visibilityState === "visible") {
      void recheckConnectivity(false);
    } else {
      scheduleNextPoll();
    }
  }, interval);
}

function updateState(patch: Partial<ConnectivitySnapshot>) {
  const prevOnline = state.internetOnline && state.serverReachable;
  state = { ...state, ...patch };
  state.lieFi = state.browserOnline && state.serverReachable && !state.internetOnline;
  notify();
  const nextOnline = state.internetOnline && state.serverReachable;
  if (prevOnline !== nextOnline) {
    scheduleNextPoll();
  }
}

function scheduleSoftConfirmation() {
  if (typeof window === "undefined" || softConfirmTimer !== null) return;
  softConfirmTimer = window.setTimeout(() => {
    softConfirmTimer = null;
    void recheckConnectivity(true, { silentSoftCheck: true });
  }, SOFT_CONFIRM_DELAY_MS);
}

export async function recheckConnectivity(
  force = false,
  options?: { silentSoftCheck?: boolean }
): Promise<boolean> {
  const browserOnline = typeof navigator !== "undefined" ? navigator.onLine : true;

  if (!browserOnline) {
    consecutiveInternetFails = REQUIRED_CONSECUTIVE_FAILS;
    updateState({
      browserOnline: false,
      internetOnline: false,
      reason: "browser-offline",
      checking: false,
      lastCheckedAt: Date.now(),
    });
    try {
      const h = await fetch("/api/health", { signal: AbortSignal.timeout(2000), cache: "no-store" });
      if (h.ok) {
        consecutiveServerFails = 0;
        updateState({ serverReachable: true, internetOnline: false, reason: "browser-offline" });
      }
    } catch {
      consecutiveServerFails++;
      if (consecutiveServerFails >= REQUIRED_CONSECUTIVE_FAILS || force) {
        updateState({ serverReachable: false, internetOnline: false, reason: "server-unreachable" });
      }
    }
    scheduleNextPoll();
    return false;
  }

  if (inFlightCheck && !force) {
    return inFlightCheck;
  }

  // Do not show spinner/checking during quiet confirmation checks unless already offline or user-initiated
  const showChecking = force && !options?.silentSoftCheck;
  updateState({ browserOnline: true, ...(showChecking ? { checking: true } : {}) });

  const run = async (): Promise<boolean> => {
    try {
      const res = await fetch(`/api/connectivity${force ? "?force=1" : ""}`, {
        signal: AbortSignal.timeout(9000),
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      consecutiveServerFails = 0;
      const data = (await res.json()) as {
        online?: boolean;
        reason?: "ok" | "no-internet" | "captive-portal";
      };
      const isOnline = Boolean(data.online);

      if (isOnline) {
        // Recover immediately on first confirmed success (asymmetric hysteresis)
        consecutiveInternetFails = 0;
        clearSoftTimers();
        updateState({
          browserOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
          serverReachable: true,
          internetOnline: true,
          reason: "ok",
          checking: false,
          lastCheckedAt: Date.now(),
        });
        scheduleNextPoll();
        return true;
      }

      // Passive background drop while currently online: require 2 consecutive failures before showing offline
      consecutiveInternetFails++;
      const confirmOffline =
        consecutiveInternetFails >= REQUIRED_CONSECUTIVE_FAILS ||
        (force && !options?.silentSoftCheck) ||
        !state.internetOnline;

      if (confirmOffline) {
        updateState({
          browserOnline: typeof navigator !== "undefined" ? navigator.onLine : true,
          serverReachable: true,
          internetOnline: false,
          reason: data.reason || "no-internet",
          checking: false,
          lastCheckedAt: Date.now(),
        });
      } else {
        // Stay optimistically online during 1st transient blip and schedule silent verification
        updateState({ checking: false, lastCheckedAt: Date.now() });
        scheduleSoftConfirmation();
      }
      scheduleNextPoll();
      return !confirmOffline;
    } catch {
      consecutiveServerFails++;
      consecutiveInternetFails++;
      const navNow = typeof navigator !== "undefined" ? navigator.onLine : true;

      if (consecutiveServerFails >= REQUIRED_CONSECUTIVE_FAILS || (force && !options?.silentSoftCheck)) {
        updateState({
          browserOnline: navNow,
          serverReachable: false,
          internetOnline: false,
          reason: "server-unreachable",
          checking: false,
          lastCheckedAt: Date.now(),
        });
      } else {
        updateState({ checking: false, lastCheckedAt: Date.now() });
        scheduleSoftConfirmation();
      }
      scheduleNextPoll();
      return state.internetOnline && state.serverReachable;
    } finally {
      inFlightCheck = null;
    }
  };

  inFlightCheck = run();
  return inFlightCheck;
}

export function markOfflineInClient(
  reason: ClientConnectivityReason = "no-internet",
  confirmed = false
) {
  if (!confirmed && reason !== "browser-offline") {
    // Verify before showing offline UI when a single request drops momentarily
    scheduleSoftConfirmation();
    return;
  }
  if (reason === "server-unreachable") {
    consecutiveServerFails = REQUIRED_CONSECUTIVE_FAILS;
  } else {
    consecutiveInternetFails = REQUIRED_CONSECUTIVE_FAILS;
  }
  updateState({
    internetOnline: false,
    serverReachable: reason !== "server-unreachable",
    reason,
    lastCheckedAt: Date.now(),
  });
}

function attachGlobalListeners() {
  if (eventsAttached || typeof window === "undefined") return;
  eventsAttached = true;

  const onOnline = () => {
    if (browserOfflineTimer !== null) {
      window.clearTimeout(browserOfflineTimer);
      browserOfflineTimer = null;
    }
    void recheckConnectivity(true);
  };

  const onOffline = () => {
    // Brief 1.5s grace window so rapid Wi-Fi/cellular roaming handoffs do not flicker offline
    if (browserOfflineTimer !== null) window.clearTimeout(browserOfflineTimer);
    browserOfflineTimer = window.setTimeout(() => {
      browserOfflineTimer = null;
      if (!navigator.onLine) {
        void recheckConnectivity(true);
      }
    }, BROWSER_OFFLINE_GRACE_MS);
  };

  const onFocus = () => {
    void recheckConnectivity(false);
  };
  const onVisibility = () => {
    if (document.visibilityState === "visible") {
      void recheckConnectivity(false);
    }
  };

  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);

  scheduleNextPoll();
}

export function useConnectivity() {
  const [, setTick] = useState(0);

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    subscriberRefs++;
    attachGlobalListeners();

    if (state.lastCheckedAt === null) {
      void recheckConnectivity(false);
    }

    return () => {
      listeners.delete(listener);
      subscriberRefs = Math.max(0, subscriberRefs - 1);
      if (subscriberRefs === 0) {
        if (pollTimer !== null) {
          window.clearTimeout(pollTimer);
          pollTimer = null;
        }
        if (browserOfflineTimer !== null) {
          window.clearTimeout(browserOfflineTimer);
          browserOfflineTimer = null;
        }
        clearSoftTimers();
        eventsAttached = false;
      }
    };
  }, []);

  return {
    ...state,
    recheck: () => recheckConnectivity(true),
  };
}
