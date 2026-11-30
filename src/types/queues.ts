import type { SyncTrigger } from "../../shared/sync";

/** Older subscription deliveries can omit trigger and runId. Background jobs use runId to claim their work. */
export type ScheduleSyncMessage = {
  subscriptionId: string;
  userId: string;
  sourceVersion?: number;
  targetRevision?: number;
  /** The consumer rechecks due time for cron deliveries only. */
  trigger?: SyncTrigger;
} & (
  | { purpose?: undefined; runId?: string }
  | { purpose: "external_term_check" | "external_directory"; runId: string }
);

export interface ScheduleNotificationMessageV1 {
  version: 1;
  notificationId: string;
  userId: string;
  subject: string;
  html: string;
  text: string;
  createdAt: string;
}
