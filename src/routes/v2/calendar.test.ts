import { describe, it, expect, beforeAll, beforeEach, vi } from "vitest";
import { env, applyD1Migrations } from "cloudflare:test";
import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { subscriptions, calendarLinks } from "../../db/schema";
import { LINK_FORMATS } from "../../../shared/subscription";
import type { CalendarData } from "../../../shared/calendar";
import type { Env } from "../../types";
import * as telemetry from "../../lib/posthog";
import calendarV2 from "./calendar";

const db = drizzle(env.DB);

// ── App under test (public, no sessionMiddleware) ────────────────────────────
//
// The public endpoints are wrapped in `rateLimit("UNAUTH_LIMITER")`, a REAL
// limiter binding from `cloudflare:test` keyed on the `CF-Connecting-IP` header
// (limit 5 / 60s). With no header every request shares the "unknown" bucket and
// the suite trips 429 after the 5th call. Give each request a unique IP so each
// gets its own bucket and the limiter never interferes with assertions.

let ipCounter = 0;
function uniqueIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter % 254}.${ipCounter}`;
}

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.route("/", calendarV2);
  return {
    request(path: string, init: RequestInit = {}) {
      const headers = new Headers(init.headers);
      headers.set("CF-Connecting-IP", uniqueIp());
      return app.request(path, { ...init, headers }, env);
    },
  };
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const COURSES = [
  {
    name: "高等数学",
    lecturer: "张老师",
    room: "DS1417",
    position: "",
    day_of_week: 1,
    start_session: 1,
    end_session: 2,
    weeks: [1, 2, 3],
  },
];

const EXAMS = [
  {
    name: "高等数学期末",
    room: "DS1417",
    seat: 12,
    start_time: "2025-01-10T08:00:00.000Z",
    end_time: "2025-01-10T10:00:00.000Z",
  },
];

const SAMPLE_ICS = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR";

/** Insert a subscription row directly. */
async function insertSub(
  overrides: Partial<typeof subscriptions.$inferInsert> = {},
) {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await db.insert(subscriptions).values({
    id,
    userId: "userA",
    sourceType: "personal_all",
    sourceId: "20210001",
    sourceName: "我的课表",
    sessionName: "2024-2025学年第一学期",
    semesterStart: "2024-09-02",
    icsContent: SAMPLE_ICS,
    coursesJson: JSON.stringify(COURSES),
    examsJson: JSON.stringify(EXAMS),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
  return id;
}

/** Insert a calendar_links row directly; returns its token. */
async function insertLink(
  subscriptionId: string,
  formats: string[],
  overrides: Partial<typeof calendarLinks.$inferInsert> = {},
) {
  const id = crypto.randomUUID();
  const token = (overrides.token as string) ?? `tok-${id}`;
  const now = new Date().toISOString();
  await db.insert(calendarLinks).values({
    id,
    subscriptionId,
    token,
    formats: JSON.stringify(formats),
    isDefault: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
  return token;
}

// ── Schema setup ─────────────────────────────────────────────────────────────

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
});

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM calendar_links").run();
  await env.DB.prepare("DELETE FROM subscriptions").run();
});

// ── Default (all-format) link: every endpoint reachable ──────────────────────

describe("default (all-format) link", () => {
  it("reports delivery success and gated or corrupted-data failures without the token", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, ["ics"], { token: "delivery-token" });
    const corruptedSid = await insertSub({ sourceId: "corrupted-source", coursesJson: "{corrupted" });
    const corruptedToken = await insertLink(corruptedSid, ["origin_json"], {
      token: "corrupted-delivery-token",
    });
    const capture = vi.spyOn(telemetry, "captureScheduleEvent");
    try {
      const delivered = await buildApp().request(`/${token}/calendar.ics`);
      const rejected = await buildApp().request(`/${token}/origin.json`);
      const corrupted = await buildApp().request(`/${corruptedToken}/origin.json`);

      expect(delivered.status).toBe(200);
      expect(rejected.status).toBe(403);
      expect(corrupted.status).toBe(500);
      expect(capture).toHaveBeenCalledTimes(3);
      expect(capture.mock.calls.map((call) => call[2])).toEqual([
        "schedule_calendar_delivered",
        "schedule_calendar_delivered",
        "schedule_calendar_delivered",
      ]);
      expect(capture.mock.calls[0][4]).toMatchObject({
        actor_type: "system",
        trigger: "automatic",
        operation: "ics",
        outcome: "success",
        format: "ics",
        source_type: "personal_all",
      });
      expect(capture.mock.calls[1][4]).toMatchObject({
        actor_type: "system",
        trigger: "automatic",
        operation: "origin_json",
        outcome: "failure",
        format: "origin_json",
        error_code: "FORMAT_NOT_ALLOWED",
      });
      expect(capture.mock.calls[2][4]).toMatchObject({
        actor_type: "system",
        trigger: "automatic",
        operation: "origin_json",
        outcome: "failure",
        format: "origin_json",
        source_type: "personal_all",
        error_code: "DATA_CORRUPTED",
      });
      expect(JSON.stringify(capture.mock.calls.map((call) => call[4]))).not.toContain(token);
      expect(JSON.stringify(capture.mock.calls.map((call) => call[4]))).not.toContain(corruptedToken);
    } finally {
      capture.mockRestore();
    }
  });

  it("uses the stored personal view scope for every public format", async () => {
    const sid = await insertSub({
      sourceType: "personal",
      sourceId: "userA",
      isPersonal: true,
    });
    const token = await insertLink(sid, [...LINK_FORMATS], {
      personalViewType: "personal_courses",
    });
    for (const path of ["calendar.ics", "origin.json", "data.json", "data.csv", "view.json"]) {
      const response = await buildApp().request(`/${token}/${path}?view=personal_all`);
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(body).toContain("高等数学");
      expect(body).not.toContain("高等数学期末");
    }
  });

  it("GET /:token/calendar.ics → 200 ICS with correct headers", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], {
      token: "default",
      isDefault: true,
    });

    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/calendar; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="schedule.ics"',
    );
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
    expect(await res.text()).toBe(SAMPLE_ICS);
  });

  it("GET /:token/calendar.ics → 403 when the subscription is inactive (revoked)", async () => {
    const sid = await insertSub({ isActive: false });
    const token = await insertLink(sid, [...LINK_FORMATS], {
      token: "inactive-ics",
      isDefault: true,
    });
    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("SUBSCRIPTION_INACTIVE");
  });

  it("GET /:token/calendar.ics → 403 LINK_INACTIVE when a non-default link was reconciled inactive (share revoked)", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], {
      token: "share-revoked",
      isDefault: false,
      isActive: false,
    });
    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("LINK_INACTIVE");
  });

  it("GET /:token/calendar.ics → 200 for a DEFAULT link regardless of link is_active (gated by the subscription)", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], {
      token: "default-link-state",
      isDefault: true,
      isActive: false,
    });
    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(200);
  });

  it("GET /:token/calendar.ics → EMPTY_ICS when icsContent is null", async () => {
    const sid = await insertSub({ icsContent: null });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "empty" });

    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("BEGIN:VCALENDAR");
    expect(text).toContain("END:VCALENDAR");
  });

  it("GET /:token/origin.json → 200 raw courses + exams", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "origin" });

    const res = await buildApp().request(`/${token}/origin.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="origin.json"',
    );
    const body = (await res.json()) as { courses: unknown[]; exams: unknown[] };
    expect(body.courses).toEqual(COURSES);
    expect(body.exams).toEqual(EXAMS);
  });

  it("GET /:token/data.json → 200 formatted events + metadata", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "data" });

    const res = await buildApp().request(`/${token}/data.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="data.json"',
    );
    const body = (await res.json()) as {
      semester: string;
      semester_start: string;
      generated_at: string;
      events: { name: string; type: string }[];
    };
    expect(body.semester).toBe("2024秋");
    expect(body.semester_start).toBe("2024-09-02");
    expect(typeof body.generated_at).toBe("string");
    // 3 course occurrences + 1 exam = 4 events.
    expect(body.events.length).toBe(4);
    expect(body.events.some((e) => e.type === "exam")).toBe(true);
  });

  it("GET /:token/data.csv → 200 CSV", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "csv" });

    const res = await buildApp().request(`/${token}/data.csv`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="schedule.csv"',
    );
    const text = await res.text();
    expect(text).toContain("name,type,instructor");
    expect(text).toContain("高等数学");
  });

  it("GET /:token/view.json → 200 events (no attachment header)", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "view" });

    const res = await buildApp().request(`/${token}/view.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Content-Disposition")).toBeNull();
    const body = (await res.json()) as {
      semester: string;
      events: { name: string }[];
    };
    expect(body.semester).toBe("2024秋");
    expect(body.events.length).toBe(4);
  });

  it("view.json and data.json expose the same CalendarData events", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "parity" });
    const app = buildApp();

    const view = (await (await app.request(`/${token}/view.json`)).json()) as CalendarData;
    const data = (await (await app.request(`/${token}/data.json`)).json()) as CalendarData;

    expect(view).toEqual({ ...data, generated_at: expect.any(String) });
    expect(view.events.map((event) => event.type)).toEqual(["course", "course", "course", "exam"]);
    expect(view.events[3]).toMatchObject({ instructor: null, day_of_week: null, week: null });
  });

  it("keeps week-only classes outside timed events across calendar formats", async () => {
    const weekly = { kind: "week_only", name: "社会实践", weeks: [10], class_number: "000100-001" };
    const sid = await insertSub({
      sourceType: "admin_class", sourceVersion: 1, lastSyncedAt: new Date().toISOString(),
      coursesJson: JSON.stringify([...COURSES, weekly]), examsJson: null,
    });
    const token = await insertLink(sid, [...LINK_FORMATS]);
    const app = buildApp();
    for (const resource of ["view.json", "data.json"]) {
      const body = await (await app.request(`/${token}/${resource}`)).json<CalendarData>();
      expect(body.week_courses).toEqual([weekly]);
      expect(body.events.map(event => event.name)).toEqual(Array(3).fill("高等数学"));
    }
    expect(await (await app.request(`/${token}/origin.json`)).json()).toEqual({
      courses: COURSES, exams: [], week_courses: [weekly],
    });
    const csv = await (await app.request(`/${token}/data.csv`)).text();
    expect(csv).toContain("高等数学");
    expect(csv).not.toContain("社会实践");
  });

  it.each([{ weeks: null }, { weeks: [0] }, { name: 3 }, { instructor: {} }])(
    "rejects malformed week-only snapshots before rendering %j", async patch => {
      const sid = await insertSub({
        sourceType: "admin_class", sourceVersion: 1, lastSyncedAt: new Date().toISOString(),
        coursesJson: JSON.stringify([{ kind: "week_only", name: "社会实践", weeks: [10], ...patch }]),
      });
      const token = await insertLink(sid, ["web"]);
      const response = await buildApp().request(`/${token}/view.json`);
      expect(response.status).toBe(500);
      expect(await response.json()).toMatchObject({ detail: { error: { code: "DATA_CORRUPTED" } } });
    },
  );

  it("both JSON formats normalise a missing semester_start to an empty string", async () => {
    const sid = await insertSub({ semesterStart: null, sessionName: null });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "no-semester" });
    const app = buildApp();

    for (const resource of ["view.json", "data.json"]) {
      const body = (await (await app.request(`/${token}/${resource}`)).json()) as CalendarData;
      expect(body.semester).toBe("");
      expect(body.semester_start).toBe("");
    }
  });
});

