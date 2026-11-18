# 构建上下文 = monorepo 根(code/):
#   docker build -f apps/web/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/web... --store-dir /pnpm/store
COPY apps/web/ apps/web/
# Next 增量编译缓存
RUN --mount=type=cache,id=next-web-cache,target=/repo/apps/web/.next/cache pnpm --filter @actiwave/web... run build

FROM node:22-bookworm-slim
# pnpm workspace 下 next standalone 的结构是 <root>/apps/web/server.js,
# node_modules 在 standalone 根,靠 Node 向上查找解析
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3002
ENV HOSTNAME=0.0.0.0
COPY --from=build /repo/apps/web/.next/standalone/ ./
COPY --from=build /repo/apps/web/.next/static/ ./apps/web/.next/static/
COPY --from=build /repo/apps/web/public/ ./apps/web/public/
WORKDIR /app/apps/web
EXPOSE 3002
CMD ["node", "server.js"]
