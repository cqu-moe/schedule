# Schedule 架构与维护入口

Schedule 收集订阅主人的课程、考试或选定的外部课表，保存最近一次成功结果，向链接持有者提供日历。领域名词见 [GLOSSARY](../GLOSSARY.md)。新增功能先确定谁拥有数据，再找这个模块的公开入口与对应测试。

## 调用与依赖

```mermaid
flowchart LR
    Browser[React 页面] --> Client[frontend/src/api]
    Client --> HTTP[Worker fetch / Hono v2]
    Reader[日历客户端] --> Calendar[公开日历读取]
    HTTP --> Calendar
    HTTP --> Owner[订阅和链接管理]
    HTTP --> Session[应用会话]
    Session --> Auth[中央 Auth]
    Owner --> DB[(D1)]
    Owner --> Queue[schedule-sync]
    Cron[定时任务] --> Queue
    Queue --> Sync[同步消费者]
    Sync --> Auth
    Sync --> DB
    Sync --> Notice[schedule-notifications]
    Notice --> Mail[Auth 发送邮件]
    Calendar --> DB
    Calendar --> Export[ICS / JSON / CSV]
    Session -.请求侧权益缓存.-> KV[(KV)]
    Cron -.后台权益缓存.-> KV
    Sync -.离线读取权益.-> KV
```

上图描述请求和数据的流向。若要查看实际文件之间的导入边，运行 `node scripts/check-architecture.mjs --edges`。检查覆盖 Worker、浏览器和视频的产品 TypeScript 源码，以及共享契约。类型导入、重导出和字面量动态导入均计入循环检测。脚本、SQL、服务绑定、HTTP 和队列的调用关系需要结合下表阅读。

| 维护对象 | 所有者与接口 | 调用方和验证 |
| --- | --- | --- |
| 身份与权限 | `src/routes/application-auth.ts` 处理登录回调，`services/application-session.ts` 解析本地会话并向中央 Auth 核对授权。`middleware/session.ts` 负责请求上下文，`services/entitlements.ts` 检查业务权益，`services/calendar-caps.ts` 负责离线权益缓存 | 管理 API 均由 `src/index.ts` 挂载；公开日历在路由内检查链接。见 application-auth、entitlements、index 测试及[权益撤销决策](decisions/2026-09-30-caps-revocation-slo.md) |
| 个人订阅 | `personal-subscription-setup` 建立订阅与默认视图，`personal-setup-dispatch` 租约投递，`personal-subscription-views` 解析订阅或兼容视图 ID，`personal-subscription-sync` 执行刷新 | defaults、个人刷新、cron、列表、链接和日历读取。真实迁移测试 `personal-subscription-setup.real-d1.test.ts` |
| 外部订阅 | `external-availability` 决定开放类型；`external-search` 提供查找，`external-directory` 发布目录，`external-target` 核对选择。创建、重选、学期核对、手动和自动同步分别在同名服务 | `routes/v2/external.ts`、`subscriptions.ts` 及后台队列。从 `external-*.test.ts` 按目标选择真实 D1 或路由测试 |
| 同步执行 | `src/cron/schedule-sync.ts` 调度、分派、确认和重试；`sync-status` 按 run ID 条件写状态，`sync-retry-policy` 定义后退时序。`personal-harvest-pause` 按不同账号的同码失败暂停后台抓取并认领探测。消息形状见 `src/types/queues.ts` | cron 与 HTTP 发起，消费者检查运行代次。测试覆盖过期消息、重试及重入 |
| 日历与分享 | `routes/v2/calendar.ts` 读取后检查格式，`personal-calendar-projection` 选择视图，`domain/schedule` 统一展开教学周与节次，`ics` 和 `export` 输出日历和表格，`services/links` 解析链接格式 | `routes/v2/subscription-links.ts` 管理链接的六种操作并按主人和个人视图确定范围。同一链接可有多种格式。网页入口 `/view/:token` 使用独立受控的 view.json 资源。见 calendar、links、ics、export 测试 |
| 通知 | `personal-notification-delivery` 拥有通知基线和分片投递，`schedule-notifications` 比较课表快照，`schedule-email` 渲染并按队列限制分封 | 消费者更新 D1 基线和分片游标，Auth 发信。见[邮件决策](decisions/2026-09-22-schedule-change-email.md) |
| UI 和状态 | 共享底座拥有基础控件、主题与布局规范。`frontend/src/startup.ts` 启动首个请求，`providers/app.tsx` 管理会话并按首次导航交付一次数据。Add、Dashboard、Calendar 各自拥有本页选择、列表刷新和轮询 | React Router 并行加载日历模块和首份数据，`api/index.ts` 管理 HTTP 传输。见[首次加载与性能测量](frontend/2026-12-26-performance.md)、[前端门禁](../frontend/AGENTS.md) |
| 配置、错误、观测 | `wrangler.jsonc` 提供绑定与部署默认值，`src/types.ts` 定义绑定契约，`src/config/` 解释业务开关。`utils/error` 生成公共错误信封，路由或服务决定状态码。`lib/sync-telemetry` 映射运行事件 | Worker 和浏览器各自管理 SDK 生命周期，事件字段见[遥测说明](telemetry.md)。业务重试按队列和请求各自的期限处理 |
| 构建、验证、视频 | 三个独立 pnpm 锁文件；Vite 构建浏览器资产，Wrangler 打包 Worker，Remotion 生成视频。`video/scripts/prepare-ui.mjs` 从产品源码生成展示素材 | Worker Vitest 使用 workerd/D1，前端 Vitest 使用 jsdom。E2E 独立启动固定版本 Auth 和 Schedule。[构建](ci-cd.md) · [E2E](../e2e/README.md) · [视频](../video/README.md) |

