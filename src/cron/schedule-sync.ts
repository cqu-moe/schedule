import { ACTIVE_SYNC_RUN_WINDOW_MS } from "../../shared/sync";
import type { ScheduleSyncMessage } from "../types/queues";
import { externalAvailability } from "../config/external-availability";
import { checkExternalTerms, processExternalTermCheck } from "../services/external-term";
import { processExternalSyncMessage } from "../services/external-sync";
import { scheduleExternalDirectory, processExternalDirectory } from "../services/external-directory";
import { drizzle } from "drizzle-orm/d1";
import { and, eq, inArray } from "drizzle-orm";
import {
  subscriptions,
  calendarLinks,
} from "../db/schema";
import { PERSONAL_SOURCE_TYPES, EXTERNAL_SOURCE_TYPES, type SourceType } from "../../shared/subscription";
import type { Env } from "../types";
import type { CalendarCaps } from "../services/auth-rpc";
import { readCalendarCaps } from "../services/calendar-caps";
import { spreadEnqueue, SpreadEnqueueError } from "../utils/queue";
import { fetchPersonalHarvest, HarvestError } from "../services/cqu-harvest";
import {
  capacityRetryDelay,
  harvestBackoffMs,
  CAPACITY_RETRY_MAX_ATTEMPTS,
  CAPACITY_RETRY_CODES,
  sessionRecoveryRetryDelay,
  SESSION_RECOVERY_RETRY_CODES,
} from "../services/sync-retry-policy";
import {
  buildPersonalSyncResult,
  applySyncResult,
  preGenerateIcs,
} from "../services/sync";
import {
  capacityWaitFailure,
  markSyncError,
  markSyncRetrying,
  markSyncRunning,
  markSyncSuccess,
  publicSyncFailure,
  queueSyncRuns,
  isRetryableSyncFailure,
  claimSubscriptionRun,
  claimSessionRecoveryAttempt,
  expireInterruptedRun,
  type PublicSyncFailure,
} from "../services/sync-status";
import {
  admitPersonalHarvest,
  finishPersonalProbe,
  readPersonalPause,
  recordPersonalOutage,
} from "../services/personal-harvest-pause";
import { captureScheduleException } from "../lib/posthog";
import {
  type ScheduleSyncTerminal,
  captureScheduleSyncStarted,
  captureScheduleSyncTerminal,
} from "../lib/sync-telemetry";
import type { PersonalScheduleData } from "../domain/schedule";
import { processPersonalNotification } from "../services/personal-notification-delivery";
import { dispatchPendingPersonalSetups } from "../services/personal-setup-dispatch";
import { personalSubscriptionMode } from "../config/personal-subscription-mode";
import { executePersonalSync } from "../services/personal-subscription-sync";
import { resolveOwnedSubscription } from "../services/personal-subscription-views";
import {
  claimExternalAutomaticRun,
  externalAutomaticInterval,
  requiresUserActionAfterSyncFailure,
} from "../services/external-automatic-scheduling";

/** Default sync interval (minutes) when caps are missing/unparseable. */
const DEFAULT_SYNC_INTERVAL_MINUTES = 1440;

/**
 * Spread window (seconds) over which to scatter enqueued sync messages, AND the
 * hard per-message delay cap. Set to the cron period (15min) so each batch is
 * fully delivered before the next run — spreading beyond the cron period would
 * re-enqueue not-yet-executed subscriptions every intervening run (the source of
 * the duplicate-sync churn; the consumer's due re-check is the backstop, staying
 * within the period avoids the churn entirely).
 */
const SYNC_SPREAD_SECONDS = 900;
const SYNC_RETRY_DELAYS_SECONDS = [30, 120, 300] as const;

async function markTerminalError(
  db: ReturnType<typeof drizzle>,
  env: Env,
  lifecycle: ExecutionContext | undefined,
  terminal: ScheduleSyncTerminal,
  failure: PublicSyncFailure,
  harvestRetryAt?: number,
): Promise<boolean> {
  const won = await markSyncError(db, terminal.subscriptionId, terminal.runId, failure, harvestRetryAt);
  if (won) captureScheduleSyncTerminal(env, lifecycle, terminal, "failure", failure.code);
  return won;
}

async function markTerminalSuccess(
  db: ReturnType<typeof drizzle>,
  env: Env,
  lifecycle: ExecutionContext | undefined,
  terminal: ScheduleSyncTerminal,
): Promise<boolean> {
  const won = await markSyncSuccess(db, terminal.subscriptionId, terminal.runId);
  if (won) captureScheduleSyncTerminal(env, lifecycle, terminal, "success");
  return won;
}

/**
 * Producer: pick subscriptions due for sync and enqueue them.
 *
 * For each subscription, the per-user `sync_interval` (minutes) is read from the
 * `caps:<userId>` KV cache (written by the session middleware on login). When a
 * cap is missing or unparseable, the conservative {@link DEFAULT_SYNC_INTERVAL_MINUTES}
 * default is used. A subscription is due when it has never synced (`lastSyncedAt`
 * null) or `now - lastSyncedAt >= interval`.
 *
 * NOTE: the cron runs every 15 minutes, so the cron period (15min) is the hard
 * FLOOR on effective auto-refresh frequency. Successful syncs respect each
 * user's sync_interval; failed harvests have a separate backoff. The
 * faster cadence exists for entitlement reconciliation (issue #87).
 */
