import { Hono } from "hono";
import { drizzle } from "drizzle-orm/d1";
import { eq, and, desc, asc, sql, isNull } from "drizzle-orm";
import {
  calendarLinks,
  subscriptions,
} from "../../db/schema";
import { PERSONAL_SOURCE_TYPES, type PersonalViewType } from "../../../shared/subscription";
import type { SessionEnv } from "../../middleware/session";
import { assertFlag, assertQuota, entitlementErrorResponse } from "../../middleware/entitlements";
import { errorResponse } from "../../utils/error";
import { generateUniqueToken, linkTokenExists } from "../../utils/token";
import { parseFormats, buildCalendarUrl, toLinkSummary } from "../../services/links";
import { listPersonalViews, resolveOwnedSubscription } from "../../services/personal-subscription-views";
import { personalSubscriptionMode } from "../../config/personal-subscription-mode";

/** Max length for a user-supplied link label. */
const LABEL_MAX_LEN = 100;

interface OwnedSubscriptionScope {
  id: string;
  viewType: PersonalViewType | null;
  isPersonal: boolean;
}

/** Resolve either a real subscription id or a compatibility view id. */
async function ownedSubscription(
  database: D1Database,
  sid: string,
  userId: string,
): Promise<OwnedSubscriptionScope | null> {
  const resolved = await resolveOwnedSubscription(database, userId, sid);
  if (!resolved) return null;
  let viewType = resolved.view?.sourceType ?? null;
  if (resolved.subscription.sourceType === "personal" && !viewType) {
    viewType = (await listPersonalViews(database, resolved.subscription.id))
      .find((view) => view.sourceType === "personal_all")?.sourceType ?? null;
  }
  return {
    id: resolved.subscription.id,
    viewType,
    isPersonal: PERSONAL_SOURCE_TYPES.has(resolved.subscription.sourceType),
  };
}

/** Return the link if it exists and belongs to the given subscription, else undefined. */
async function linkOfSubscription(
  db: ReturnType<typeof drizzle>,
  lid: string,
  owner: OwnedSubscriptionScope,
) {
  const scope = owner.viewType
    ? eq(calendarLinks.personalViewType, owner.viewType)
    : isNull(calendarLinks.personalViewType);
  const [link] = await db
    .select()
    .from(calendarLinks)
    .where(and(
      eq(calendarLinks.id, lid),
      eq(calendarLinks.subscriptionId, owner.id),
      scope,
    ))
    .limit(1);
  return link;
}

const app = new Hono<SessionEnv>();

