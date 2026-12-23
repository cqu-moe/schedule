import { env, applyD1Migrations } from "cloudflare:test";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { seedPersonal, resetPersonalData, readPersonalRows } from "../../tests/fixtures/personal-subscriptions";
import { enqueueScheduleSync, processScheduleSyncBatch } from "./schedule-sync";
import { claimSubscriptionRun } from "../services/sync-status";
import { readPersonalPause } from "../services/personal-harvest-pause";
import * as telemetry from "../lib/posthog";
import type { Env } from "../types";
import type { ScheduleSyncMessage } from "../types/queues";

const HOUR = 3600_000;
const START = Date.UTC(2026, 11, 1);
const transient = { error: "HARVEST_TRANSIENT" };
const unauthorized = {
  captures: [],
  fetches: [{ url: "https://my.cqu.edu.cn/api/resourceapi/session/list", status: 401, body: "" }],
};
const success = {
  captures: [
    { url: "my-table-detail", status: 200, body: '{"classTimetableVOList":[]}' },
    { url: "session/info-detail", status: 200, body: '{"curSessionId":"term"}' },
  ],
  fetches: [
    { url: "https://my.cqu.edu.cn/api/resourceapi/session/list", status: 200,
      body: '{"sessionVOList":[{"id":"term","beginDate":"2026-09-01"}]}' },
    { url: "get-student-exam-list", status: 200, body: '{"status":"success","data":{"content":[]}}' },
  ],
};

