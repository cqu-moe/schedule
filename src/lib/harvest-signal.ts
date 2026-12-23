import type { Env } from "../types";
import { captureScheduleEvent, captureScheduleException } from "./posthog";

/** Call only after winning a durable state transition. Never include RPC details or identifiers. */
export function reportHarvestSignal(
  env: Env,
  scope: "personal" | "directory",
  state: "paused" | "recovered",
  lifecycle?: ExecutionContext,
): void {
  const event = `schedule_harvest_${state}`;
  const properties = { operation: "harvest", source_type: scope, stage: state };
  if (state === "paused") {
    console.error(JSON.stringify({ event, scope }));
    captureScheduleException(env, lifecycle, new Error(event), {
      ...properties, error_code: "HARVEST_PAUSED",
    }, "schedule-worker");
  } else {
    console.info(JSON.stringify({ event, scope }));
    captureScheduleEvent(env, lifecycle, event, "schedule-worker", {
      ...properties, outcome: "success",
    }, false);
  }
}
