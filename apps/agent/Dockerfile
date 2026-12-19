# 构建上下文 = monorepo 根(code/):
#   docker build -f apps/agent/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/agent/package.json apps/agent/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/agent... --store-dir /pnpm/store
COPY apps/agent/ apps/agent/
RUN pnpm --filter @actiwave/agent... run build

FROM node:22-bookworm-slim
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/agent/ apps/agent/
# 构建产物从 build 阶段拿(dockerignore 排除了源 dist)
COPY --from=build /repo/packages/queue/dist/ packages/queue/dist/
COPY --from=build /repo/packages/llm/dist/ packages/llm/dist/
COPY --from=build /repo/packages/generation/dist/ packages/generation/dist/
COPY --from=build /repo/packages/storage/dist/ packages/storage/dist/
COPY --from=build /repo/packages/db/dist/ packages/db/dist/
COPY --from=build /repo/packages/dsl/dist/ packages/dsl/dist/
COPY --from=build /repo/packages/api/dist/ packages/api/dist/
# 契约里小秘书的设置和人设来自 @actiwave/assistant(纯逻辑,ADR-086)
COPY --from=build /repo/packages/assistant/dist/ packages/assistant/dist/
COPY --from=build /repo/packages/runtime-core/dist/ packages/runtime-core/dist/
COPY --from=build /repo/packages/theme/dist/ packages/theme/dist/
COPY --from=build /repo/apps/agent/dist/ apps/agent/dist/
# 生产依赖按 lockfile 精确安装(workspace 依赖以 symlink 链入,自带 dist)
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/agent... --prod --store-dir /pnpm/store
WORKDIR /repo/apps/agent
# 与 server 挂同一 storage volume(默认 /repo/var/storage)
CMD ["node", "dist/index.js"]
