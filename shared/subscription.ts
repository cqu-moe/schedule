// 共享订阅契约：Worker 的 Drizzle 映射与校验、前端 API 类型共同消费。
// 本文件只放纯字面量、派生类型与只读集合，不引入运行时依赖。

// ── 链接格式 ────────────────────────────────────────────────────────────────

export const LINK_FORMATS = ["ics", "origin_json", "data_json", "csv", "web"] as const;
export type LinkFormat = (typeof LINK_FORMATS)[number];

// ── 订阅来源 ────────────────────────────────────────────────────────────────
//
// 每个成员只在一处出现：个人视图与外部来源各是一个有序 tuple，联合类型、
// 全量列表和查找集合都由这两个 tuple 派生。

/** 个人课表的三个视图，顺序即创建默认链接时的顺序。 */
export const PERSONAL_VIEW_TYPES = ["personal_all", "personal_courses", "personal_exams"] as const;
export type PersonalViewType = (typeof PERSONAL_VIEW_TYPES)[number];

/** 个人课表的 canonical D1 源；新版个人订阅以它存储，视图是它上面的链接投影。 */
export const PERSONAL_CANONICAL_SOURCE_TYPE = "personal" as const;

/** 外部课表来源；顺序只作枚举，公开配置的返回顺序见 PUBLIC_EXTERNAL_SOURCE_TYPE_ORDER。 */
export const EXTERNAL_SOURCE_TYPE_LIST = ["instructor", "room", "laboratory", "course", "admin_class"] as const;
export type ExternalSourceType = (typeof EXTERNAL_SOURCE_TYPE_LIST)[number];

/** 对外公开的订阅来源：三种个人视图加五种外部来源，不含 canonical `personal`。 */
export const PUBLIC_SOURCE_TYPES = [...PERSONAL_VIEW_TYPES, ...EXTERNAL_SOURCE_TYPE_LIST] as const;
export type PublicSourceType = (typeof PUBLIC_SOURCE_TYPES)[number];

/** D1 `subscriptions.source_type` 允许存储的全集。 */
export const SOURCE_TYPES = [PERSONAL_CANONICAL_SOURCE_TYPE, ...PUBLIC_SOURCE_TYPES] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type PersonalSourceType = typeof PERSONAL_CANONICAL_SOURCE_TYPE | PersonalViewType;

export const PERSONAL_SOURCE_TYPES: ReadonlySet<SourceType> = new Set<PersonalSourceType>([
  PERSONAL_CANONICAL_SOURCE_TYPE,
  ...PERSONAL_VIEW_TYPES,
]);

export const EXTERNAL_SOURCE_TYPES: ReadonlySet<SourceType> = new Set<SourceType>(EXTERNAL_SOURCE_TYPE_LIST);

/**
 * 外部来源在公开配置 `/api/v2/me` 的 `search_types`/`create_types` 中的返回顺序。
 * 这是 Worker 对外契约，`externalAvailability` 按此顺序过滤。前端 Add 页的标签
 * 排布与默认选中项有自己的既定顺序，不要复用本常量。
 */
export const PUBLIC_EXTERNAL_SOURCE_TYPE_ORDER = [
  "admin_class",
  "instructor",
  "room",
  "laboratory",
  "course",
] as const satisfies readonly ExternalSourceType[];