// ── Format gating ────────────────────────────────────────────────────────────

describe("format gating", () => {
  it("web-only link: GET /:token/calendar.ics → 403 FORMAT_NOT_ALLOWED", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, ["web"], { token: "webonly" });

    const res = await buildApp().request(`/${token}/calendar.ics`);
    expect(res.status).toBe(403);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("FORMAT_NOT_ALLOWED");
  });

  it("web-only link: GET /:token/view.json → 200", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, ["web"], { token: "webonly2" });

    const res = await buildApp().request(`/${token}/view.json`);
    expect(res.status).toBe(200);
  });

  it("ics-only link: data.json/csv/origin.json/view.json all → 403", async () => {
    const sid = await insertSub();
    const token = await insertLink(sid, ["ics"], { token: "icsonly" });
    const app = buildApp();

    for (const path of ["origin.json", "data.json", "data.csv", "view.json"]) {
      const res = await app.request(`/${token}/${path}`);
      expect(res.status).toBe(403);
      const body = (await res.json()) as { detail: { error: { code: string } } };
      expect(body.detail.error.code).toBe("FORMAT_NOT_ALLOWED");
    }
    // ics itself is allowed.
    const ics = await app.request(`/${token}/calendar.ics`);
    expect(ics.status).toBe(200);
  });
});

