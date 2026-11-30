/** A successfully queued manual refresh starts this cooldown. */
export const MANUAL_REFRESH_COOLDOWN_MS = 5 * 60_000;

/** Maximum age of an active sync claim, including time spent in the queue. */
export const ACTIVE_SYNC_RUN_WINDOW_MS = 2 * 60 * 60_000;
