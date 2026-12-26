import { Hono, type Context } from "hono";
import { externalAvailability } from "../../config/external-availability";
import type { SessionEnv } from "../../middleware/session";

const app = new Hono<SessionEnv>();

// GET /api/v2/me — current session's user + caps (mounted under sessionMiddleware).
// `caps` is returned as the full { calendar: {...} } object, not flattened.
// `cquBindStatus` is only present when the auth RPC supplied it (older auth
// deploys omit it — clients must treat absence as "unknown", never "unbound").
export function sessionResponse(c: Context<SessionEnv>) {
  return {
    external: externalAvailability(c.env, c.get("user").id),
    user: c.get("user"),
    caps: c.get("caps"),
    cquBindStatus: c.get("cquBindStatus"),
  };
}

app.get("/", (c) => {
  c.header("Cache-Control", "private, no-store");
  return c.json(sessionResponse(c));
});

export default app;
