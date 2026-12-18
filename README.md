# ActiWave · 凌波

AI 原生互动影游（AVG）创作与发布平台，线上地址 <https://actiwave.ai>。

```
apps/        server（NestJS API）· web（Next.js 唯一站点）· agent（生成 worker）· builder（导出构建机）· shell（Tauri 2 客户端壳：电脑端单作品 App 与移动端作品库）
packages/    dsl · runtime-core · runtime-react · api · db · queue · llm · generation · storage · config
docs/        项目文档（入口：docs/README.md）
marketing/   投资人页、宣传概念页与宣传片脚本
docker/      本地与生产 compose
scripts/     run.sh（本地控制）· deploy.sh（生产发布）· nginx 配置 · 备份
```

## 快速开始

```bash
corepack enable
pnpm install
pnpm db:up
pnpm build                    # 迁移和 seed 读 server 的编译产物
pnpm --filter @actiwave/server db:migrate   # SQL 迁移 + 内容迁移并开放(ADR-079)
SEED_ADMIN_PASSWORD=admin12345 pnpm --filter @actiwave/server db:seed
pnpm dev                      # server :3001 · web :3002
```

详细步骤与注意事项见 [docs/development/setup.md](docs/development/setup.md)。

## 文档

- [项目概览与当前状态](docs/overview.md)
- [架构](docs/architecture/overview.md) · [内容模型](docs/product/content-model.md) · [需求](docs/product/requirements.md)
- [部署](docs/operations/deploy.md) · [排障](docs/operations/troubleshooting.md)
- [坑清单](docs/development/pitfalls.md) · [架构决策 ADR](docs/adr/README.md)
