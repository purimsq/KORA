import dns from 'dns';

export type ConnectivityReason = 'ok' | 'no-internet' | 'captive-portal';

export interface ConnectivityResult {
  online: boolean;
  reason: ConnectivityReason;
  checkedAt: number;
  offlineFeaturesReady: true;
}

const ONLINE_TTL_MS = 25_000;
const OFFLINE_TTL_MS = 6_000;
const MICRO_DROP_RETRY_MS = 1_100;

let cachedResult: ConnectivityResult | null = null;
let inFlightProbe: Promise<ConnectivityResult> | null = null;

const NETWORK_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ECONNABORTED',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'ERR_NETWORK',
]);

/** Recursively inspects Node/undici/fetch error causes for real network failures. */
export function isNetworkError(err: unknown): boolean {
  const visited = new Set<unknown>();
  let cur: unknown = err;

  while (cur && typeof cur === 'object' && !visited.has(cur)) {
    visited.add(cur);
    const rec = cur as Record<string, unknown>;
    const code = typeof rec.code === 'string' ? rec.code.toUpperCase() : '';
    if (NETWORK_ERROR_CODES.has(code)) return true;

    const msg = typeof rec.message === 'string' ? rec.message : '';
    if (
      /\b(fetch failed|network\s*error|failed to fetch|getaddrinfo|socket hang up|eai_again|enotfound|enetunreach|ehostunreach|econnrefused|econnreset|etimedout|timed out|the operation was aborted due to timeout)\b/i.test(
        msg
      )
    ) {
      return true;
    }
    cur = rec.cause;
  }

  if (typeof err === 'string') {
    return /\b(fetch failed|enotfound|eai_again|enetunreach|etimedout|econnreset)\b/i.test(err);
  }
  return false;
}

async function lookupWithTimeout(host: string, timeoutMs = 1800): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);

    dns.lookup(host, (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(!err);
      }
    });
  });
}

async function probeHeadOr204(
  url: string,
  opts: { method: 'GET' | 'HEAD'; expect204?: boolean }
): Promise<'ok' | 'captive-portal' | 'fail'> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 3800);
  try {
    const res = await fetch(url, {
      method: opts.method,
      redirect: 'manual',
      signal: ac.signal,
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (res.status >= 300 && res.status < 400) return 'captive-portal';
    if (opts.expect204) return res.status === 204 ? 'ok' : 'fail';
    return res.status > 0 ? 'ok' : 'fail';
  } catch {
    return 'fail';
  } finally {
    clearTimeout(timer);
  }
}

async function singleProbePass(): Promise<ConnectivityResult> {
  const now = Date.now();

  // Check multiple DNS targets in parallel so a single resolver blip does not look offline
  const [dnsGoogle, dnsCf] = await Promise.all([
    lookupWithTimeout('generativelanguage.googleapis.com', 1800),
    lookupWithTimeout('cloudflare.com', 1800),
  ]);
  if (!dnsGoogle && !dnsCf) {
    return { online: false, reason: 'no-internet', checkedAt: now, offlineFeaturesReady: true };
  }

  // Race 3 independent edge endpoints; resolves 'ok' as soon as the fastest healthy edge answers
  return new Promise<ConnectivityResult>((resolve) => {
    const probes = [
      probeHeadOr204('https://generativelanguage.googleapis.com/', { method: 'HEAD' }),
      probeHeadOr204('https://clients3.google.com/generate_204', { method: 'GET', expect204: true }),
      probeHeadOr204('https://cp.cloudflare.com/generate_204', { method: 'GET', expect204: true }),
    ];

    let pending = probes.length;
    let sawPortal = false;
    let settled = false;

    const handle = (outcome: 'ok' | 'captive-portal' | 'fail') => {
      if (settled) return;
      if (outcome === 'ok') {
        settled = true;
        resolve({ online: true, reason: 'ok', checkedAt: Date.now(), offlineFeaturesReady: true });
        return;
      }
      if (outcome === 'captive-portal') sawPortal = true;
      pending--;
      if (pending <= 0) {
        settled = true;
        resolve({
          online: false,
          reason: sawPortal ? 'captive-portal' : 'no-internet',
          checkedAt: Date.now(),
          offlineFeaturesReady: true,
        });
      }
    };

    for (const p of probes) {
      void p.then(handle);
    }
  });
}

async function runActiveProbe(): Promise<ConnectivityResult> {
  const first = await singleProbePass();
  if (first.online || first.reason === 'captive-portal') {
    return first;
  }

  // Wait briefly and confirm once so 1-second packet/Wi-Fi handoff drops never declare offline
  await new Promise((r) => setTimeout(r, MICRO_DROP_RETRY_MS));
  return singleProbePass();
}

/**
 * Verifies real end-to-end internet connectivity (DNS + multi-edge live TLS/204 checks)
 * with micro-drop confirmation so momentary network blips do not flip status offline.
 */
export async function checkInternetAccess(options?: {
  force?: boolean;
}): Promise<ConnectivityResult> {
  const force = Boolean(options?.force);
  const now = Date.now();

  if (!force && cachedResult) {
    const ttl = cachedResult.online ? ONLINE_TTL_MS : OFFLINE_TTL_MS;
    if (now - cachedResult.checkedAt < ttl) {
      return cachedResult;
    }
  }

  if (inFlightProbe) {
    return inFlightProbe;
  }

  inFlightProbe = runActiveProbe()
    .then((result) => {
      cachedResult = result;
      return result;
    })
    .finally(() => {
      inFlightProbe = null;
    });

  return inFlightProbe;
}

export function markInternetOfflineCache(reason: ConnectivityReason = 'no-internet'): void {
  cachedResult = {
    online: false,
    reason,
    checkedAt: Date.now(),
    offlineFeaturesReady: true,
  };
}
