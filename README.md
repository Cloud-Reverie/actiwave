# 千幕 (Qianmu) · Monorepo

互动影游(AVG)AI 创作与发布平台。

## 结构

```
packages/
  dsl/            # 三层内容格式(设定集/分支图/分镜),zod 单源 schema —— 全仓枢纽
  runtime-core/   # 运行时核心:图解释器 + 分镜状态机(零框架依赖,纯逻辑)
  runtime-web/    # DOM/音视频渲染器
  runtime-react/  # React 封装(Studio 预览与播放页共用)
  ui/             # 共享组件库
  config/         # 共享 tsconfig 预设(@qianmu/tsconfig)
apps/
  server/         # NestJS 模块化单体(Fastify 适配器),端口 3001
  studio/         # 创作端,Vite + React SPA,端口 5173
  web/            # 公共站(目录/详情/播放),Next.js,端口 3002
tools/            # 脚手架与迁移脚本
```

## 快速开始

```bash
corepack enable          # 一次性,启用 pnpm
pnpm install
pnpm build               # 构建全部(turbo 编排,包按依赖序)
pnpm test                # vitest
pnpm dev                 # 并行起 server/studio/web
```

单独运行:`pnpm --filter @qianmu/server dev` 等。

## 设计文档

架构与选型位于仓库外的工作区目录(本地不进 git):

- `../artifact/qianmu-architecture-v0.1.md` — 平台架构蓝图
- `../artifact/qianmu-system-arch-tech-v0.1.md` — 系统架构与技术选型
- `../artifact/mvp-plan-v0.1.md` — MVP 计划(M0-M4)

## 当前状态

M0 进行中:骨架已立,DSL schema v0 与运行时核心待实现。
