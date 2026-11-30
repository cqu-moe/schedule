# CQU Schedule

@AGENTS.md

[架构地图](docs/architecture.md)说明业务入口、状态所有权和模块依赖。[开发与部署](docs/ci-cd.md)列出三个 pnpm 项目的验证命令与 Cloudflare Git Connector 的发布步骤。修改浏览器代码时遵守 [frontend/AGENTS.md](frontend/AGENTS.md)。

## 容易遗漏的契约

- 修改日历事件 UID 前，核对现有客户端能否继续匹配原事件。节次按学校当地时间计算。Calendar 页对 FullCalendar 命名时区返回的 Date 读取 UTC 槽位，Dashboard 对数据库 ISO 时间按 Asia/Shanghai 显示。
- 课程数据的 roomName 和 position 都可能含有教室编号。学校响应解析器负责选取，日历展示消费解析后的字段。
- 同步写入依赖运行代次。重试、重选或撤销发生后，旧消息只能更新仍满足原条件的记录。
- 数据库发布顺序以迁移文件和部署脚本为准。Drizzle 的类型标注不会转换 SQLite 返回的数据；涉及多表原子更新的操作在 D1 验证。
- 离线开发的 Auth mock 需要本地请求与显式 DEV_AUTH_MOCK 开关。应用会话规则见[会话迁移](docs/application-session-migration.md)。
