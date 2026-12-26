import { recall, RETAIN } from '@/anatomy/engine/memory.js';

export interface SyncStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
  flush(): Promise<void>;
}

const LOCAL_PREFIX = 'kora.progress.';

function readLocal(moduleId: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(LOCAL_PREFIX + moduleId);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeLocal(moduleId: string, data: Record<string, unknown>) {
  try {
    localStorage.setItem(LOCAL_PREFIX + moduleId, JSON.stringify(data));
  } catch {
    // ignore quota errors
  }
}

/**
 * Creates a synchronous store hydrated from SQLite (kora.db) with localStorage fallback,
 * batching mutations into transactional PUT /api/progress/:moduleId calls.
 */
export async function openModuleStore(moduleId: string): Promise<SyncStore> {
  const localSeed = readLocal(moduleId);
  let state: Record<string, unknown> = { ...localSeed };

  try {
    const res = await fetch(`/api/progress/${encodeURIComponent(moduleId)}`);
    if (res.ok) {
      const json = (await res.json()) as { entries?: Record<string, unknown> };
      if (json.entries && Object.keys(json.entries).length > 0) {
        state = { ...localSeed, ...json.entries };
      } else if (Object.keys(localSeed).length > 0) {
        // Seed backend with any prior offline progress
        await fetch(`/api/progress/${encodeURIComponent(moduleId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entries: localSeed }),
        });
      }
      writeLocal(moduleId, state);
    }
  } catch {
    // Offline or static fallback: keep localSeed
  }

  let pending: Record<string, unknown> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;

  const flushNow = async () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    const batch = pending;
    if (Object.keys(batch).length === 0) return;
    pending = {};
    try {
      inFlight = fetch(`/api/progress/${encodeURIComponent(moduleId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries: batch }),
      }).then(() => undefined);
      await inFlight;
    } catch {
      // Re-merge unsent keys for next retry while localStorage preserves everything
      pending = { ...batch, ...pending };
    } finally {
      inFlight = null;
    }
  };

  return {
    get<T>(key: string, fallback: T): T {
      if (Object.prototype.hasOwnProperty.call(state, key)) {
        return state[key] as T;
      }
      return fallback;
    },
    set(key: string, value: unknown) {
      state[key] = value;
      pending[key] = value;
      writeLocal(moduleId, state);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void flushNow();
      }, 300);
    },
    async flush() {
      await flushNow();
      if (inFlight) await inFlight;
    },
  };
}

export function computeMasteryAndDue(
  stats: Record<string, [number, number, number?]> | undefined,
  memory: Record<string, number[]> | undefined,
  now = Date.now(),
) {
  const s = stats || {};
  let mastered = 0;
  for (const h of Object.values(s)) {
    if (h && (h.length > 2 ? h[2] === 1 : h[0] > h[1])) {
      mastered++;
    }
  }

  let due = 0;
  const seenKeys = new Set<string>();
  for (const [cardKey, card] of Object.entries(memory || {})) {
    // Count distinct structure keys whose FSRS recall probability dropped below threshold
    const p = recall(card, now);
    if (p !== null && p < RETAIN) {
      const itemKey = cardKey.startsWith('f:') ? cardKey.slice(2) : cardKey.split(':').slice(2).join(':');
      if (itemKey && !seenKeys.has(itemKey)) {
        seenKeys.add(itemKey);
        due++;
      }
    }
  }

  return { mastered, due };
}