## 跨端契约

| 概念 | 权威入口 | 必须保留的区别 |
| --- | --- | --- |
| 订阅来源与格式 | `shared/subscription.ts` | D1 可以保存聚合来源 personal。订阅列表展示个人视图，并继续接受旧视图 ID。配置响应和添加页有各自的呈现顺序 |
| 日历 JSON 与链接资源 | `shared/calendar.ts`、`shared/calendar-resources.ts` | 下载和网页数据在各自请求时生成，采用相同内容结构。浏览器分享页面使用 /view/:token，页面读取需要 web 权限的 view.json |
| 外部整周课程 | `services/external-capture.ts`、`shared/calendar.ts` | 教务明确不排时间、星期和节次均为空且教学周有效时，在原 `courses_json` 数组中保存 `kind=week_only` 的教学班。日历读取时分到可选的 `week_courses`，网页按当前教学周合并展示。ICS 和 CSV 只展开有具体时间的记录 |
| 个人开通 | `shared/personal-setup.ts` | 查询返回持久化进度，开通请求还可能返回 resumed 或 skipped；租约 token 与内部时间戳只在服务中使用 |
| 外部目录与采集 | `shared/external.ts` | 学期、院系和条目在 RPC 与页面间共用；批量目录以完整分代发布，交互搜索可以截断结果。过期、重选与采集质量是不同字段 |
| 会话与权益 | `shared/session.ts` | 缺失的绑定状态表示未知，null 额度表示无限；会话检查和浏览器响应分别添加其余字段 |
| 同步运行 | `shared/sync.ts`、`src/types/queues.ts` | 运行状态、触发方式和入队响应与 UI 共用。队列仍接受旧消息。展示页依据服务端截止时间计算倒计时，运行中轮询另有超时策略 |

## 状态所有权

