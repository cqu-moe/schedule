/** A successfully queued manual refresh starts this cooldown. */
export const MANUAL_REFRESH_COOLDOWN_MS = 5 * 60_000;

/** Maximum age of an active sync claim, including time spent in the queue. */
export const ACTIVE_SYNC_RUN_WINDOW_MS = 2 * 60 * 60_000;

/** 订阅最近一次同步尝试的持久化生命周期；同时是 /subscriptions 的 JSON 投影。 */
export type SyncStatus = "idle" | "queued" | "running" | "success" | "error";

export type SyncTrigger = "cron" | "manual" | "initial" | "admin";

/**
 * 成功入队响应。浏览器侧 manual_remaining 为可选：外部订阅手动刷新总会携带
 * （null = 无限），个人课表没有外部额度概念、不会返回该字段。
 */
export interface SyncQueuedResponse {
  status: "queued";
  run_id: string;
  affected_subscription_ids: string[];
  cooldown_until: string;
  manual_remaining?: number | null;
}
