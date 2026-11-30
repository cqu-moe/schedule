import { and, eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { notificationState } from "../db/schema";
import type { PersonalScheduleData } from "../domain/schedule";
import type { Env } from "../types";
import type { ScheduleNotificationMessageV1 } from "../types/queues";
import { createScheduleNotificationMessages } from "./schedule-email";
import {
  createNotificationId,
  diffFutureSchedule,
  hashSchedule,
  normalizeSchedule,
  parseScheduleSnapshot,
} from "./schedule-notifications";

interface PendingScheduleNotification {
  snapshotJson: string;
  snapshotHash: string;
  messages: ScheduleNotificationMessageV1[];
  nextIndex: number;
}

export async function processPersonalNotification(
  env: Env,
  userId: string,
  data: PersonalScheduleData,
  eligible: boolean,
): Promise<void> {
  const db = drizzle(env.DB);
  const now = new Date();
  const snapshot = normalizeSchedule(data);
  const snapshotJson = JSON.stringify(snapshot);
  const snapshotHash = await hashSchedule(snapshot);
  const state = await db.select().from(notificationState).where(eq(notificationState.userId, userId)).get();

  let previousHash = state?.snapshotHash ?? null;
  let expectedPending = state?.pendingNotificationJson ?? null;
  const advanceBaseline = async () => {
    const timestamp = now.toISOString();
    if (!state) {
      await db.insert(notificationState).values({
        userId, enabled: false, snapshotJson, snapshotHash, createdAt: timestamp, updatedAt: timestamp,
      }).onConflictDoNothing();
      return;
    }
    await db.update(notificationState).set({
      snapshotJson, snapshotHash, pendingNotificationJson: null, updatedAt: timestamp,
    }).where(and(
      eq(notificationState.userId, userId),
      eq(notificationState.enabled, state.enabled),
      previousHash ? eq(notificationState.snapshotHash, previousHash) : isNull(notificationState.snapshotHash),
      expectedPending ? eq(notificationState.pendingNotificationJson, expectedPending) : isNull(notificationState.pendingNotificationJson),
    )).run();
  };

  if (!state?.enabled || !eligible) {
    await advanceBaseline();
    return;
  }

  const flush = async (serialized: string): Promise<PendingScheduleNotification | null> => {
    try {
      const pending = JSON.parse(serialized) as PendingScheduleNotification;
      let expected = serialized;
      for (let index = pending.nextIndex; index < pending.messages.length; index += 1) {
        await env.SCHEDULE_NOTIFICATION_QUEUE.send(pending.messages[index]);
        pending.nextIndex = index + 1;
        const progress = JSON.stringify(pending);
        const saved = await db.update(notificationState).set({ pendingNotificationJson: progress })
          .where(and(
            eq(notificationState.userId, userId),
            eq(notificationState.pendingNotificationJson, expected),
            // issue #98: a disable that lands after the batch was claimed must stop
            // the remaining shards; the CAS guards on enabled, caps are re-checked
            // at the entry gate of every (re)run.
            eq(notificationState.enabled, true),
          )).run();
        if (!saved.meta.changes) return null;
        expected = progress;
      }
      const result = await db.update(notificationState).set({
        snapshotJson: pending.snapshotJson, snapshotHash: pending.snapshotHash,
        pendingNotificationJson: null, updatedAt: now.toISOString(),
      }).where(and(eq(notificationState.userId, userId), eq(notificationState.pendingNotificationJson, expected))).run();
      if (!result.meta.changes) return null;
      console.log(JSON.stringify({ event: "queue.schedule_notification.enqueued", userId, parts: pending.messages.length }));
      return pending;
    } catch {
      console.error(JSON.stringify({ event: "queue.schedule_notification.enqueue_failed", userId, reason: "queue_send_failed" }));
      return null;
    }
  };

  let previous = parseScheduleSnapshot(state.snapshotJson);
  if (state.pendingNotificationJson) {
    const delivered = await flush(state.pendingNotificationJson);
    if (!delivered) return;
    previous = parseScheduleSnapshot(delivered.snapshotJson);
    previousHash = delivered.snapshotHash;
    expectedPending = null;
  }
  if (!previous || !previousHash || previousHash === snapshotHash) {
    await advanceBaseline();
    return;
  }
  const diff = diffFutureSchedule(previous, snapshot, now);
  if (!diff.total) {
    await advanceBaseline();
    return;
  }

  const notificationId = await createNotificationId(userId, previousHash, snapshotHash);
  const pending: PendingScheduleNotification = {
    snapshotJson, snapshotHash, nextIndex: 0,
    messages: createScheduleNotificationMessages(diff, now, userId, notificationId),
  };
  const serialized = JSON.stringify(pending);
  // Freeze dates, partitioning and timestamps before the first enqueue so retries reuse identical Resend keys and bodies.
  const claimed = await db.update(notificationState).set({ pendingNotificationJson: serialized })
    .where(and(eq(notificationState.userId, userId), eq(notificationState.snapshotHash, previousHash), eq(notificationState.enabled, true), isNull(notificationState.pendingNotificationJson))).run();
  if (claimed.meta.changes) await flush(serialized);
}
