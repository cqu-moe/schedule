import { createServer } from "../../frontend/node_modules/vite/dist/node/index.js";
import { exampleMail } from "./room-change-email.mjs";
import { lessons, exampleExam } from "../src/product/timetable.ts";
import { mkdir, copyFile } from "node:fs/promises";
import { fileURLToPath, URL } from "node:url";

const output = fileURLToPath(new URL("../public/", import.meta.url));
await mkdir(output, { recursive: true });
await copyFile(
  new URL("../../frontend/public/brand/logo.svg", import.meta.url),
  `${output}logo.svg`,
);
const subscriptions = ["我的全部课表", "我的课程", "我的考试"].map(
  (source_name, i) => ({
    id: `demo-${i}`,
    user_id: "video-demo",
    source_type: ["personal_all", "personal_courses", "personal_exams"][i],
    source_id: "personal",
    source_name,
    is_personal: true,
    is_active: true,
    session_id: "2026-fall",
    session_name: "2026–2027 学年秋季学期",
    semester_start: "2026-09-07",
    last_synced_at: "2026-11-06T00:00:00Z",
    sync_status: "success",
    sync_run_id: null,
    sync_trigger: null,
    sync_requested_at: null,
    sync_started_at: null,
    sync_finished_at: null,
    sync_error_code: null,
    sync_error_message: null,
    manual_refresh_at: null,
    created_at: "2026-09-07T00:00:00Z",
    updated_at: "2026-11-06T00:00:00Z",
    links: [
      {
        id: `demo-link-${i}`,
        token: `video-demo-${i}`,
        label: null,
        formats: ["ics", "web"],
        is_default: true,
      },
    ],
  }),
);
const events = [...lessons, exampleExam].map(
  ([name, weekday, start, end, location]) => {
    const date = "2026-11-" + String(weekday + 1).padStart(2, "0");
    return {
      name,
      location,
      instructor: "",
      type: name.includes("考试") ? "exam" : "course",
      start_time: `${date}T${start}:00+08:00`,
      end_time: `${date}T${end}:00+08:00`,
    };
  },
);

const server = await createServer({
  root: fileURLToPath(new URL("../../frontend/", import.meta.url)),
  server: { host: "127.0.0.1", port: 5178, strictPort: true },
  plugins: [
    {
      name: "video-synthetic-api",
      transformIndexHtml: () => [
        {
          tag: "script",
          injectTo: "head-prepend",
          children: `
      const OriginalDate = Date;
      window.Date = class extends OriginalDate {
        constructor(...args) { super(...(args.length ? args : ['2026-11-06T08:00:00+08:00'])); }
        static now() { return new OriginalDate('2026-11-06T08:00:00+08:00').getTime(); }
      };
    `,
        },
      ],
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const path = new URL(req.url, "http://localhost").pathname;
          if (path === "/video-email") {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            return res.end(
              exampleMail.html.replace(
                "https://schedule.cqu.moe/brand/icon-192.png",
                "/brand/icon-192.png",
              ),
            );
          }
          if (!path.startsWith("/api/")) return next();
          const unbound = req.headers.referer?.includes("unbound");
          const responses = {
            "/api/v2/config": { public_url: "https://schedule.cqu.moe" },
            "/api/v2/me": {
              user: {
                id: "video-demo",
                name: "同学",
                email: "demo@example.invalid",
                role: "student",
              },
              cquBindStatus: unbound ? "unbound" : "active",
              caps: {
                calendar: {
                  sync: true,
                  external: true,
                  share: true,
                  change_notification: true,
                  sub_limit: 5,
                  share_limit: 10,
                  sync_interval: 60,
                  manual_refresh: 5,
                  external_sync_interval: 60,
                  external_manual_refresh: 5,
                },
              },
            },
            "/api/v2/subscriptions": {
              subscriptions: unbound ? [] : subscriptions,
              count: unbound ? 0 : 3,
              personal_setup: null,
              manual_remaining: 5,
            },
            "/api/v2/notification-settings": { eligible: true, enabled: true },
            "/api/v2/calendar/video-demo-0/view.json": {
              semester: "2026–2027 学年秋季学期",
              semester_start: "2026-09-07",
              events,
            },
          };
          res.setHeader("Content-Type", "application/json");
          if (req.method !== "GET" || !(path in responses)) {
            res.statusCode = 404;
            return res.end(
              JSON.stringify({
                error: "This preview only serves synthetic read-only data.",
              }),
            );
          }
          res.end(JSON.stringify(responses[path]));
        });
      },
    },
  ],
});
await server.listen();
server.printUrls();
