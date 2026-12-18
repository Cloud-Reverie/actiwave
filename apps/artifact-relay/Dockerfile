# 产物下载中转(P-136):不进生产 compose,也不随 Deploy 构建;在中转机上就地构建(那台是 ARM64)
FROM node:22-alpine
RUN apk add --no-cache tini
WORKDIR /app
COPY server.mjs ./
USER node
ENV PORT=8080
EXPOSE 8080
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.mjs"]
