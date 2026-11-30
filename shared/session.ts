// 会话 wire 类型：auth Worker 经 RPC 下发、/api/v2/me 以 JSON 投影，两侧共用。
// 只放纯类型，Worker 与 frontend 都可直接 import。

/** 日历子系统的消费 caps（auth 侧 capabilities 下发，决定配额/特性门禁）。 */
export interface CalendarCaps {
  sync: boolean;
  external: boolean;
  share: boolean;
  change_notification: boolean;
  /** null = 无限 */
  sub_limit: number | null;
  share_limit: number | null;
  /** 分钟；自动同步由 15 分钟 cron 驱动，故 15min 是有效下限，<15 实际等同每 15 分钟 */
  sync_interval: number | null;
  /** 次/天 */
  manual_refresh: number | null;
  /** undefined = 旧 Auth 未下发/未授予；0 = 明确关闭；正整数 = 分钟。 */
  external_sync_interval?: number;
  /** undefined = 旧 Auth 未下发/未授予；0 = 明确关闭；null = 明确无限。 */
  external_manual_refresh?: number | null;
}

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: string;
}

/** CQU 统一身份认证绑定状态（auth 侧 cqu_bind_addresses.status；无绑定行 = "unbound"）。 */
export type CquBindStatus = "pending" | "active" | "revoked" | "deleting" | "unbound";