export async function enqueueScheduleSync(env: Env, lifecycle?: ExecutionContext): Promise<void> {
  const results = await Promise.allSettled([enqueueRegularScheduleSync(env, lifecycle), checkExternalTerms(env), scheduleExternalDirectory(env)]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

async function enqueueRegularScheduleSync(env: Env, lifecycle?: ExecutionContext): Promise<void> {
  const mode = personalSubscriptionMode(env);
  await dispatchPendingPersonalSetups(env, lifecycle);
  console.log(
    JSON.stringify({ event: "cron.schedule_sync.start", message: "Selecting due subscriptions" }),
  );
  const db = drizzle(env.DB);

  const allSubs = await db
    .select({
      id: subscriptions.id,
      userId: subscriptions.userId,
      sourceType: subscriptions.sourceType,
      sourceVersion: subscriptions.sourceVersion,
      externalState: subscriptions.externalState,
      targetRevision: subscriptions.targetRevision,
      isActive: subscriptions.isActive,
      lastSyncedAt: subscriptions.lastSyncedAt,
      syncRunId: subscriptions.syncRunId,
      syncStatus: subscriptions.syncStatus,
      syncRequestedAt: subscriptions.syncRequestedAt,
      syncErrorCode: subscriptions.syncErrorCode,
      harvestRetryAt: subscriptions.harvestRetryAt,
    })
    .from(subscriptions);

  if (allSubs.length === 0) {
    console.log(
      JSON.stringify({ event: "cron.schedule_sync.skip", message: "No subscriptions" }),
    );
    return;
  }

  // Cache caps per user to avoid re-reading KV for each subscription.
  const capsCache = new Map<string, CalendarCaps | null>();
  const now = Date.now();
  const due: ScheduleSyncMessage[] = [];
  const pause = await readPersonalPause(env.DB);
  let probeQueued = false;
  // Rotate probes so one broken binding cannot monopolize recovery.
  if (pause) allSubs.sort((a, b) => (a.syncRequestedAt ?? "").localeCompare(b.syncRequestedAt ?? ""));

  for (const sub of allSubs) {
    if (mode === "migration" && PERSONAL_SOURCE_TYPES.has(sub.sourceType)) continue;
    if (
      mode === "enabled"
      && sub.sourceType !== "personal"
      && PERSONAL_SOURCE_TYPES.has(sub.sourceType)
    ) continue;
    let caps = capsCache.get(sub.userId);
    if (caps === undefined) {
      caps = await readCalendarCaps(env, sub.userId);
      capsCache.set(sub.userId, caps);
    }

    const lifecycleActive = sub.sourceVersion !== 1 || sub.externalState === "active";
    const entitled = lifecycleActive && isCalendarEntitled(sub.sourceType, caps);

    // Reconcile is_active (hard revocation): when caps are KNOWN, flip the row to
    // match entitlement — revoked → inactive (public links 403), re-granted →
    // active again. Skip when caps are null (transient outage) to avoid flapping.
    // This MUST run before the external freeze-skip below: an owner who loses the
    // `external` cap while external subs are frozen still needs the revoked row
    // flipped inactive so its public link stops serving (the freeze-skip only
    // suppresses ENQUEUE, not revocation enforcement).
    if (caps !== null && sub.isActive !== entitled) {
      await db
        .update(subscriptions)
        .set({ isActive: entitled, updatedAt: new Date().toISOString() })
        .where(and(eq(subscriptions.id, sub.id),
          ...(sub.sourceVersion === 1 ? [eq(subscriptions.externalState, sub.externalState), eq(subscriptions.targetRevision, sub.targetRevision)] : [])));
    }

    // Reconcile non-default links from caps.share (issue #89): revoked share →
    // the link stops serving (public 403 LINK_INACTIVE); re-granted → it resumes.
    // Default links are NOT touched — their gate is subscriptions.isActive above.
    // Same fail-safe as is_active: null caps (transient outage) skips to avoid
    // flapping. Read the current lifecycle again when writing link state.
    if (caps !== null) {
      await env.DB.prepare(`UPDATE calendar_links SET is_active=CASE WHEN EXISTS
        (SELECT 1 FROM subscriptions WHERE id=? AND (source_version<>1 OR external_state='active'))
        THEN ? ELSE 0 END,updated_at=? WHERE subscription_id=? AND is_default=0`)
        .bind(sub.id, caps.share, new Date().toISOString(), sub.id).run();
    }

    if (EXTERNAL_SOURCE_TYPES.has(sub.sourceType)) {
      // Legacy external rows remain frozen. New v1 rows use their independent
      // automatic interval and the external capture consumer; neither ever falls
      // back to the personal interval or harvest provider.
      if (sub.sourceVersion !== 1 || sub.externalState !== "active" || !externalAvailability(env, sub.userId).create_types.some(type => type === sub.sourceType)) continue;
      if (!entitled) continue;
      const automaticInterval = externalAutomaticInterval(caps);
      if (automaticInterval === null) continue;
      if (requiresUserActionAfterSyncFailure(sub.syncErrorCode)) continue;

      // Failed automatic attempts share the existing hourly retry floor.
      if (sub.syncStatus === "error" && !isDue(sub.syncRequestedAt, 60, now)) continue;
      if (isDue(sub.lastSyncedAt, automaticInterval, now)) {
        const runId = await claimExternalAutomaticRun(env.DB, sub);
        if (runId) {
          due.push({
            subscriptionId: sub.id,
            userId: sub.userId,
            sourceVersion: 1,
            targetRevision: sub.targetRevision,
            trigger: "cron",
            runId,
          });
        }
      }
      continue;
    }

    // Entitlement gate: don't sync subs whose required cap was revoked.
    if (!entitled) continue;

    // Reconcile entitlements above even while all browser work is paused.
    if (pause && (pause.next_probe_at > now || probeQueued)) continue;
    if (sub.harvestRetryAt > now) continue;
    if (sub.syncStatus === "error" && sub.syncErrorCode !== "HARVEST_PAUSED"
        && !isDue(sub.syncRequestedAt, 60, now)) continue;

    const activeRunAge = sub.syncRequestedAt ? now - Date.parse(sub.syncRequestedAt) : Infinity;
    const hasActiveRun = (sub.syncStatus === "queued" || sub.syncStatus === "running")
      && Number.isFinite(activeRunAge)
      && activeRunAge < ACTIVE_SYNC_RUN_WINDOW_MS;
    if (!hasActiveRun && isDue(sub.lastSyncedAt, capsSyncInterval(caps), now)) {
      const claim = await claimSubscriptionRun(env.DB, sub.id, "cron", new Date(now).toISOString(), sub);
      if (claim.kind === "accepted") {
        probeQueued = true;
        due.push({ subscriptionId: sub.id, userId: sub.userId, trigger: "cron", runId: claim.runId });
      }
    }
  }

  if (due.length === 0) {
    console.log(
      JSON.stringify({
        event: "cron.schedule_sync.skip",
        total: allSubs.length,
        message: "No subscriptions due",
      }),
    );
    return;
  }

  due.sort((left, right) =>
    left.userId.localeCompare(right.userId) ||
    left.subscriptionId.localeCompare(right.subscriptionId)
  );

  try {
    await spreadEnqueue(
      env.SCHEDULE_SYNC_QUEUE,
      due,
      (m) => ({ body: m }),
      SYNC_SPREAD_SECONDS,
      10,
      SYNC_SPREAD_SECONDS, // hard-cap every delay at the cron period so nothing spills past the next run
    );
    for (const item of due) {
      if (!item.runId) continue;
      captureScheduleSyncStarted(env, lifecycle, {
        userId: item.userId,
        subscriptionId: item.subscriptionId,
        runId: item.runId,
        trigger: item.trigger ?? "cron",
      });
    }
  } catch (error) {
    const enqueued = error instanceof SpreadEnqueueError ? error.enqueued : 0;
    for (const item of due.slice(0, enqueued)) {
      if (!item.runId) continue;
      captureScheduleSyncStarted(env, lifecycle, {
        userId: item.userId,
        subscriptionId: item.subscriptionId,
        runId: item.runId,
        trigger: item.trigger ?? "cron",
      });
    }
    await Promise.all(due.slice(enqueued).map((item) =>
      markTerminalError(db, env, lifecycle, {
        subscriptionId: item.subscriptionId,
        userId: item.userId,
        runId: item.runId!,
        trigger: item.trigger ?? "cron",
      }, {
        code: "QUEUE_UNAVAILABLE",
        message: "同步服务暂时不可用，请稍后重试",
      }),
    ));
    throw error;
  }

  console.log(
    JSON.stringify({
      event: "cron.schedule_sync.enqueued",
      count: due.length,
      total: allSubs.length,
      message: `Enqueued ${due.length}/${allSubs.length} due subscriptions`,
    }),
  );
}

/** Resolve `sync_interval` (minutes) from caps, falling back to the conservative default. */
function capsSyncInterval(caps: CalendarCaps | null): number {
  const raw = caps?.sync_interval;
  return typeof raw === "number" && raw > 0 ? raw : DEFAULT_SYNC_INTERVAL_MINUTES;
}

/**
 * Entitlement gate for automatic syncing: personal subs require the `sync` cap,
 * external subs require `external`.
 *
 * FAILS CLOSED: when caps are UNRESOLVABLE (null — KV miss and `getCaps`
 * unavailable/failed) we treat the sub as NOT entitled, so a revoked user whose
 * caps can't be confirmed cannot keep syncing (the hard-revocation invariant the
 * is_active model depends on). This requires a RELIABLE offline caps source —
 * auth must implement `getCaps` (see cqu-moe/auth#6); otherwise every user
 * inactive past the caps KV TTL resolves to null and stops auto-syncing.
 *
 * NOTE: is_active is flipped inactive only on a CONFIRMED revocation (caps
 * resolved, flag false) — never on a transient null — so links don't flap during
 * an auth outage (see the producer reconcile guard and the consumer skip branch).
 */
function isCalendarEntitled(sourceType: SourceType, caps: CalendarCaps | null): boolean {
  if (!caps) return false;
  return PERSONAL_SOURCE_TYPES.has(sourceType) ? caps.sync : caps.external;
}

/** A subscription is due when never synced, or last sync is older than `interval` minutes. */
function isDue(lastSyncedAt: string | null, intervalMinutes: number, now: number): boolean {
  if (!lastSyncedAt) return true;
  const last = Date.parse(lastSyncedAt);
  if (Number.isNaN(last)) return true;
  return now - last >= intervalMinutes * 60_000;
}

/**
 * Consumer: process a batch of per-subscription sync messages.
 *
 * Each personal message harvests the 课表 through the user's已登录浏览器 via
 * {@link fetchPersonalHarvest} (auth 拓扑① organic harvest). A harvest failure
 * Transient WAF/network failures are retried with bounded backoff. Errors
 * that require user action are persisted and acknowledged immediately.
 */
export async function processScheduleSyncBatch(
  batch: MessageBatch<ScheduleSyncMessage>,
  env: Env,
  lifecycle?: ExecutionContext,
): Promise<void> {
  const db = drizzle(env.DB);
  const mode = personalSubscriptionMode(env);
  // One absolute harvest deadline for the whole batch invocation: every
  // message and every harvest phase shares it (auth clamps each operation
  // against it). Never add 13 minutes again per user or per phase.
  const deadlineAt = Date.now() + 13 * 60_000;
  type PersonalHarvest = Awaited<ReturnType<typeof fetchPersonalHarvest>>;
  const personalHarvestByUser = new Map<string, Promise<PersonalHarvest>>();
  const personalNotificationByUser = new Map<string, Promise<void>>();
  const externalByUser = new Map<string, Promise<void>>();

  function fetchBatchPersonalHarvest(userId: string, probe: boolean): Promise<PersonalHarvest> {
    if (probe) return fetchPersonalHarvest(env, userId, { deadlineAt, bypassCache: true });
    const existing = personalHarvestByUser.get(userId);
    if (existing) return existing;
    const pending = fetchPersonalHarvest(env, userId, { deadlineAt });
    personalHarvestByUser.set(userId, pending);
    return pending;
  }

  function processBatchPersonalNotification(
    userId: string,
    data: PersonalScheduleData,
    caps: CalendarCaps | null,
  ): Promise<void> {
    const existing = personalNotificationByUser.get(userId);
    if (existing) return existing;
    const pending = processPersonalNotification(env, userId, data, caps?.change_notification === true);
    personalNotificationByUser.set(userId, pending);
    return pending;
  }

  const results = await Promise.allSettled(
    batch.messages.map(async (message) => {
      const { subscriptionId, userId } = message.body;
      let trigger = message.body.trigger;
      let probe = false;
      let previousFailures = 0;
      const attempt = message.attempts ?? 1;
      let runId = message.body.runId;
      let syncTargetIds = [subscriptionId];
      // First request time of THIS sync run (ms epoch), used to bound the
      // capacity wait. NaN when unavailable → the finite retry path is used.
      let runFirstRequestedAt = Number.NaN;
      let executionStartedAt: number | undefined;
      let sessionRecoveryAttempts: number | undefined;
      const terminal = (targetId: string): ScheduleSyncTerminal | null => runId ? {
        subscriptionId: targetId,
        userId,
        runId,
        trigger: trigger ?? "admin",
        requestedAt: runFirstRequestedAt,
        executionStartedAt,
        deliveryAttempt: attempt,
        sessionRecoveryAttempts,
      } : null;
      const failTarget = async (targetId: string, failure: PublicSyncFailure, retryAt?: number) => {
        const current = terminal(targetId);
        return current ? markTerminalError(db, env, lifecycle, current, failure, retryAt) : false;
      };
      const succeedTarget = async (targetId: string) => {
        const current = terminal(targetId);
        return current ? markTerminalSuccess(db, env, lifecycle, current) : false;
      };
      const captureCommittedSuccess = (targetId: string) => {
        const current = terminal(targetId);
        if (current) captureScheduleSyncTerminal(env, lifecycle, current, "success");
      };
      // The subscription may already be terminal if the separate pause write
      // failed. Redelivery repairs that transition without another browser call.
      const acknowledgeTerminal = async (outcome: "success" | "error", code?: string | null) => {
        if (runId && trigger !== "manual" && trigger !== "admin") {
          try {
            if (outcome === "success") await finishPersonalProbe(env, runId, lifecycle);
            else if (code) await recordPersonalOutage(env, code, lifecycle);
          } catch {
            message.retry({ delaySeconds: 60 });
            return;
          }
        }
        message.ack();
      };
      try {
        if (message.body.purpose === "external_directory") {
          const foreground = batch.messages.some(other =>
            other.body.userId === userId && other.body.purpose !== "external_directory");
          await processExternalDirectory(env, message, foreground, lifecycle);
          return;
        }
        if (message.body.purpose === "external_term_check") {
          const previous = externalByUser.get(userId) ?? Promise.resolve();
          const next = previous.catch(() => {}).then(() => processExternalTermCheck(env, message, deadlineAt));
          externalByUser.set(userId, next);
          await next;
          return;
        }
        let sub = (await db
          .select()
          .from(subscriptions)
          .where(eq(subscriptions.id, subscriptionId))
          .limit(1))[0] as typeof subscriptions.$inferSelect | undefined;

        if (!sub && mode !== "legacy") {
          const resolved = await resolveOwnedSubscription(env.DB, userId, subscriptionId);
          sub = resolved?.subscription;
          if (sub) syncTargetIds = [sub.id];
        }

        if (!sub) {
          // Subscription deleted between enqueue and processing.
          message.ack();
          return;
        }
        if (sub.userId !== userId) {
          message.ack();
          return;
        }
        if (EXTERNAL_SOURCE_TYPES.has(sub.sourceType) && sub.sourceVersion === 1) {
          const previous = externalByUser.get(userId) ?? Promise.resolve();
          const next = previous.catch(() => {}).then(() => processExternalSyncMessage(env, message, sub!, deadlineAt, lifecycle));
          externalByUser.set(userId, next);
          await next;
          return;
        }
        if (mode === "migration" && PERSONAL_SOURCE_TYPES.has(sub.sourceType)) {
          message.ack();
          return;
        }
        if (
          mode === "enabled"
          && sub.sourceType !== "personal"
          && PERSONAL_SOURCE_TYPES.has(sub.sourceType)
        ) {
          message.ack();
          return;
        }
        if (sub.sourceType === "personal" && !runId) {
          message.ack();
          return;
        }
        // A legacy message without a run ID uses the stable queue ID across
        // retries. Canonical rows above always require an explicit run ID.
        if (!runId && message.id && message.id === sub.syncRunId) runId = message.id;
        // D1 is authoritative even for old queue bodies without a trigger.
        if (runId) trigger = sub.syncTrigger ?? trigger;
        previousFailures = sub.harvestFailures;
        // Retry budgets use the original D1 request time, not redelivery time.
        runFirstRequestedAt = sub.syncRequestedAt ? Date.parse(sub.syncRequestedAt) : Number.NaN;
        sessionRecoveryAttempts = sub.sessionRecoveryAttempts;

        if (runId && sub.syncRunId !== runId) {
          console.log(JSON.stringify({
            event: "queue.schedule_sync.skip_stale",
            subscriptionId,
            message: "A newer sync run superseded this queue message",
          }));
          message.ack();
          return;
        }
        if (runId && (sub.syncStatus === "success" || sub.syncStatus === "error")) {
          console.log(JSON.stringify({
            event: "queue.schedule_sync.skip_terminal_duplicate",
            subscriptionId,
            syncStatus: sub.syncStatus,
            message: "This sync run already reached a terminal state",
          }));
          await acknowledgeTerminal(sub.syncStatus, sub.syncErrorCode);
          return;
        }
        if (runId && sub.syncStatus === "running") {
          const interruptedBefore = new Date(Date.now() - 14 * 60_000).toISOString();
          if (
            sub.syncStartedAt
            && sub.syncStartedAt <= interruptedBefore
            && await expireInterruptedRun(env.DB, sub.id, runId, interruptedBefore)
          ) {
            const current = terminal(sub.id);
            if (current) {
              captureScheduleSyncTerminal(env, lifecycle, current, "failure", "SYNC_INTERRUPTED");
            }
            message.ack();
            return;
          }
          message.retry({ delaySeconds: 60 });
          return;
        }
        if (runId && sub.syncAttempts >= attempt) {
          message.ack();
          return;
        }
        const remainingMs = sub.syncRetryAt - Date.now();
        if (runId && remainingMs > 0) {
          message.retry({ delaySeconds: Math.ceil(remainingMs / 1000) });
          return;
        }
        if (!runId) {
          // Old legacy messages had no generation. Never let one supersede a
          // live run or shorten a persisted wait by creating a fresh generation.
          if ((attempt > 1 && message.id) || (trigger !== "manual" && sub.harvestRetryAt > Date.now())
              || sub.syncStatus === "running" || sub.syncStatus === "queued") {
            message.ack();
            return;
          }
          runId = message.id ?? crypto.randomUUID();
          trigger ??= "initial";
          if (!await queueSyncRuns(db, [subscriptionId], trigger, runId, sub)) {
            message.ack();
            return;
          }
          runFirstRequestedAt = Date.now();
          sessionRecoveryAttempts = 0;
          captureScheduleSyncStarted(env, lifecycle, {
            userId,
            subscriptionId,
            runId,
            trigger: trigger ?? "admin",
          });
        }
        const runningAt = Date.now();
        if (!(await markSyncRunning(db, sub.id, runId, new Date(runningAt).toISOString(), attempt))) {
          if (sub.sourceType === "personal") message.retry({ delaySeconds: 60 });
          else message.ack();
          return;
        }
        executionStartedAt = runningAt;

        const caps = await readCalendarCaps(env, userId);

        // Entitlement gate (all triggers): a revoked calendar cap stops syncing
        // existing subscriptions — including messages enqueued before a downgrade
        // and manual/initial refreshes by a now-ineligible user.
        if (!isCalendarEntitled(sub.sourceType, caps)) {
          // CONFIRMED revocation (caps resolved, flag false): flip inactive NOW
          // (don't wait for the producer reconcile) so public links stop serving.
          // UNRESOLVED caps (null): fail closed on syncing, but leave is_active
          // untouched — a transient outage must not flap the links off.
          if (caps !== null) {
            await db
              .update(subscriptions)
              .set({ isActive: false, updatedAt: new Date().toISOString() })
              .where(eq(subscriptions.id, sub.id));
          }
          console.log(
            JSON.stringify({
              event: "queue.schedule_sync.skip_not_entitled",
              subscriptionId,
              capsResolved: caps !== null,
              message: caps !== null
                ? "Calendar capability revoked; marked inactive, skipping"
                : "Caps unresolved; failing closed (skip sync, keep is_active)",
            }),
          );
          await failTarget(sub.id, caps !== null
            ? { code: "FEATURE_NOT_ENABLED", message: "日历同步未开通" }
            : { code: "CAPS_UNAVAILABLE", message: "暂时无法确认同步权限，请稍后重试" });
          message.ack();
          return;
        }

        // Idempotency guard for cron-triggered syncs: the producer spreads
        // each due batch over SYNC_SPREAD_SECONDS (> the 15min cron period), so
        // intervening cron runs re-enqueue a subscription whose delayed message
        // has not executed yet. Re-check due-ness here so only the first delivery
        // syncs and later duplicates no-op — preventing a subscription from being
        // synced several times per interval and multiplying upstream CQU traffic.
        // Manual/initial refreshes skip this guard.
        if (trigger === "cron" && !isDue(sub.lastSyncedAt, capsSyncInterval(caps), Date.now())) {
          console.log(
            JSON.stringify({
              event: "queue.schedule_sync.skip_not_due",
              subscriptionId,
              message: "Already synced within interval; dropping duplicate",
            }),
          );
          await succeedTarget(sub.id);
          message.ack();
          return;
        }

        // 外部订阅 HARD-SKIP(Option A,无条件):本架构没有外部课表的 harvest 路径
        // ——瑞数化后 external `{type}/table-detail` POST 同属写专守、无可自动 fire 的
        // 深链,该能力已在本 PR 移除(详见 config/external-availability.ts)。外部订阅
        // 绝不可走个人 harvest 路径:否则 fetchPersonalHarvest + buildPersonalSyncResult
        // 会把订阅主人(owner)自己的个人课表写进这条对外公开链接,污染数据。因此无论
        // EXTERNAL_DISABLED 真假都直接 ack 跳过(不 harvest、不改 lastSyncedAt,数据冻结
        // 在最后状态)。EXTERNAL_DISABLED 仅控制面向用户的提示/守卫,不参与此处判断;
        // 重新启用外部需未来跨仓任务重建其 harvest/search 路径。
        if (EXTERNAL_SOURCE_TYPES.has(sub.sourceType)) {
          console.log(
            JSON.stringify({
              event: "queue.schedule_sync.skip_external_frozen",
              subscriptionId,
              sourceType: sub.sourceType,
              message: "External subscription has no harvest path; acking without sync",
            }),
          );
          await failTarget(sub.id, {
            code: "EXTERNAL_SYNC_UNAVAILABLE",
            message: "外部订阅同步暂不可用",
          });
          message.ack();
          return;
        }

        if (trigger !== "manual" && trigger !== "admin") {
          const admission = sub.harvestRetryAt > Date.now()
            ? "paused" : await admitPersonalHarvest(env.DB, runId);
          if (admission === "paused") {
            await failTarget(sub.id, { code: "HARVEST_PAUSED", message: "学校系统暂时不可用，稍后自动重试" });
            message.ack();
            return;
          }
          probe = admission === "probe";
        }

        if (sub.sourceType === "personal") {
          syncTargetIds = [sub.id];
          const result = await executePersonalSync(env, sub, runId, deadlineAt, probe);
          if (result.committed) {
            captureCommittedSuccess(sub.id);
            try {
              await processBatchPersonalNotification(userId, result.data, caps);
            } catch {
              console.error(JSON.stringify({
                event: "queue.schedule_notification.processing_failed",
                userId,
                reason: "notification_processing_failed",
              }));
            }
          }
          if (probe && result.committed) await acknowledgeTerminal("success");
          else message.ack();
          return;
        }

        // One personal harvest returns both courses and exams. Materialize that
        // result into every existing personal view (all/courses/exams) so clicking
        // any one of the trio never causes another upstream request.
        const personalSubs = await db
          .select({
            id: subscriptions.id,
            sourceType: subscriptions.sourceType,
            sourceId: subscriptions.sourceId,
            sessionName: subscriptions.sessionName,
            syncRunId: subscriptions.syncRunId,
          })
          .from(subscriptions)
          .where(and(
            eq(subscriptions.userId, userId),
            inArray(subscriptions.sourceType, [...PERSONAL_SOURCE_TYPES]),
          ));
        const runTargets = personalSubs
          .filter(target => target.syncRunId === runId)
          .map(target => target.id);
        syncTargetIds = runTargets.length > 0 ? runTargets : [subscriptionId];
        await Promise.all(
          syncTargetIds
            .filter(targetId => targetId !== subscriptionId)
            .map(targetId => markSyncRunning(db, targetId, runId!, new Date(runningAt).toISOString(), attempt)),
        );

        const { ctx, data: personalData } = await fetchBatchPersonalHarvest(userId, probe);
        // ICS UID namespace: the harvest path has no 学号, but sub.sourceId is
        // pinned to the auth user.id for personal subs (see routes/v2/subscriptions
        // "pin it to the trusted auth user.id"), so it is per-user-stable and
        // deterministic per subscription — the property the ICS UID requires.
        // Using ctx.semesterInfo.id (the term/semester id, e.g. "1060") would be
        // identical for every user in a semester and collide UIDs across users.
        const uidNamespace = sub.sourceId;
        const ics = preGenerateIcs(personalData, uidNamespace);
        const committed = await Promise.all(personalSubs.map(target => applySyncResult(
          db,
          target.id,
          buildPersonalSyncResult(target.sourceType, personalData, ics),
          ctx,
          { sessionName: target.sessionName },
          target.syncRunId === runId ? runId : undefined,
        )));
        personalSubs.forEach((target, index) => {
          if (committed[index] && target.syncRunId === runId) captureCommittedSuccess(target.id);
        });
        try {
          await processBatchPersonalNotification(userId, personalData, caps);
        } catch {
          console.error(JSON.stringify({
            event: "queue.schedule_notification.processing_failed",
            userId,
            reason: "notification_processing_failed",
          }));
        }

        console.log(
          JSON.stringify({
            event: "queue.schedule_sync.subscription_synced",
            subscriptionId,
            sourceType: sub.sourceType,
            message: "Subscription synced",
          }),
        );

        if (probe && personalSubs.some((target, index) => committed[index] && target.syncRunId === runId)) {
          await acknowledgeTerminal("success");
        } else message.ack();
      } catch (e) {
        if (e instanceof HarvestError) {
          const failure = publicSyncFailure(e);
          if (runId && SESSION_RECOVERY_RETRY_CODES.has(failure.code)) {
            const recoveryAttempt = await claimSessionRecoveryAttempt(
              env.DB,
              syncTargetIds[0],
              runId,
            );
            if (recoveryAttempt === null) {
              message.ack();
              return;
            }
            sessionRecoveryAttempts = recoveryAttempt;
            const delaySeconds = sessionRecoveryRetryDelay(
              failure.code,
              runFirstRequestedAt,
              Date.now(),
              recoveryAttempt,
            );
            // Capacity retries and duplicate deliveries also consume the queue's
            // retry limit; the separate recovery counter must not outlive it.
            if (delaySeconds !== null && attempt < CAPACITY_RETRY_MAX_ATTEMPTS) {
              await Promise.all(syncTargetIds.map(targetId =>
                markSyncRetrying(db, targetId, runId!, failure, delaySeconds)));
              console.warn(JSON.stringify({
                event: "queue.schedule_sync.session_recovery_retry",
                subscriptionId,
                attempt,
                recoveryAttempt,
                execution_duration_ms: Date.now() - executionStartedAt!,
                delaySeconds,
                error: failure.code,
                message: "CQU session is recovering; scheduling bounded retry",
              }));
              message.retry({ delaySeconds });
              return;
            }
            const exhaustedFailure = {
              code: failure.code,
              message: "登录状态暂未恢复，本次同步已结束，请稍后重试",
            };
            await Promise.all(syncTargetIds.map(targetId => failTarget(targetId, exhaustedFailure)));
            console.warn(JSON.stringify({
              event: "queue.schedule_sync.session_recovery_exhausted",
              subscriptionId,
              attempt,
              recoveryAttempt,
              error: failure.code,
              message: "Session recovery budget exhausted; keeping cached calendar",
            }));
            message.ack();
            return;
          }
          // Capacity-wait branch, checked BEFORE the generic transient retry:
          // a busy browser pool is a capacity signal, so the run waits with
          // its own bounded 60-90s backoff
          // (platform max_retries=45 gives it room; ordinary failures still
          // stop after the 3 code-level delays below). The wait is bounded by
          // the run's FIRST request time (45 min) AND the attempt count, so
          // every message has a definite end. The stable code (not any
          // English error text) decides the branch.
          if (runId && CAPACITY_RETRY_CODES.has(failure.code)) {
            const now = Date.now();
            const delaySeconds = capacityRetryDelay(
              failure.code,
              runFirstRequestedAt,
              now,
              attempt,
              Math.random() * 30,
            );
            if (delaySeconds !== null) {
              const waitFailure = capacityWaitFailure(e);
              await Promise.all(syncTargetIds.map(targetId =>
                markSyncRetrying(db, targetId, runId!, waitFailure, delaySeconds)));
              console.warn(JSON.stringify({
                event: "queue.schedule_sync.capacity_retry",
                subscriptionId,
                attempt,
                delaySeconds,
                error: failure.code,
                message: "Browser capacity full; scheduling bounded retry",
              }));
              message.retry({ delaySeconds });
              return;
            }
            const capacityInputsValid = Number.isFinite(runFirstRequestedAt)
              && now >= runFirstRequestedAt
              && Number.isInteger(attempt)
              && attempt >= 1;
            if (capacityInputsValid) {
              // Window/attempt budget exhausted: fail THIS run terminally and
              // ack — the row stops showing "排队中", the existing calendar is
              // kept, and the run never falls into another (unbounded) retry
              // branch. The next cron run or a manual refresh starts fresh.
              await Promise.all(syncTargetIds.map(targetId => failTarget(targetId, failure)));
              console.warn(JSON.stringify({
                event: "queue.schedule_sync.capacity_exhausted",
                subscriptionId,
                attempt,
                error: failure.code,
                message: "Capacity wait budget exhausted; failing this sync run",
              }));
              message.ack();
              return;
            }
            // Missing/invalid run start time: fall through to the original
            // finite retry below instead of waiting without a bound.
          }
          // The RPC may hide a failing supplemental GET behind HARVEST_TRANSIENT.
          // Allow one quick retry, then rely on cross-run backoff. A probe is one shot.
          const background = trigger !== "manual" && trigger !== "admin";
          const retryLimit = background && failure.code === "HARVEST_TRANSIENT"
            ? 1 : SYNC_RETRY_DELAYS_SECONDS.length;
          if (runId && !probe && isRetryableSyncFailure(e) && attempt <= retryLimit) {
            const delaySeconds = SYNC_RETRY_DELAYS_SECONDS[attempt - 1];
            await Promise.all(syncTargetIds.map(targetId =>
              markSyncRetrying(db, targetId, runId!, failure, delaySeconds)));
            console.warn(JSON.stringify({
              event: "queue.schedule_sync.harvest_retry",
              subscriptionId,
              attempt,
              delaySeconds,
              error: failure.code,
              message: "Transient harvest failure; scheduling retry",
            }));
            message.retry({ delaySeconds });
            return;
          }
          // User-action errors such as NEEDS_REAUTH keep the existing hourly recheck.
          const retryAt = background && (isRetryableSyncFailure(e) || failure.code === "HARVEST_SUPPLEMENT_UNAUTHORIZED")
            ? Date.now() + harvestBackoffMs(previousFailures) : undefined;
          const wins = await Promise.all(syncTargetIds.map(targetId => failTarget(targetId, failure, retryAt)));
          console.warn(
            JSON.stringify({
              event: "queue.schedule_sync.harvest_failed",
              subscriptionId,
              error: failure.code,
              attempt,
              message: "Harvest failed permanently or retries exhausted",
            }),
          );
          if (wins.some(Boolean)) await acknowledgeTerminal("error", failure.code);
          else message.ack();
          return;
        }
        const failure = publicSyncFailure(e);
        if (runId && !probe && attempt <= SYNC_RETRY_DELAYS_SECONDS.length) {
          const delaySeconds = SYNC_RETRY_DELAYS_SECONDS[attempt - 1];
          await Promise.all(syncTargetIds.map(targetId =>
            markSyncRetrying(db, targetId, runId!, failure, delaySeconds)));
          console.error(JSON.stringify({
            event: "queue.schedule_sync.retry",
            subscriptionId,
            attempt,
            delaySeconds,
            error: failure.code,
            message: "Schedule sync failed; scheduling retry",
          }));
          message.retry({ delaySeconds });
          return;
        }
        if (runId) await Promise.all(syncTargetIds.map(targetId => failTarget(targetId, failure)));
        captureScheduleException(env, lifecycle, e, {
          component: "schedule-sync",
          subscription_id: subscriptionId,
          run_id: runId,
          trigger: trigger ?? "admin",
        }, userId);
        console.error(
          JSON.stringify({
            event: "queue.schedule_sync.failed",
            subscriptionId,
            error: failure.code,
            message: "Schedule sync failed",
          }),
        );
        message.ack();
      }
    }),
  );
  // A successful handler implicitly acknowledges every unmarked message.
  // Give failed state writes an explicit backoff before propagating the error;
  // the platform's implicit retry otherwise has no delay and can exhaust the
  // retry budget during a short D1 outage. Other messages keep their decisions.
  results.forEach((result, index) => {
    if (result.status !== "rejected") return;
    const message = batch.messages[index];
    const delaySeconds = SYNC_RETRY_DELAYS_SECONDS[
      Math.min((message.attempts ?? 1) - 1, SYNC_RETRY_DELAYS_SECONDS.length - 1)
    ];
    message.retry({ delaySeconds });
  });
  const rejected = results.find((result) => result.status === "rejected");
  if (rejected) throw rejected.reason;
}
