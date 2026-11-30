import { resolveQuota } from "./auth-rpc";
import { chinaCalendarDay } from "../utils/time";

const COUNTER_TTL_SECONDS = 60 * 60 * 25;

export interface PersonalRefreshQuota {
  /** Whether today's accepted refreshes already reached the granted limit. */
  readonly exhausted: boolean;
  /** Count one queue send that was accepted. Never throws on KV failure. */
  recordQueued(): Promise<void>;
}

/** Read today's personal manual-refresh usage before a run is claimed. */
export async function readPersonalRefreshQuota(
  cache: KVNamespace,
  userId: string,
  manualRefreshQuota: number | null | undefined,
  now = new Date(),
): Promise<PersonalRefreshQuota> {
  const limit = resolveQuota(manualRefreshQuota);
  const counterKey = `refresh:${userId}:${chinaCalendarDay(now)}`;
  if (limit === Infinity) {
    return { exhausted: false, recordQueued: async () => {} };
  }
  const raw = await cache.get(counterKey);
  const used = raw ? Number(raw) || 0 : 0;
  return {
    exhausted: used >= limit,
    recordQueued: async () => {
      await cache.put(counterKey, String(used + 1), {
        expirationTtl: COUNTER_TTL_SECONDS,
      }).catch(() => {});
    },
  };
}
