# 凌波 ActiWave · Monorepo

AI原生互动影游创作平台(凌波 ActiWave)。

## 结构

```
packages/
  dsl/            # 三层内容格式(设定集/分支图/分镜),zod 单源 schema —— 全仓枢纽
  api/            # API 契约包:zod DTO 单源 + typed client + Query hooks(server/前端共享)
  runtime-core/   # 运行时核心:图解释器 + 分镜状态机(零框架依赖,纯逻辑)
  runtime-web/    # DOM/音视频渲染器
  runtime-react/  # React 封装
  ui/             # 共享组件库
  config/         # 共享 tsconfig 预设(@actiwave/tsconfig)
apps/
  server/         # NestJS 模块化单体(Fastify 适配器),端口 3001
  web/            # 唯一站点(Next.js):消费端(公开 SSR)+ 创作端 /create(creator)
                  #  + 管理端 /admin(admin),端口 3002
tools/            # 脚手架与迁移脚本
```

## 快速开始

```bash
corepack enable          # 一次性,启用 pnpm
pnpm install
pnpm db:up               # Postgres 17(:5432,actiwave/actiwave/actiwave);需先启动 Docker Desktop
pnpm --filter @actiwave/server db:migrate   # 应用数据库迁移
pnpm --filter @actiwave/server db:seed      # 角色 user/admin + 本地管理员 admin/admin12345
pnpm build               # 构建全部(turbo 编排,包按依赖序)
pnpm test                # vitest(server 的 e2e 需 Postgres 在跑)
pnpm dev                 # 并行起 server/studio/web
```

单独运行:`pnpm --filter @actiwave/server dev` 等。

### 本地控制(`scripts/run.sh`)

```bash
./scripts/run.sh                                  # 默认:location=local action=restart(开发态,热重载)
./scripts/run.sh --location=docker                # 本地全容器栈(与生产同镜像 + nginx 入口 localhost:8080)
./scripts/run.sh --location=docker --action=stop  # 停容器栈(数据卷保留;彻底重置 compose down -v)
./scripts/run.sh --action=test                    # 确保 Postgres 就绪后跑全仓测试
./scripts/run.sh --action=deploy                  # 发布到远端生产(转调 scripts/deploy.sh)
```

两种 location 互不占端口,可同时跑;`--action=deploy` 是唯一动远端的动作。
日志在 `tmp/dev.log`。目录分工:`scripts/` = 运行/编排脚本;`tools/` = 脚手架与数据迁移脚本;`apps/*/scripts/` = 单个应用自己的脚本。

### Docker(`docker/`)

- `pnpm db:up` / `pnpm db:down` — 起/停 Postgres(compose 文件在 `docker/docker-compose.yml`,项目名固定 `actiwave`,数据卷 `actiwave_actiwave-pgdata` 与文件位置无关)
- 后续应用的 Dockerfile、本地 MinIO/Redis 等也放这个目录

### server 常用命令

- `pnpm --filter @actiwave/server dev` — tsc watch + node watch(注意:不能用 tsx,见下)
- `pnpm --filter @actiwave/server db:generate` / `db:migrate` / `db:push` / `db:studio` — Drizzle 迁移工作流,迁移文件在 `apps/server/drizzle/`
- 测试连独立的 `actiwave_test` 库,每次自动重建,不碰开发库

> 坑:NestJS 构造注入依赖 `design:paramtypes` 元数据,tsx(及裸 vitest/esbuild)不发 → dev 用 tsc watch,vitest 配 unplugin-swc;DI 注入的类必须值导入,不能 `import type`。详见 `../memory/environment.md`。

## 设计文档

架构与选型位于仓库外的工作区目录(本地不进 git):

- `../artifact/actiwave-architecture-v0.1.md` — 平台架构蓝图
- `../artifact/actiwave-system-arch-tech-v0.1.md` — 系统架构与技术选型
- `../artifact/mvp-plan-v0.1.md` — MVP 计划(M0-M4)

## 当前状态

- 已落地:一站三区架构(web:消费端公开 + /create 创作端 + /admin 管理端,角色路由守卫);auth/users 模块(用户名密码、JWT、正交三角色 RBAC、自助开通创作者);Postgres + Drizzle;部署管线
- 待做:M0 核心(DSL schema v0 + runtime-core + 样例剧本可玩);refresh 双令牌、管理员功能、改密码(后置)
