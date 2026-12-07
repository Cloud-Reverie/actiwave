# 工具箱服务(ADR-070):不走 CI 打包上传,服务器按 VERSION 只在版本变化时就地构建一次
FROM alpine:3.20
RUN apk add --no-cache nodejs ffmpeg tini
WORKDIR /app
COPY server.mjs ./
USER nobody
ENV STORAGE_DIR=/storage PORT=8090
EXPOSE 8090
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.mjs"]
