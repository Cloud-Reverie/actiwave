# 本地开发

## 环境

- Node ≥ 22，pnpm 10（`corepack enable` 后按 `packageManager` 字段启用）。
- Docker（本地 Postgres 17）。
- 导出构建（builder）在 macOS 上运行，需已登录的 `gh` CLI 下载通用壳；改客户端壳层（`apps/shell`）需 Rust（rustup）与 Xcode / Android SDK，见 [architecture/runtime-and-export.md](../architecture/runtime-and-export.md)。

## 首次启动

```bash
cd code
pnpm install
pnpm db:up                                   # Postgres 17 :5432，库/用户/密码均为 actiwave
pnpm build                                   # 迁移和 seed 读 server 的编译产物（dist/）
pnpm --filter @actiwave/server db:migrate    # packages/db/drizzle 下全部 SQL 迁移，接着跑内容迁移并写开放标记（ADR-079）
SEED_ADMIN_PASSWORD=admin12345 pnpm --filter @actiwave/server db:seed   # 角色 + 本地管理员 admin
pnpm dev                                     # 并行启动 server :3001、web :3002、agent、builder（本地模式）及各库包 watch
```

接口除健康检查外都回 503、错误码 `upgrading`，agent 日志写着「等内容迁移开放后再领任务」：库里有内容迁移没跑或者还没开放（比如只跑了 SQL 迁移，或者换到了新分支），再跑一次 `db:migrate` 即可，server 和 agent 不用重启（ADR-079）。

`apps/server/.env` 可放本地配置（参考 `.env.example`）；agent 开发时也读取这个文件。未配置时开发默认值可直接运行：数据库 `postgres://actiwave:actiwave@localhost:5432/actiwave`，存储目录为仓库根的 `var/storage`。

生成能力默认没有渠道：在 `/admin/llm/channels` 新增渠道（可选 `mock` 协议，不产生费用），在 `/admin/llm/models` 新增模型并填成本价（mock 也要显式填 0），再到「技能」页给要用的技能添加模型（第一个添加的就是默认模型）。

## 常用命令

| 命令 | 作用 |
| --- | --- |
| `./scripts/run.sh` | 后台重启本地开发栈，日志在 `tmp/dev.log` |
| `./scripts/run.sh --action=stop` | 停止（按 PID 与端口双杀） |
| `./scripts/run.sh --action=test` | 确保 Postgres 就绪后跑全仓测试 |
| `pnpm typecheck` / `pnpm test` / `pnpm test:integration` | 类型检查 / 单测 / 集成测试，见 [testing.md](testing.md) |
| `pnpm --filter @actiwave/db db:generate` | 修改表定义后生成迁移 |
| `pnpm --filter <包名> dev` | 单独运行某个应用或包 |

## 必须遵守的几条

完整清单见 [pitfalls.md](pitfalls.md)，以下最常踩：

- server 开发用 `scripts/dev.mjs`（tsc watch + node watch），不能用 tsx：esbuild 系工具不发装饰器元数据，NestJS 注入全是 undefined（P-04）。被 DI 注入的类必须值导入，不能 `import type`（P-05）。
- 开发服务的产物在 `apps/web/.next-dev`，构建产物在 `apps/web/.next`，开发栈开着也可以跑 `pnpm build`（P-31 已根治）。
- 验证命令的退出码不要接管道：`pnpm x >/dev/null 2>&1; echo $?`（P-09）。
- 新增 workspace 依赖到 server 时，Dockerfile 运行层要补对应包的 `COPY dist`（P-13）。
- 手动修改迁移 SQL 后要核对 `drizzle/meta/_journal.json` 的唯一性和 `when` 递增（P-30、P-42）。
- 库包导出的复杂 zod schema 要显式注解 `z.ZodType<T>`（P-11）。

## 代码约定

- 端口：server 3001，web 3002。
- 数据模型单源在 `packages/db`：先写表定义，再派生响应 schema。契约要用的列写进 `packages/api/src/derive/table-views.ts`（drizzle-zod），运行 `pnpm --filter @actiwave/api test -u` 生成 `src/contract/table-views.gen.ts`，契约引用生成文件再 extend。契约会打进浏览器和导出 App：运行时只从 `@actiwave/db/enums` 取枚举值，表定义只能 `import type`，`check:shell` 会拦（ADR-066、P-115）。对外视图用 `pick` 白名单列出允许的列，不用 `omit` 排除，服务端出口函数（如 `toPublicUser`）也逐字段列出。
- API 契约单源在 `packages/api`，前后端共用。
- `packages/dsl`、`packages/runtime-core` 保持纯 TS，不引入框架依赖。
- git：main 分支，提交信息用 conventional commits（`feat:`、`fix:`、`docs:`、`chore:`）。远端为 GitHub `Cloud-Reverie/actiwave`（Gitee 已于 2026-11-22 停用）。
