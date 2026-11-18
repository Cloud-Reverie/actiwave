# 营销物料

| 路径 | 内容 |
| --- | --- |
| `investor-intro.html` + `investor-assets/` | 投资人介绍页（自包含，可直接打开或部署为静态页） |
| `promo-concepts.html` | 宣传概念页（自包含） |
| `promo-covers/` | 90 秒宣传片封面与片尾图 |
| `promo-scripts/` | 宣传片制作脚本（录屏剪辑、字幕、配音、混音） |

宣传片成片、录屏、逐帧图和配音等大文件**不进 git**，放在工作区 `../marketing/`（相对 `code/`）：

- `promo-videos/`：各版本成片（mp4）
- `promo-assets/`：frames*、recordings、shots、voice*、concept-frames 等中间产物

脚本里的相对路径（`../`、`frames*/`、`voice*/`）是按"脚本与产物在同一目录"写的。运行前把需要的脚本复制到工作区 `marketing/promo-assets/` 中执行，成片输出到上一级后再移入 `promo-videos/`。配音脚本会读取 `apps/server/.env` 中的 MiniMax 密钥。
