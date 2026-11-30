// 公开课表资源的规范文件名：Worker 的五个 GET 路由与 URL builder、前端的
// 浏览器下载/视图 API 共同消费。只放纯字面量，不引入运行时依赖。

import type { LinkFormat } from "./subscription";

/**
 * 每个 LinkFormat 在 `/api/v2/calendar/:token/` 下的规范资源名。
 * `web` 的 API 资源是 view.json；网页分享入口 `/view/:token` 是前端路由，
 * 不属于本表。
 */
export const CALENDAR_RESOURCE_NAMES = {
  ics: "calendar.ics",
  origin_json: "origin.json",
  data_json: "data.json",
  csv: "data.csv",
  web: "view.json",
} as const satisfies Record<LinkFormat, string>;
