import { describe, expect, it, vi } from "vitest";
import { readPersonalRefreshQuota } from "./personal-refresh-quota";

function makeCache() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
  };
}

const asCache = (cache: ReturnType<typeof makeCache>) => cache as unknown as KVNamespace;

describe("personal daily refresh quota", () => {
  it("counts an accepted refresh under the China calendar day key", async () => {
    const cache = makeCache();
    cache.store.set("refresh:user-a:2026-11-30", "3");

    const quota = await readPersonalRefreshQuota(
      asCache(cache),
      "user-a",
      5,
      new Date("2026-11-30T15:59:59.999Z"),
    );
    expect(quota.exhausted).toBe(false);
    await quota.recordQueued();

    expect(cache.get).toHaveBeenCalledWith("refresh:user-a:2026-11-30");
    expect(cache.put).toHaveBeenCalledWith("refresh:user-a:2026-11-30", "4", { expirationTtl: 90_000 });
    expect(cache.store.get("refresh:user-a:2026-11-30")).toBe("4");
  });

  it("rolls to a fresh counter at China midnight", async () => {
    const cache = makeCache();
    cache.store.set("refresh:user-a:2026-11-30", "5");

    const beforeMidnight = await readPersonalRefreshQuota(asCache(cache), "user-a", 5, new Date("2026-11-30T15:59:59.999Z"));
    const afterMidnight = await readPersonalRefreshQuota(asCache(cache), "user-a", 5, new Date("2026-11-30T16:00:00.000Z"));
    expect(beforeMidnight.exhausted).toBe(true);
    expect(afterMidnight.exhausted).toBe(false);

    await afterMidnight.recordQueued();
    expect(cache.put).toHaveBeenCalledWith("refresh:user-a:2026-12-01", "1", { expirationTtl: 90_000 });
    expect(cache.store.get("refresh:user-a:2026-11-30")).toBe("5");
  });

  it("treats a missing or malformed counter as no usage", async () => {
    const cache = makeCache();
    const missing = await readPersonalRefreshQuota(asCache(cache), "user-a", 1);
    expect(missing.exhausted).toBe(false);

    cache.store.set("refresh:user-a:2026-11-30", "not-a-number");
    const malformed = await readPersonalRefreshQuota(asCache(cache), "user-a", 1, new Date("2026-11-30"));
    expect(malformed.exhausted).toBe(false);
  });

  it("reports exhaustion at the granted limit without writing", async () => {
    const cache = makeCache();
    cache.store.set("refresh:user-a:2026-11-30", "5");

    const quota = await readPersonalRefreshQuota(asCache(cache), "user-a", 5, new Date("2026-11-30T00:00:00.000Z"));
    expect(quota.exhausted).toBe(true);
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("never reads or writes KV for an unlimited quota", async () => {
    const cache = makeCache();

    const quota = await readPersonalRefreshQuota(asCache(cache), "user-a", null);
    expect(quota.exhausted).toBe(false);
    await quota.recordQueued();

    expect(cache.get).not.toHaveBeenCalled();
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("treats a zero quota as exhausted", async () => {
    const cache = makeCache();
    const quota = await readPersonalRefreshQuota(asCache(cache), "user-a", 0);
    expect(quota.exhausted).toBe(true);
  });

  it("surfaces a KV read failure to the caller", async () => {
    const cache = makeCache();
    cache.get.mockRejectedValueOnce(new Error("kv unavailable"));
    await expect(readPersonalRefreshQuota(asCache(cache), "user-a", 5)).rejects.toThrow("kv unavailable");
  });

  it("keeps the refresh accepted when the KV write fails", async () => {
    const cache = makeCache();
    cache.put.mockRejectedValueOnce(new Error("kv unavailable"));

    const quota = await readPersonalRefreshQuota(asCache(cache), "user-a", 5);
    await expect(quota.recordQueued()).resolves.toBeUndefined();
  });
});
