import type { Env } from "../../src/types";

declare const queue: Env["SCHEDULE_SYNC_QUEUE"];
const subscription = { subscriptionId: "anchor", userId: "owner" };

queue.send(subscription);
queue.send({ ...subscription, purpose: "external_directory", runId: "generation" });
queue.send({ ...subscription, purpose: "external_term_check", runId: "lease" });

// @ts-expect-error A directory task needs its generation.
queue.send({ ...subscription, purpose: "external_directory" });
// @ts-expect-error A term check needs its lease token.
queue.send({ ...subscription, purpose: "external_term_check" });
