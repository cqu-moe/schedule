import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../types";
import type { CalendarCaps } from "./auth-rpc";
import { putCalendarCaps, readCalendarCaps } from "./calendar-caps";

const CAPS: CalendarCaps = {
  sync: true, external: true, share: true, change_notification: false,
  sub_limit: 10, share_limit: 20, sync_interval: 60, manual_refresh: 20,
};
const USER = "caps-user";
const KEY = `caps:${USER}`;
const TTL = { expirationTtl: 600 };

type GetCaps = NonNullable<Env["AUTH"]["getCaps"]>;
function harness(getCaps: GetCaps | undefined, cache: Env["CACHE"] = env.CACHE): Env {
  return {
    ...env, CACHE: cache, CALENDAR_CLIENT_ID: "client-id", CALENDAR_CLIENT_SECRET: "client-secret",
    AUTH: { getCaps } as unknown as Env["AUTH"],
  };
}

describe("calendar caps cache", () => {
  beforeEach(async () => { await env.CACHE.delete(KEY); });
  afterEach(() => { vi.restoreAllMocks(); });

  it("stores under the shared key with the revocation-SLO TTL", async () => {
    const cache = { put: vi.fn().mockResolvedValue(undefined) };
    await putCalendarCaps(harness(undefined, cache as unknown as Env["CACHE"]), USER, CAPS);
    expect(cache.put).toHaveBeenCalledWith(KEY, JSON.stringify(CAPS), TTL);
  });

  it("propagates a store failure so each caller applies its own semantics", async () => {
    const cache = { put: vi.fn().mockRejectedValue(new Error("kv write down")) };
    await expect(putCalendarCaps(harness(undefined, cache as unknown as Env["CACHE"]), USER, CAPS)).rejects.toThrow("kv write down");
  });

  it("reads a cached entry without calling the authority", async () => {
    await env.CACHE.put(KEY, JSON.stringify(CAPS));
    const getCaps = vi.fn();
    expect(await readCalendarCaps(harness(getCaps as GetCaps), USER)).toEqual(CAPS);
    expect(getCaps).not.toHaveBeenCalled();
  });

  it("refreshes from the authority on a miss, passes client credentials, and re-caches", async () => {
    const getCaps = vi.fn().mockResolvedValue({ calendar: CAPS });
    expect(await readCalendarCaps(harness(getCaps), USER)).toEqual(CAPS);
    expect(getCaps).toHaveBeenCalledWith({ clientId: "client-id", clientSecret: "client-secret", userId: USER });
    expect(await env.CACHE.get(KEY, "json")).toEqual(CAPS);
  });

  it("falls through to the authority when the cache read throws", async () => {
    const cache = { get: vi.fn().mockRejectedValue(new Error("kv down")), put: vi.fn().mockResolvedValue(undefined) };
    const getCaps = vi.fn().mockResolvedValue({ calendar: CAPS });
    expect(await readCalendarCaps(harness(getCaps, cache as unknown as Env["CACHE"]), USER)).toEqual(CAPS);
    expect(getCaps).toHaveBeenCalledOnce();
    expect(cache.put).toHaveBeenCalledWith(KEY, JSON.stringify(CAPS), TTL);
  });

  it("keeps the authority result when the re-cache write fails, as the original cron did", async () => {
    const cache = { get: vi.fn().mockResolvedValue(null), put: vi.fn().mockRejectedValue(new Error("kv write down")) };
    const getCaps = vi.fn().mockResolvedValue({ calendar: CAPS });
    expect(await readCalendarCaps(harness(getCaps, cache as unknown as Env["CACHE"]), USER)).toEqual(CAPS);
    expect(getCaps).toHaveBeenCalledOnce();
  });

  it("returns null when the authority throws, returns null, or is absent", async () => {
    const throwing = vi.fn().mockRejectedValue(new Error("rpc down"));
    expect(await readCalendarCaps(harness(throwing), USER)).toBeNull();
    const nullResult = vi.fn().mockResolvedValue(null);
    expect(await readCalendarCaps(harness(nullResult), USER)).toBeNull();
    expect(await readCalendarCaps(harness(undefined), USER)).toBeNull();
    expect(await env.CACHE.get(KEY)).toBeNull();
  });
});