| 数据 | 权威写入方 | 读取、派生与失效 |
| --- | --- | --- |
| 用户身份、绑定和授权 | 中央 Auth；本地 D1 中 `application_login`、`application_session` 由登录和会话模块管理 | 请求读取最新授权；后台用有期限的权益副本。撤销、临时故障和重新授权有各自的处理条件 |
| 订阅、快照、运行状态 | D1 `subscriptions`；建立/重选模块写目标，同步模块按 run ID 和目标版本写运行结果，个人抓取失败次数和下次允许时间随订阅保存 | API、公开日历及通知读取；旧版外部记录继续保留冻结数据 |
| 个人后台抓取暂停 | D1 `personal_harvest_pause` 只在暂停期间保留一行，记录下次探测时间和探测运行 ID | cron 继续核对权限。消费者在调用 Auth 前复核，探测必须绕过缓存并提交成功后才能解除暂停 |
| 个人开通、兼容视图 | D1 `personal_subscription_setup`、`personal_subscription_views`；setup 拥有阶段，dispatch 拥有租约 | 保留 legacy、migration、enabled 三种模式的差异；视图 ID 与公开链接持续可用 |
| 链接权限和令牌 | D1 `calendar_links`；链接管理、权益协调和目标生命周期分别控制编辑、有效性和撤销 | 日历每次读取核对有效状态与格式；默认链接和共享链接规则不同 |
| 手动次数 | 个人为 KV 的按用户、北京时间自然日软计数；外部为 D1 usage 与 reservation 的独立额度 | 个人发送成功后尽力计数，外部提交和失败返还由事务保护 |
| 外部目录与学期 | D1 的目录运行、分代目录条目、已发布指针、用户教学班缓存和 term checks；目录服务与学期服务负责写入 | 仅发布成功分代可读。搜索结果与选择凭证另有 KV 有效期和作用域 |
| 通知基线与待投递分片 | D1 `notification_state` 保存开关、快照和进度 | 同步成功后比较未来变更；分封投递后再推进基线 |
| 浏览器本次操作 | 组件与 hook 拥有选择、待处理按钮和轮询生命周期；首轮提示的关闭状态按会话保存 | 订阅、同步结果和权限以服务端响应为准 |

历史数据库升级步骤以 `drizzle/migrations/` 为准。Drizzle 映射与带 CAS 的显式 SQL 共同使用，不能假设所有表都有 ORM 声明。变更按[治理进度与任务池](architecture-progress.md)登记。

## 变更与验证

| 变更落点 | 对应验证 |
| --- | --- |
| UI 组件、主题、交互状态 | 共享设计包定义基础控件。页面自行管理业务状态；用前端组件测试验证交互，用生产构建 Chromium 布局测试验证浮层和窄屏 |
| 共享 DTO、类型枚举、格式名 | 同时检查 Worker 与前端编译，并从实际路由验证 JSON、状态码、下载头和 URL。保留测试中的预期字面量，使错误的生产常量可以被发现 |
| 数据读写、缓存与失效 | Worker Vitest 载入正式 D1 迁移。修改运行、租约或通知状态时覆盖重入和失败恢复。KV 的个人软计数与 D1 的外部额度预留各有并发语义 |
| 配置、权限、出错与观测 | 修改权益规则时同时核对在线核验、后台离线读取和公开链接。HTTP 以响应终态记事件，异步同步由队列记终态。外部 RPC 的重试、队列延迟和浏览器轮询遵循各自的期限 |
| 模块命名、依赖与工具链 | 从根目录运行 `pnpm typecheck` 查看架构约束；用 `--edges` 查看具体导入。SQL 升级、服务绑定和运行时队列名称另由迁移及集成旅程覆盖 |

个人课表旧视图、旧外部订阅的冻结读取、历史队列消息都有现存兼容入口。删除任一入口前须核实对应数据和调用方。单次改动可以由领域、路由、浏览器三个方向并行：先确定契约文件及其所有者，各方按同一形状实现，在真实输出处核对。部署与运行版本的验收步骤见[开发与部署](ci-cd.md)。
