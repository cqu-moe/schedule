import { isRecord, parseSearchResult, type ExternalSearchArgs, type ExternalSearchResult, type ExternalSession, type ExternalDepartment } from "./external-search-contract";
import type { Env } from "../types";
import { errorResponse } from "../utils/error";
import { lookupDirectory, markDirectoryForeground, observeDirectorySession, cacheDirectoryCourse, directorySessionMatches } from "./external-directory";

function searchError(code: unknown): Response {
  switch (code) {
    case "TGT_EXPIRED": case "SESSION_INACTIVE": case "NO_CQU_BINDING": case "CQU_SESSION_INACTIVE": case "needs_reauth": case "NEEDS_REAUTH":
      return errorResponse("CQU_SESSION_INACTIVE", "重庆大学统一认证登录状态已失效，请重新绑定", 409);
    case "FORBIDDEN":
      return errorResponse("FEATURE_NOT_ENABLED", "外部订阅功能未开通", 403);
    case "PAGE_PERMISSION_DENIED": case "SOURCE_FORBIDDEN": case "SEARCH_FORBIDDEN":
      return errorResponse("EXTERNAL_TARGET_FORBIDDEN", "当前账号无权查看该目标", 403);
    case "BUSY": case "BROWSER_BUSY": case "SESSION_BUSY": case "RATE_LIMITED":
      return errorResponse("EXTERNAL_BUSY", "学校会话正在处理其他请求，请稍后重试", 503);
    case "CURRENT_SESSION_CHANGED":
      return errorResponse("EXTERNAL_SELECTION_EXPIRED", "学校当前学期已变化，请重新选择课程和教学班", 409);
    case "SCHEMA_INVALID":
      return errorResponse("EXTERNAL_INVALID_RESPONSE", "学校返回的数据暂时无法识别，请稍后重试", 502);
    default:
      return errorResponse("EXTERNAL_UNAVAILABLE", "外部课表暂时无法查询，请稍后重试", 503);
  }
}
async function digest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Call only after current user capability and binding checks. Lifecycle reconciliation
 * requests a fresh observation; the short directory cache is only for interactive search. */
export async function searchExternal(env: Env, userId: string, input: Omit<ExternalSearchArgs, "clientId" | "clientSecret" | "userId">, options: {
  fresh?: boolean;
  cacheOnly?: boolean;
  onFreshSession?: (session: ExternalSession) => Promise<void>;
} = {}): Promise<ExternalSearchResult | Response> {
  if (!options.fresh) {
    try {
      const cached = await lookupDirectory(env, userId, input);
      const parsed = cached && parseSearchResult(cached, input.sourceType);
      if (parsed) return parsed;
    } catch { /* Directory outages fall back to the existing authorized lookup. */ }
  }
  const fingerprint = await digest([userId, input.sourceType, input.departmentId ?? "", input.grade ?? "", input.keyword ?? "", input.courseId ?? "", input.expectedSessionId ?? ""]);
  const prefix = `external-search:v1:${fingerprint}`;
  if (!options.fresh) {
    try {
      const term = await env.CACHE.get(`${prefix}:current`);
      if (term) {
        const cached = await env.CACHE.get(`${prefix}:${await digest(term)}`, "json");
        if (isRecord(cached) && typeof cached.expiresAt === "number" && cached.expiresAt > Date.now()) {
          const result = parseSearchResult(cached.result, input.sourceType);
          if (result?.session.id === term && await directorySessionMatches(env, term)) return result;
        }
      }
    } catch { /* A cache outage must not prevent a fresh authorized search. */ }
  }
  if (options.cacheOnly) return errorResponse("EXTERNAL_DIRECTORY_MISS", "目录中未找到，正在向学校查询，耗时会比平常稍长。", 409);
  if (!env.AUTH.cquExternalSearch) return searchError("UNAVAILABLE");
  let raw: unknown;
  const requestedAt = Date.now();
  try {
    await markDirectoryForeground(env, userId);
    raw = await env.AUTH.cquExternalSearch({ ...input, clientId: env.CALENDAR_CLIENT_ID, clientSecret: env.CALENDAR_CLIENT_SECRET, userId, deadlineAt: Math.min(input.deadlineAt ?? Infinity, Date.now() + 90_000) });
  } catch { return searchError("UNAVAILABLE"); }
  if (isRecord(raw) && "error" in raw) return searchError(raw.error);
  const result = parseSearchResult(raw, input.sourceType);
  if (!result) return searchError("SCHEMA_INVALID");
  try { await observeDirectorySession(env, result.session.id, requestedAt); }
  catch { return searchError("UNAVAILABLE"); }
  await options.onFreshSession?.(result.session);
  await cacheDirectoryCourse(env, userId, result).catch(() => {});
  try {
    await env.CACHE.put(`${prefix}:${await digest(result.session.id)}`, JSON.stringify({ expiresAt: Date.now() + 60_000, result }), { expirationTtl: 60 });
    await env.CACHE.put(`${prefix}:current`, result.session.id, { expirationTtl: 60 });
  } catch { /* The successful school response remains usable without the cache. */ }
  return result;
}

export function findDepartment(nodes: ExternalDepartment[], id: string): ExternalDepartment | undefined {
  for (const node of nodes) {
    if (node.id === id) return node;
    const child = findDepartment(node.children ?? [], id);
    if (child) return child;
  }
}
