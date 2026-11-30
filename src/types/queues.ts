import type { SyncTrigger } from "../../shared/sync";

/** Wire format of the schedule-sync queue. Older deliveries omit trigger and runId. */
export interface ScheduleSyncMessage {
  purpose?: "external_term_check" | "external_directory";
  subscriptionId: string;
  userId: string;
  sourceVersion?: number;
  targetRevision?: number;
  /** The consumer rechecks due time for cron deliveries only. */
  trigger?: SyncTrigger;
  runId?: string;
}

export interface ScheduleNotificationMessageV1 {
  version: 1;
  notificationId: string;
  userId: string;
  subject: string;
  html: string;
  text: string;
  createdAt: string;
}