// ── Unknown token → 404 (uniform, no enumeration) ────────────────────────────

describe("unknown token", () => {
  it("each endpoint → 404 for an unknown token", async () => {
    const app = buildApp();
    for (const path of [
      "calendar.ics",
      "origin.json",
      "data.json",
      "data.csv",
      "view.json",
    ]) {
      const res = await app.request(`/no-such-token/${path}`);
      expect(res.status).toBe(404);
      const body = (await res.json()) as { detail: { error: { code: string } } };
      expect(body.detail.error.code).toBe("NOT_FOUND");
    }
  });
});

// ── Corrupted stored JSON → 500 DATA_CORRUPTED ───────────────────────────────

describe("corrupted JSON", () => {
  it("data.json with bad coursesJson → 500 DATA_CORRUPTED", async () => {
    const sid = await insertSub({ coursesJson: "not json{{{" });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "bad" });

    const res = await buildApp().request(`/${token}/data.json`);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("DATA_CORRUPTED");
  });

  it("origin.json with bad examsJson → 500 DATA_CORRUPTED", async () => {
    const sid = await insertSub({ examsJson: "}}}bad" });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "bad2" });

    const res = await buildApp().request(`/${token}/origin.json`);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("DATA_CORRUPTED");
  });

  it("csv with bad coursesJson → 500 DATA_CORRUPTED", async () => {
    const sid = await insertSub({ coursesJson: "[oops" });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "bad3" });

    const res = await buildApp().request(`/${token}/data.csv`);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("DATA_CORRUPTED");
  });

  it("view.json with bad coursesJson → 500 DATA_CORRUPTED", async () => {
    const sid = await insertSub({ coursesJson: "x" });
    const token = await insertLink(sid, [...LINK_FORMATS], { token: "bad4" });

    const res = await buildApp().request(`/${token}/view.json`);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { detail: { error: { code: string } } };
    expect(body.detail.error.code).toBe("DATA_CORRUPTED");
  });
});
