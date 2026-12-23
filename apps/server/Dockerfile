# syntax=docker/dockerfile:1.7
# 构建上下文 = monorepo 根(code/):
#   docker build -f apps/server/Dockerfile .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/server/package.json apps/server/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/server... --store-dir /pnpm/store
COPY apps/server/ apps/server/
# 先建依赖包(dsl 的 dist),再建 server(tsc → dist/)
RUN pnpm --filter @actiwave/server... run build
# 接入我的 Codex(ADR-092):本机连接器打成 npm 安装包,server 在 /api/codex-link/pkg/ 下提供给创作者的 npx 下载
# 目标目录不在构建上下文里(.gitignore 排除了它),npm pack 不会自己建,先建好
RUN mkdir -p /repo/apps/server/codex-link-pkg && cd packages/codex-link && npm pack --pack-destination /repo/apps/server/codex-link-pkg

FROM node:22-bookworm-slim
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV NODE_ENV=production
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/server/ apps/server/
# 构建产物从 build 阶段拿(dockerignore 排除了源 dist)
COPY --from=build /repo/packages/dsl/dist/ packages/dsl/dist/
COPY --from=build /repo/packages/canvas-model/dist/ packages/canvas-model/dist/
COPY --from=build /repo/packages/db/dist/ packages/db/dist/
COPY --from=build /repo/packages/api/dist/ packages/api/dist/
COPY --from=build /repo/packages/runtime-core/dist/ packages/runtime-core/dist/
COPY --from=build /repo/packages/theme/dist/ packages/theme/dist/
COPY --from=build /repo/packages/runtime-react/dist/ packages/runtime-react/dist/
COPY --from=build /repo/packages/story-map/dist/ packages/story-map/dist/
COPY --from=build /repo/packages/llm/dist/ packages/llm/dist/
COPY --from=build /repo/packages/queue/dist/ packages/queue/dist/
COPY --from=build /repo/packages/storage/dist/ packages/storage/dist/
COPY --from=build /repo/packages/generation/dist/ packages/generation/dist/
# 小秘书(ADR-086):适配包的 dist 已经打进了 Pi 和 openai SDK,运行阶段不装 Pi(它只是适配包的开发依赖)
COPY --from=build /repo/packages/assistant/dist/ packages/assistant/dist/
COPY --from=build /repo/packages/assistant-kernel/dist/ packages/assistant-kernel/dist/
# 凌波 Wiki(ADR-094):小秘书搜文章、文章里的数字块
COPY --from=build /repo/packages/wiki/dist/ packages/wiki/dist/
COPY --from=build /repo/apps/server/dist/ apps/server/dist/
COPY --from=build /repo/apps/server/codex-link-pkg/ apps/server/codex-link-pkg/
# 生产依赖按 lockfile 精确安装(workspace 依赖以 symlink 链入,自带 dist)
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/server... --prod --store-dir /pnpm/store
# 播放器网页字体的源文件(A3b):发布时按作品文字生成子集。霞鹜文楷 v1.530,OFL-1.1,按 sha256 校验
ADD --checksum=sha256:2d73eea94ad808999d90c0000c239a84a33b09d4bc6ab6c5b8bbf1eda8a7fc8b --chmod=644 \
  https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Regular.ttf /opt/fonts/LXGWWenKai-Regular.ttf
# 西文展示字体(B4):google/fonts 锁定提交。Special Elite(Apache-2.0)给蒸汽朋克,Chakra Petch(OFL-1.1,无保留字体名)给未来科技
ADD --checksum=sha256:a776fcb4ceb8bdf03e2967688ebdad42680de5b91a7e62c17e718ae212d14bc4 --chmod=644 \
  https://raw.githubusercontent.com/google/fonts/5026800714d07231937d92eb4cceabf06e05d74e/apache/specialelite/SpecialElite-Regular.ttf /opt/fonts/SpecialElite-Regular.ttf
ADD --checksum=sha256:98fcd638baa5c81ff0316b7538ce330ee3b23b1302726de3526d5933a8ecf986 --chmod=644 \
  https://raw.githubusercontent.com/google/fonts/5026800714d07231937d92eb4cceabf06e05d74e/ofl/chakrapetch/ChakraPetch-Regular.ttf /opt/fonts/ChakraPetch-Regular.ttf
# 鹦鹉螺的西文正文字体:Old Standard TT(OFL-1.1,无保留字体名),同一锁定提交
ADD --checksum=sha256:42717a1280b523a506ca2b0285cca380e77fe214b1f6e3d75a8b925005f19eac --chmod=644 \
  https://raw.githubusercontent.com/google/fonts/5026800714d07231937d92eb4cceabf06e05d74e/ofl/oldstandardtt/OldStandard-Regular.ttf /opt/fonts/OldStandard-Regular.ttf
ENV PLAYER_FONT_DIR=/opt/fonts
WORKDIR /repo/apps/server
EXPOSE 3001
CMD ["node", "dist/main.js"]
