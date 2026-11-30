import type { Env } from "../types";
import type { CalendarCaps } from "./auth-rpc";

// First half of the revocation SLO (issue #87): a stale `caps:<userId>` entry
// lives at most 10min and the reconcile cron runs every 15min. When AUTH returns
// explicit calendar caps, is_active flips within ~25min (public links ~30min
// incl. edge cache). Null/error responses have no finite revocation bound; see
// docs/decisions/2026-09-30-caps-revocation-slo.md.
const CAPS_TTL_SECONDS = 600;

/** Store freshly verified calendar caps for offline (cron) reads. Rejections propagate to the caller. */
export function putCalendarCaps(env: Env, userId: string, caps: CalendarCaps): Promise<void> {
  return env.CACHE.put(`caps:${userId}`, JSON.stringify(caps), { expirationTtl: CAPS_TTL_SECONDS });
}

/**
 * Read a user's calendar caps for offline (cron) scheduling and entitlement.
 *
 * Fast path: the KV entry written by the session middleware on each protected
 * request. On a miss (the caps TTL expired while the user was inactive) refresh
 * from the auth RPC and re-cache, so a configured short interval and revoked
 * flags keep being honored offline.
 *
 * Returns `null` only when no caps are resolvable at all (KV miss and `getCaps`
 * unavailable, returned null, or threw). Callers decide how to treat that:
 * scheduling fails closed, while persisted `is_active` is left untouched.
 */
export async function readCalendarCaps(env: Env, userId: string): Promise<CalendarCaps | null> {
  try {
    const cached = await env.CACHE.get(`caps:${userId}`, "json");
    if (cached) return cached as CalendarCaps;
  } catch {
    // KV outage falls through to the RPC refresh below.
  }

  try {
    const caps = await env.AUTH?.getCaps?.({
      clientId: env.CALENDAR_CLIENT_ID,
      clientSecret: env.CALENDAR_CLIENT_SECRET,
      userId,
    });
    if (caps?.calendar) {
      await putCalendarCaps(env, userId, caps.calendar).catch(() => {});
      return caps.calendar;
    }
  } catch {
    // Fall through to null.
  }
  return null;
}