beforeAll(() => applyD1Migrations(env.DB, env.TEST_MIGRATIONS));
beforeEach(async () => {
  await resetPersonalData(env.DB);
  await env.DB.prepare("DELETE FROM personal_harvest_pause").run();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Delivery = { body: ScheduleSyncMessage; attempts: number; at: number };
async function setup(count: number) {
  const pending: Delivery[] = [];
  const rpc = vi.fn().mockResolvedValue(transient);
  const testEnv = {
    ...env, PERSONAL_SUBSCRIPTION_MODE: "enabled", AUTH: { cquHarvest: rpc },
    SCHEDULE_SYNC_QUEUE: {
      sendBatch: async (items: { body: ScheduleSyncMessage; delaySeconds: number }[]) => {
        for (const { body, delaySeconds } of items) {
          pending.push({ body, attempts: 1, at: Date.now() + delaySeconds * 1000 });
        }
      },
    },
  } as unknown as Env;
  for (let i = 0; i < count; ++i) {
    const user = `test-${i}`;
    await seedPersonal(env.DB, user);
    await env.CACHE.put(`caps:${user}`, JSON.stringify({ sync: true, share: false, sync_interval: 1440 }));
  }
  const cron = () => enqueueScheduleSync(testEnv);
  async function deliver({ body, attempts }: Delivery) {
    const retry = vi.fn(({ delaySeconds }: { delaySeconds: number }) => {
      pending.push({ body, attempts: attempts + 1, at: Date.now() + delaySeconds * 1000 });
    });
    const ack = vi.fn();
    await processScheduleSyncBatch({ messages: [{ body, attempts, retry, ack }] } as unknown as
      MessageBatch<ScheduleSyncMessage>, testEnv);
    expect(ack.mock.calls.length + retry.mock.calls.length).toBe(1);
    return { retry, ack };
  }
  return { rpc, cron, deliver, pending };
}

it("uses explicit supplemental 401s only, doubles terminal delays up to 24h and resets on success", async () => {
  const { rpc, cron, deliver, pending } = await setup(1);
  rpc.mockResolvedValue(unauthorized);
  await env.DB.prepare("UPDATE subscriptions SET ics_content='old',courses_json='[]'").run();
  for (const [index, hours] of [2, 4, 8, 24, 24].entries()) {
    await Promise.all([cron(), cron()]);
    expect(pending).toHaveLength(1);
    const job = pending.shift()!;
    const { ack } = await deliver(job);
    expect(ack).toHaveBeenCalledOnce();
    const until = Date.now() + hours * HOUR;
    const [row] = await readPersonalRows(env.DB, "test-0");
    expect(row).toMatchObject({
      syncStatus: "error", syncErrorCode: "HARVEST_SUPPLEMENT_UNAUTHORIZED",
      harvestFailures: index + 1, harvestRetryAt: until, icsContent: "old", coursesJson: "[]",
    });
    await deliver(job);
    vi.setSystemTime(until - 1);
    await cron();
    expect(pending).toHaveLength(0);
    expect(rpc).toHaveBeenCalledTimes(index + 1);
    expect(await readPersonalPause(env.DB)).toBeNull();
    vi.setSystemTime(until);
  }
  rpc.mockResolvedValue(success);
  await cron();
  await deliver(pending.shift()!);
  expect((await readPersonalRows(env.DB, "test-0"))[0]).toMatchObject({
    syncStatus: "success", harvestFailures: 0, harvestRetryAt: 0, coursesJson: "[]",
  });
  await cron();
  expect(pending).toHaveLength(0);
});

it("does not let duplicates reset the current attempt, shorten its delay, or replace a newer run", async () => {
  const { rpc, cron, deliver, pending } = await setup(1);
  await cron();
  const first = pending.shift()!;
  const retry = (await deliver(first)).retry;
  expect(retry).toHaveBeenCalledWith({ delaySeconds: 30 });
  const next = pending.shift()!;
  await deliver(first);
  await deliver(next);
  expect(rpc).toHaveBeenCalledOnce();
  vi.setSystemTime(next.at);
  await Promise.all([deliver(next), deliver(next)]);
  const [row] = await readPersonalRows(env.DB, "test-0");
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(row).toMatchObject({ syncStatus: "error", syncErrorCode: "HARVEST_TRANSIENT", harvestFailures: 1 });
  const manual = await claimSubscriptionRun(env.DB, row.id, "manual", new Date().toISOString());
  expect(manual.kind).toBe("accepted");
  await deliver(next);
  expect(rpc).toHaveBeenCalledTimes(2);
});

it("leaves manual retry and cooldown budgets independent of the background streak", async () => {
  const { rpc, cron, deliver, pending } = await setup(1);
  await cron();
  rpc.mockResolvedValueOnce(unauthorized);
  await deliver(pending.shift()!);
  const [before] = await readPersonalRows(env.DB, "test-0");
  const claim = await claimSubscriptionRun(env.DB, before.id, "manual", new Date().toISOString());
  if (claim.kind !== "accepted") throw new Error("manual refresh blocked by automatic wait");
  pending.push({ body: { subscriptionId: before.id, userId: before.userId, runId: claim.runId, trigger: "manual" },
    attempts: 1, at: START });
  for (const seconds of [0, 30, 150, 450]) {
    const next = pending.shift()!;
    expect(next.at).toBe(START + seconds * 1000);
    vi.setSystemTime(next.at);
    await deliver(next);
  }
  expect(pending).toHaveLength(0);
  expect((await readPersonalRows(env.DB, "test-0"))[0]).toMatchObject({
    syncStatus: "error", harvestFailures: 1, harvestRetryAt: before.harvestRetryAt, manualRefreshAt: claim.requestedAt,
  });
});

it("does not turn a 503 or a rejected transport into a supplemental 401", async () => {
  const { rpc, cron, deliver, pending } = await setup(2);
  rpc.mockResolvedValueOnce({ captures: [], fetches: [{ ...unauthorized.fetches[0], status: 503 }] })
    .mockRejectedValueOnce(new Error("test transport detail"));
  await cron();
  for (const job of pending.splice(0)) {
    expect((await deliver(job)).retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    const [row] = await readPersonalRows(env.DB, job.body.userId);
    expect(row.syncErrorCode).toBe(job.body.userId === "test-0" ? "HARVEST_FAILED" : "HARVEST_RPC_UNAVAILABLE");
    expect(row.syncErrorMessage).not.toContain("test transport detail");
  }
});

it("keeps unrelated accounts running and does not combine unlike failures or expired evidence", async () => {
  const { rpc, cron, deliver, pending } = await setup(5);
  await cron();
  for (const reply of [unauthorized, transient, { error: "NEEDS_REAUTH" }, success, unauthorized]) {
    if (pending.length === 1) vi.setSystemTime(START + HOUR);
    rpc.mockResolvedValueOnce(reply);
    await deliver({ ...pending.shift()!, attempts: 4 });
    expect(await readPersonalPause(env.DB)).toBeNull();
  }
  expect((await readPersonalRows(env.DB, "test-3"))[0].syncStatus).toBe("success");
  expect(rpc).toHaveBeenCalledTimes(5);
});

it("keeps a background recovery or capacity wait on the same probe lease", async () => {
  const { rpc, cron, deliver, pending } = await setup(2);
  await env.DB.prepare("INSERT INTO personal_harvest_pause(id,next_probe_at) VALUES (1,?)").bind(START).run();
  rpc.mockResolvedValueOnce({ error: "BROWSER_BUSY" })
    .mockResolvedValueOnce({ error: "TGT_EXPIRED" }).mockResolvedValueOnce(success);
  await cron();
  for (let index = 0; index < 3; ++index) {
    expect(pending).toHaveLength(1);
    const next = pending.shift()!;
    vi.setSystemTime(next.at);
    await deliver(next);
    if (index < 2) {
      expect(await readPersonalPause(env.DB)).toEqual({ next_probe_at: START + 2 * HOUR });
      expect(pending[0].body.runId).toBe(next.body.runId);
    }
  }
  expect(await readPersonalPause(env.DB)).toBeNull();
  expect(rpc).toHaveBeenCalledTimes(3);
});

it("pauses already queued work, admits one live probe, then resumes on a committed success", async () => {
  const { rpc, cron, deliver, pending } = await setup(6);
  const alerts = vi.spyOn(telemetry, "captureScheduleException");
  const events = vi.spyOn(telemetry, "captureScheduleEvent");
  await cron();
  rpc.mockResolvedValue(unauthorized);
  await Promise.all(pending.splice(0, 2).map(deliver));
  expect(await readPersonalPause(env.DB)).toEqual({ next_probe_at: START + 2 * HOUR });
  await deliver(pending.shift()!);
  expect(rpc).toHaveBeenCalledTimes(2);
  const [skipped] = await readPersonalRows(env.DB, "test-2");
  expect(skipped).toMatchObject({ syncErrorCode: "HARVEST_PAUSED", harvestFailures: 0 });
  const manual = await claimSubscriptionRun(env.DB, skipped.id, "manual", new Date().toISOString());
  if (manual.kind !== "accepted") throw new Error("expected a manual claim");
  rpc.mockResolvedValueOnce(success);
  await deliver({ body: { userId: skipped.userId, subscriptionId: skipped.id, runId: manual.runId, trigger: "manual" },
    attempts: 1, at: Date.now() });
  expect(rpc).toHaveBeenCalledTimes(3);
  expect(await readPersonalPause(env.DB)).not.toBeNull();
  vi.setSystemTime(START + 2 * HOUR);
  await Promise.all(pending.splice(0).map(deliver));
  expect(rpc).toHaveBeenCalledTimes(4);
  expect(await readPersonalPause(env.DB)).toEqual({ next_probe_at: START + 4 * HOUR });
  expect(alerts).toHaveBeenCalledOnce();
  expect(alerts.mock.calls[0][3]).toEqual({
    operation: "harvest", source_type: "personal", stage: "paused", error_code: "HARVEST_PAUSED",
  });
  vi.setSystemTime(START + 4 * HOUR);
  await cron();
  expect(pending).toHaveLength(1);
  const probe = pending.shift()!;
  await env.CACHE.put("harvest:direct-v1:" + probe.body.userId, '{"stale":true}');
  rpc.mockResolvedValue(success);
  await deliver(probe);
  await deliver(probe);
  expect(rpc).toHaveBeenCalledTimes(5);
  expect(await readPersonalPause(env.DB)).toBeNull();
  expect(events.mock.calls.filter(call => call[2] === "schedule_harvest_recovered")).toHaveLength(1);
  vi.setSystemTime(Date.now() + HOUR / 4);
  await cron();
  expect(pending.length).toBeGreaterThan(1);
});

it("repairs interrupted pause and recovery writes without replaying the actual harvest", async () => {
  const { rpc, cron, deliver, pending } = await setup(2);
  rpc.mockResolvedValue(unauthorized);
  await cron();
  await deliver(pending.shift()!);
  for (const operation of ["INSERT", "DELETE"]) {
    if (operation === "DELETE") {
      vi.setSystemTime((await readPersonalPause(env.DB))!.next_probe_at);
      rpc.mockResolvedValue(success);
      await cron();
    }
    await env.DB.prepare(`CREATE TRIGGER block_pause BEFORE ${operation} ON personal_harvest_pause
      BEGIN SELECT RAISE(FAIL, 'temporary failure'); END`).run();
    try {
      const { retry } = await deliver(pending.shift()!);
      expect(retry).toHaveBeenCalledWith({ delaySeconds: 60 });
    } finally {
      await env.DB.prepare("DROP TRIGGER block_pause").run();
    }
    const calls = rpc.mock.calls.length;
    const repair = pending.shift()!;
    vi.setSystemTime(repair.at);
    await deliver(repair);
    expect(rpc).toHaveBeenCalledTimes(calls);
    expect(Boolean(await readPersonalPause(env.DB))).toBe(operation === "INSERT");
  }
});

it("bounds a concurrent burst and deduplicates the pause signal across consumers", async () => {
  const { rpc, cron, deliver, pending } = await setup(7);
  const alerts = vi.spyOn(telemetry, "captureScheduleException");
  await cron();
  for (let round = 0; round < 2; round++) {
    await Promise.all(pending.splice(0).map(deliver));
    vi.setSystemTime(Date.now() + 30_000);
  }
  expect(rpc.mock.calls.length).toBeLessThanOrEqual(14);
  expect(alerts).toHaveBeenCalledOnce();
  expect(await readPersonalPause(env.DB)).not.toBeNull();
  await cron();
  expect(pending).toHaveLength(0);
});

it("compares 24h of uninterrupted HARVEST_TRANSIENT for seven due owners", async () => {
  const { rpc, cron, deliver, pending } = await setup(7);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const end = START + 24 * HOUR;
  // Previous policy: every 15 min, hourly floor from request, spread over 900s,
  // instant RPC failures and exact queue delays. All times are in [0h,24h).
  let oldCalls = 0;
  let nextDue = START;
  for (let tick = START; tick < end; tick += HOUR / 4) {
    if (tick >= nextDue) {
      for (let i = 0; i < 7; ++i) {
        const first = tick + i * Math.floor(900 / 7) * 1000;
        oldCalls += [0, 30, 150, 450].filter(seconds => first + seconds * 1000 < end).length;
      }
      nextDue = tick + HOUR;
    }
    // Run the actual producer + consumer against migrated D1 and mock Auth.
    vi.setSystemTime(tick);
    await cron();
    pending.sort((a, b) => a.at - b.at);
    while (pending.length && pending[0].at < tick + HOUR / 4) {
      const next = pending.shift()!;
      vi.setSystemTime(next.at);
      await deliver(next);
      pending.sort((a, b) => a.at - b.at);
    }
  }
  expect(oldCalls).toBe(672);
  expect(rpc).toHaveBeenCalledTimes(15); // 2 owners x 2 attempts, then 11 probes
}, 30_000);
