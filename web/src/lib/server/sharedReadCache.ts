// Short in-process cache for anonymous public gateway reads, shared by every visitor of this process.

/** Storefront data may be at most this old, whatever longer `revalidate` a caller asks for. */
export const MAX_SHARED_READ_TTL_MS = 5_000;
const MAX_ENTRIES = 300;

export interface SharedReadCache {
  read<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T>;
}

export function createSharedReadCache(now: () => number = () => Date.now()): SharedReadCache {
  const entries = new Map<string, { value: unknown; storedAt: number }>();
  const inflight = new Map<string, Promise<unknown>>();

  function store(key: string, value: unknown): void {
    const t = now();
    for (const [k, e] of entries) {
      if (Math.abs(t - e.storedAt) >= MAX_SHARED_READ_TTL_MS) entries.delete(k);
    }
    entries.delete(key);
    if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
    entries.set(key, { value, storedAt: t });
  }

  return {
    async read<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      // abs: a clock set back must not keep an entry alive.
      if (hit && Math.abs(now() - hit.storedAt) < Math.min(ttlMs, MAX_SHARED_READ_TTL_MS)) {
        return structuredClone(hit.value) as T;
      }
      const running = inflight.get(key);
      if (running) {
        try {
          return structuredClone(await running) as T;
        } catch (err) {
          // Another visitor's rate limit is not ours. Any other failure would only repeat here.
          if ((err as { kind?: string } | null)?.kind === "rate_limited") return load();
          throw err;
        }
      }
      const started = load();
      inflight.set(key, started);
      try {
        const value = await started;
        store(key, value);
        return structuredClone(value);
      } finally {
        inflight.delete(key);
      }
    },
  };
}

declare global {
  var __NM_SHARED_READ_CACHE__: SharedReadCache | undefined;
}

/** On `globalThis` because Next.js bundles this module once per route. */
export const sharedReadCache: SharedReadCache = (globalThis.__NM_SHARED_READ_CACHE__ ??=
  createSharedReadCache());
