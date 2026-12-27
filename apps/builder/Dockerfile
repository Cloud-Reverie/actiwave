# 构建上下文 = monorepo 根(code/):
#   docker build -f apps/builder/Dockerfile .
# 前置:通用壳发布包放在 apps/builder/shell-assets/(Deploy 工作流与 deploy.sh 会用 gh 下载;不进 git)
#   actiwave-shell-macos-universal.zip、actiwave-shell-windows-x64.zip、actiwave-shell-android.apk
# 生产以本地模式运行(ADR-048):直接消费导出队列,读写共享 storage volume,不经公网传输。
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
# pnpm 预装进基础层;依赖下载走 BuildKit 缓存目录 /pnpm/store(跨构建复用,不进镜像层)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/builder/package.json apps/builder/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/builder... --store-dir /pnpm/store
COPY apps/builder/ apps/builder/
RUN pnpm --filter @actiwave/builder... run build

# 外部工具:rcodesign(Mac 包临时签名,Apple 官方 codesign 的跨平台实现)+ 解出通用壳
FROM debian:bookworm-slim AS tools
ARG RCODESIGN_VERSION=0.29.0
ARG RCODESIGN_SHA256=dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl unzip && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL -o /tmp/rcodesign.tar.gz \
      "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign%2F${RCODESIGN_VERSION}/apple-codesign-${RCODESIGN_VERSION}-x86_64-unknown-linux-musl.tar.gz" \
 && echo "${RCODESIGN_SHA256}  /tmp/rcodesign.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/rcodesign.tar.gz -C /tmp \
 && install -m 755 /tmp/apple-codesign-${RCODESIGN_VERSION}-x86_64-unknown-linux-musl/rcodesign /usr/local/bin/rcodesign
COPY apps/builder/shell-assets/ /tmp/shell-assets/
RUN cd /tmp/shell-assets && test -f actiwave-shell-macos-universal.zip -a -f actiwave-shell-windows-x64.zip -a -f actiwave-shell-android.apk \
      || { echo "缺少通用壳发布包:先 gh release download shell-v<版本> 到 apps/builder/shell-assets/" >&2; exit 1; } \
 && mkdir -p /opt/actiwave-shell/macos-app /opt/actiwave-shell/windows-app \
 && unzip -q /tmp/shell-assets/actiwave-shell-macos-universal.zip -d /opt/actiwave-shell/macos-app \
 && unzip -q /tmp/shell-assets/actiwave-shell-windows-x64.zip -d /opt/actiwave-shell/windows-app \
 && install -D -m 644 /tmp/shell-assets/actiwave-shell-android.apk /opt/actiwave-shell/android-app/actiwave-shell-android.apk \
 && test -d "/opt/actiwave-shell/macos-app/ActiWave Player.app" -a -f /opt/actiwave-shell/windows-app/actiwave-player.exe

FROM node:22-bookworm-slim
WORKDIR /repo
ENV COREPACK_NPM_REGISTRY=https://registry.npmmirror.com
ENV NODE_ENV=production
ENV SHELL_BUNDLED_DIR=/opt/actiwave-shell
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
COPY --from=tools /usr/local/bin/rcodesign /usr/local/bin/rcodesign
# rcodesign 公证时经 HTTPS 上传到 Apple(S3),用系统 CA 证书库;slim 镜像没有,不带会 panic「no CA certificates found」
COPY --from=tools /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
COPY --from=tools /opt/actiwave-shell /opt/actiwave-shell
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/ packages/
COPY apps/builder/package.json apps/builder/
# 构建产物从 build 阶段拿(dockerignore 排除了源 dist)
COPY --from=build /repo/packages/db/dist/ packages/db/dist/
COPY --from=build /repo/packages/api/dist/ packages/api/dist/
# 契约里小秘书的设置和人设来自 @actiwave/assistant(纯逻辑,ADR-086)
COPY --from=build /repo/packages/assistant/dist/ packages/assistant/dist/
COPY --from=build /repo/packages/dsl/dist/ packages/dsl/dist/
COPY --from=build /repo/packages/runtime-core/dist/ packages/runtime-core/dist/
COPY --from=build /repo/packages/theme/dist/ packages/theme/dist/
COPY --from=build /repo/packages/queue/dist/ packages/queue/dist/
COPY --from=build /repo/packages/storage/dist/ packages/storage/dist/
COPY --from=build /repo/apps/builder/dist/ apps/builder/dist/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile --filter @actiwave/builder... --prod --store-dir /pnpm/store
WORKDIR /repo/apps/builder
CMD ["node", "dist/index.js"]
