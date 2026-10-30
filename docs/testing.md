# 测试与隔离环境

在仓库根执行，使用 Node >=22、pnpm 10。`pnpm install --frozen-lockfile` 后先 `pnpm build` 构建依赖声明。server 的 NestJS 测试保留 SWC 装饰器元数据配置。

- `pnpm test` / `pnpm test:unit`：全仓纯单测，不创建/清空数据库，不执行 server e2e setup。
- `pnpm typecheck`：全仓类型检查。
- `pnpm test:integration`：真实 Postgres 数据库/API 测试，默认串行。

## 运行数据库集成测试

推荐单独的 Postgres 17 容器；不要使用开发库管理员连接。以下凭据仅用于临时测试容器：

```bash
docker run --detach --rm --name actiwave-integration-pg \
  -e POSTGRES_USER=actiwave_test -e POSTGRES_PASSWORD=test-only \
  -e POSTGRES_DB=postgres -p 127.0.0.1:55432:5432 postgres:17-alpine
docker exec actiwave-integration-pg pg_isready -U actiwave_test -d postgres
TEST_DATABASE_ADMIN_URL=postgres://actiwave_test:test-only@127.0.0.1:55432/postgres pnpm test:integration
docker stop actiwave-integration-pg
```

每次运行创建随机 `actiwave_test_<uuid>` 数据库、执行全部迁移并生成临时存储目录；结束后清理。配置缺失、非本机地址、非 `/postgres` 管理库或带 URL 参数时，在连接前拒绝。不会 DROP 已存在的固定库。失败或手动强杀进程可能留下本次随机库/临时目录，只在确认无其他测试使用后手动清理。

默认使用 mock 渠道，不注入生产密钥。globalSetup 显式设置测试 JWT/APP_SECRET、builder token、存储路径；测试从空库起步，不能依赖本机路由或资产。

## CI

GitHub Actions 使用 Postgres 17 service 和健康检查，执行 frozen install、build、typecheck、unit、integration。集成测试不进入 Turbo 缓存。以实际 Actions 运行结果判定远端通过；本地同等命令通过不能代替远端状态。

## 本地构建纪律

Next dev 与 build 不可共用 `.next`。有开发进程时在临时副本构建，或安排停止开发进程后构建，不直接覆盖正在使用的产物。
