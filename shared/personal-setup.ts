// 个人课表初始化 DTO：Worker 的 GET /subscriptions 的 `personal_setup` 字段与
// POST /subscriptions/defaults 响应，frontend 的 Dashboard / Add 页消费。
// 只放纯类型，前后端都可直接 import。

export type PersonalSetupStatus = "created" | "existing";

export type PersonalSetupDispatchStatus = "pending" | "sending" | "sent" | "failed";

/** `personal_setup` 字段：`summarizePersonalSetup` 的公开投影。 */
export interface PersonalSetupSummary {
  status: PersonalSetupStatus;
  subscription_ids: string[];
  run_id: string | null;
  dispatch_status: PersonalSetupDispatchStatus;
}

/**
 * POST /subscriptions/defaults 的响应。`created`/`resumed`/`existing` 时
 * `subscription_ids`/`run_id`/`dispatch_status` 来自 PersonalSetupSummary，
 * 但 `status` 使用自己的状态集合；`skipped` 时三者固定为 `[]`/`null`/`"none"`。
 */
export interface DefaultSubscriptionsResponse {
  status: "created" | "resumed" | "existing" | "skipped";
  subscription_ids: string[];
  run_id: string | null;
  dispatch_status: PersonalSetupDispatchStatus | "none";
}
