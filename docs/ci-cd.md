# 开发与部署

根目录、`frontend/` 和 `video/` 各自使用 `package.json` 固定的 pnpm 及独立锁文件；不在仓库根合并 workspace。分别执行 `pnpm install --frozen-lockfile`、`pnpm --dir frontend install --frozen-lockfile` 和需要视频工具时的 `pnpm --dir video install --frozen-lockfile`。

## 检查

- 根目录：`pnpm typecheck`、`pnpm typecheck:e2e`、`pnpm test`。
- 前端：`pnpm --dir frontend build`、`pnpm --dir frontend check:design`、`pnpm --dir frontend test`，随后 `pnpm test:frontend:layout --production`。
- 视频：遵循 [视频 README](../video/README.md)；`postrender` 继续生成封面并执行完整视频解码检查。
- 应用 E2E：遵循 [E2E README](../e2e/README.md)，保留当前 Chromium 门禁及发布浏览器矩阵。

GitHub Actions 按各目录的 pnpm 锁文件缓存依赖。应用集成测试还使用 `e2e/auth-dependency.json` 的完整提交号与 `e2e/prepare.mjs` 作为缓存键。固定 Auth 根目录和前端均通过 pnpm 冻结安装。升级时先核对 Auth 已合并的提交和干净的依赖目录，再执行 `pnpm run e2e:prepare`、[真实应用旅程和失败控制](../e2e/README.md)。浏览器测试通过临时本地 HTTPS 回调，需可用的 OpenSSL。

## Cloudflare Workers Builds

Cloudflare 构建变量固定 `PNPM_VERSION=11.19.0`、`NODE_VERSION=22.22.3`，并设置 `SKIP_DEPENDENCY_INSTALL=1`，由以下 pnpm 命令冻结安装和部署：

- 根目录：`/`；Node 22.22.3；pnpm 与根 `packageManager` 一致。
- Build command：`pnpm install --frozen-lockfile`。
- Deploy command：`pnpm run deploy`。
- Non-production version command：`pnpm run build:frontend && pnpm exec wrangler versions upload`。

`build:frontend` 冻结安装并构建前端，保留 telemetry host 与 release 标识。`deploy` 继续在部署前运行远程 D1 迁移；版本上传不执行生产迁移，也不切换生产流量。保留现有 PostHog 构建变量、secrets、分支触发器及 Git Connector 发布方式。

2026-11-18 已保存并重新加载核对上述控制台设置；未触发构建或部署。控制台提示 GitHub 用户或组织信息获取失败，Connector 可用性仍需真实云端构建验证。
