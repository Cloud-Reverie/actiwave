# 构建上下文 = monorepo 根(code/):
#   docker build -f apps/web/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @actiwave/web...
COPY apps/web/ apps/web/
RUN pnpm --filter @actiwave/web... run build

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
