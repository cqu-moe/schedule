import { reportHarvestSignal } from "../lib/harvest-signal";
import type { Env } from "../types";
import { harvestBackoffMs, SYSTEMIC_HARVEST_CODES } from "./sync-retry-policy";

const FAILURE_WINDOW_MS = 30 * 60_000;
const PROBE_INTERVAL_MS = harvestBackoffMs(0);

export function readPersonalPause(db: D1Database) {
  return db.prepare("SELECT next_probe_at FROM personal_harvest_pause WHERE id=1")
    .first<{ next_probe_at: number }>();
}

/** Recheck at consumption, including jobs queued before the pause. The lease
 * outlives the entire harvest deadline and expires even if the worker dies. */
export async function admitPersonalHarvest(db: D1Database, runId: string): Promise<"normal" | "paused" | "probe"> {
  const now = Date.now();
  const [, pause] = await db.batch<{ probe_run_id: string | null }>([
    db.prepare(`UPDATE personal_harvest_pause SET next_probe_at=?,probe_run_id=?
      WHERE id=1 AND next_probe_at<=?`).bind(now + PROBE_INTERVAL_MS, runId, now),
    db.prepare("SELECT probe_run_id FROM personal_harvest_pause WHERE id=1"),
  ]);
  // A capacity or session wait may resume the same run within its usual budget.
  if (pause.results[0]?.probe_run_id === runId) return "probe";
  return pause.results.length ? "paused" : "normal";
}

export async function recordPersonalOutage(
  env: Env, code: string, lifecycle?: ExecutionContext,
): Promise<void> {
  if (!SYSTEMIC_HARVEST_CODES.has(code)) return;
  const now = Date.now();
  // Only winning terminal writes are evidence. The same account's retries,
  // duplicate messages and legacy views must never add up to two accounts.
  const result = await env.DB.prepare(`INSERT OR IGNORE INTO personal_harvest_pause (id,next_probe_at)
    SELECT 1,? FROM subscriptions
    WHERE source_type IN ('personal','personal_all','personal_courses','personal_exams')
      AND sync_trigger IN ('cron','initial') AND sync_status='error'
      AND sync_error_code=? AND sync_finished_at>=?
    GROUP BY sync_error_code HAVING COUNT(DISTINCT user_id)>=2`)
    .bind(now + PROBE_INTERVAL_MS, code, new Date(now - FAILURE_WINDOW_MS).toISOString()).run();
  if (result.meta.changes) reportHarvestSignal(env, "personal", "paused", lifecycle);
}

export async function finishPersonalProbe(env: Env, runId: string, lifecycle?: ExecutionContext): Promise<void> {
  const result = await env.DB.prepare("DELETE FROM personal_harvest_pause WHERE id=1 AND probe_run_id=?")
    .bind(runId).run();
  if (result.meta.changes) reportHarvestSignal(env, "personal", "recovered", lifecycle);
}