// ── E2: GET /:sid/links — list links for the subscription (default first) ─────
app.get("/:sid/links", async (c) => {
  const user = c.get("user");
  const sid = c.req.param("sid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }

  const links = await db
    .select()
    .from(calendarLinks)
    .where(and(
      eq(calendarLinks.subscriptionId, owner.id),
      owner.viewType
        ? eq(calendarLinks.personalViewType, owner.viewType)
        : isNull(calendarLinks.personalViewType),
    ))
    .orderBy(desc(calendarLinks.isDefault), asc(calendarLinks.createdAt));

  return c.json({ links: links.map(toLinkSummary), count: links.length });
});

// ── E2: GET /:sid/links/:lid — single link ───────────────────────────────────
app.get("/:sid/links/:lid", async (c) => {
  const user = c.get("user");
  const sid = c.req.param("sid");
  const lid = c.req.param("lid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }
  const link = await linkOfSubscription(db, lid, owner);
  if (!link) return errorResponse("NOT_FOUND", "链接不存在", 404);

  return c.json(toLinkSummary(link));
});

// ── E3: POST /:sid/links — create a share link (caps.share + share_limit) ─────
app.post("/:sid/links", async (c) => {
  const user = c.get("user");
  const caps = c.get("caps").calendar;
  const sid = c.req.param("sid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }
  if (owner.isPersonal && personalSubscriptionMode(c.env) === "migration") {
    return errorResponse("PERSONAL_SUBSCRIPTION_MIGRATING", "个人课表正在维护，请稍后重试", 503);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("INVALID_INPUT", "无效的 JSON 请求体", 400);
  }

  // Optional label (≤ LABEL_MAX_LEN chars).
  let label: string | null = null;
  if (body.label !== undefined && body.label !== null) {
    if (typeof body.label !== "string") {
      return errorResponse("INVALID_INPUT", "label 必须为字符串", 400);
    }
    if (body.label.length > LABEL_MAX_LEN) {
      return errorResponse("INVALID_INPUT", `label 长度不能超过 ${LABEL_MAX_LEN}`, 400);
    }
    label = body.label.length > 0 ? body.label : null;
  }

  // Formats: validated subset of LINK_FORMATS.
  let formats: string[];
  try {
    formats = parseFormats(body.formats);
  } catch {
    return errorResponse("INVALID_FORMATS", "formats 无效", 400);
  }

  // Entitlement: share flag + per-user share_limit (across ALL subscriptions,
  // excluding default links).
  try {
    assertFlag(caps, "share", "共享链接");

    // best-effort 配额：count-then-insert 存在 TOCTOU，并发下可能 +1 超配；无 DB 层兜底（软业务限制，可接受）
    const [countRow] = await db
      .select({ cnt: sql<number>`count(*)` })
      .from(calendarLinks)
      .innerJoin(subscriptions, eq(calendarLinks.subscriptionId, subscriptions.id))
      .where(and(eq(subscriptions.userId, user.id), eq(calendarLinks.isDefault, false)));
    assertQuota(caps, "share_limit", countRow?.cnt ?? 0, "共享链接");
  } catch (e) {
    return entitlementErrorResponse(e);
  }

  const linkId = crypto.randomUUID();
  const token = await generateUniqueToken((t) => linkTokenExists(db, t));
  const now = new Date().toISOString();
  const formatsJson = JSON.stringify(formats);

  await c.env.DB.prepare(`INSERT INTO calendar_links
    (id,subscription_id,token,label,formats,personal_view_type,is_default,is_active,created_at,updated_at)
    SELECT ?,id,?,?,?,?,0,CASE WHEN source_version=1 AND external_state<>'active' THEN 0 ELSE 1 END,?,?
    FROM subscriptions WHERE id=? AND user_id=?`)
    .bind(linkId, token, label, formatsJson, owner.viewType, now, now, owner.id, user.id).run();
  const [createdLink] = await db.select().from(calendarLinks).where(eq(calendarLinks.id, linkId));
  if (!createdLink) return errorResponse("NOT_FOUND", "订阅不存在", 404);

  console.log(
    JSON.stringify({
      event: "link.v2.create",
      userId: user.id,
      subscriptionId: owner.id,
      linkId,
      formats,
      message: "Share link created",
    }),
  );

  return c.json(
    toLinkSummary({
      id: linkId,
      token,
      label,
      formats: formatsJson,
      isDefault: false,
      isActive: createdLink.isActive,
    }),
    201,
    { Location: `/api/v2/subscriptions/${sid}/links/${linkId}` },
  );
});

// ── E4: PATCH /:sid/links/:lid — update label/formats (default immutable) ─────
app.patch("/:sid/links/:lid", async (c) => {
  const user = c.get("user");
  const sid = c.req.param("sid");
  const lid = c.req.param("lid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }
  if (owner.isPersonal && personalSubscriptionMode(c.env) === "migration") {
    return errorResponse("PERSONAL_SUBSCRIPTION_MIGRATING", "个人课表正在维护，请稍后重试", 503);
  }
  const link = await linkOfSubscription(db, lid, owner);
  if (!link) return errorResponse("NOT_FOUND", "链接不存在", 404);
  if (link.isDefault) {
    return errorResponse("DEFAULT_LINK_IMMUTABLE", "默认链接不可修改", 403);
  }

  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return errorResponse("INVALID_INPUT", "无效的 JSON 请求体", 400);
  }

  const updates: Partial<typeof calendarLinks.$inferInsert> = {};

  if (body.label !== undefined) {
    if (body.label === null) {
      updates.label = null;
    } else if (typeof body.label !== "string") {
      return errorResponse("INVALID_INPUT", "label 必须为字符串", 400);
    } else if (body.label.length > LABEL_MAX_LEN) {
      return errorResponse("INVALID_INPUT", `label 长度不能超过 ${LABEL_MAX_LEN}`, 400);
    } else {
      updates.label = body.label.length > 0 ? body.label : null;
    }
  }

  if (body.formats !== undefined) {
    let formats: string[];
    try {
      formats = parseFormats(body.formats);
    } catch {
      return errorResponse("INVALID_FORMATS", "formats 无效", 400);
    }
    updates.formats = JSON.stringify(formats);
  }

  updates.updatedAt = new Date().toISOString();

  await db.update(calendarLinks).set(updates).where(eq(calendarLinks.id, lid));

  console.log(
    JSON.stringify({
      event: "link.v2.patch",
      userId: user.id,
      subscriptionId: sid,
      linkId: lid,
      message: "Share link updated",
    }),
  );

  return c.json(
    toLinkSummary({
      id: link.id,
      token: link.token,
      label: updates.label !== undefined ? (updates.label ?? null) : link.label,
      formats: updates.formats ?? link.formats,
      isDefault: link.isDefault,
      isActive: link.isActive,
    }),
  );
});

// ── E5: DELETE /:sid/links/:lid — delete a share link (default immutable) ─────
app.delete("/:sid/links/:lid", async (c) => {
  const user = c.get("user");
  const sid = c.req.param("sid");
  const lid = c.req.param("lid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }
  if (owner.isPersonal && personalSubscriptionMode(c.env) === "migration") {
    return errorResponse("PERSONAL_SUBSCRIPTION_MIGRATING", "个人课表正在维护，请稍后重试", 503);
  }
  const link = await linkOfSubscription(db, lid, owner);
  if (!link) return errorResponse("NOT_FOUND", "链接不存在", 404);
  if (link.isDefault) {
    return errorResponse("DEFAULT_LINK_IMMUTABLE", "默认链接不可删除", 403);
  }

  await db.delete(calendarLinks).where(eq(calendarLinks.id, lid));

  console.log(
    JSON.stringify({
      event: "link.v2.delete",
      userId: user.id,
      subscriptionId: sid,
      linkId: lid,
      message: "Share link deleted",
    }),
  );

  return c.body(null, 204);
});

// ── E6: POST /:sid/links/:lid/rotations — rotate token (default allowed) ──────
app.post("/:sid/links/:lid/rotations", async (c) => {
  const user = c.get("user");
  const sid = c.req.param("sid");
  const lid = c.req.param("lid");
  const db = drizzle(c.env.DB);

  const owner = await ownedSubscription(c.env.DB, sid, user.id);
  if (!owner) {
    return errorResponse("NOT_FOUND", "订阅不存在", 404);
  }
  if (owner.isPersonal && personalSubscriptionMode(c.env) === "migration") {
    return errorResponse("PERSONAL_SUBSCRIPTION_MIGRATING", "个人课表正在维护，请稍后重试", 503);
  }
  const link = await linkOfSubscription(db, lid, owner);
  if (!link) return errorResponse("NOT_FOUND", "链接不存在", 404);

  const token = await generateUniqueToken((t) => linkTokenExists(db, t));
  const now = new Date().toISOString();

  // Optimistic lock on the read-time token: concurrent rotations of the same
  // link must not both "succeed" while only the last UPDATE lands.
  const rotated = await db
    .update(calendarLinks)
    .set({ token, updatedAt: now })
    .where(and(eq(calendarLinks.id, lid), eq(calendarLinks.token, link.token)));
  if ((rotated.meta?.changes ?? 0) === 0) {
    return errorResponse("LINK_TOKEN_CONFLICT", "Token 刚被其他请求轮换，请重试", 409);
  }

  console.log(
    JSON.stringify({
      event: "link.v2.rotate",
      userId: user.id,
      subscriptionId: sid,
      linkId: lid,
      message: "Link token rotated",
    }),
  );

  const responseBody: { token: string; url?: string } = { token };
  const url = buildCalendarUrl(c.env.PUBLIC_URL, token);
  if (url) {
    responseBody.url = url;
  }

  return c.json(responseBody, 201);
});

export default app;
