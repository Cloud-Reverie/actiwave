# 鹦鹉螺（`nautilus`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；铭牌与入口图标是 ADR-072 补充引入的位图。本文件不在版本目录里，不进对象存储。

## 版本 2

| 文件 | 尺寸 | 来源 |
| --- | --- | --- |
| `2/plate/normal.webp` | 333×86 | 拆分素材包 `ui/buttons/menu-blank.png`（去字的雕花底板），WebP 质量 90 |
| `2/plate/active.webp` | 333×86 | 同一张底板，面板区域按上亮下暗调成海青、边框略提亮（一次性 PIL 处理） |
| `2/plate/primary.webp` | 322×98 | 拆分素材包 `ui/buttons/continue-blank.png`（「继续」那块海青铭板，带两组菱形花饰） |
| `2/icons/gallery.webp` | 64×64 | `ui/icons/icon-journal.png`（翻开的书），裁去透明边后居中放进正方形 |
| `2/icons/codex.webp` | 64×64 | `ui/icons/icon-fish-frame.png`（鱼画框），同上 |
| `2/icons/ending.webp` | 64×64 | `ui/icons/icon-bookmark.png`（带星的书签），同上 |

- 来源：同事 2026-12-09 的《海底两万里》主菜单设计稿，由用户用图像模型拆成分层素材包（1280×720 基准，41 张 PNG）；用户确认同事的设计稿可商用。
- 设计稿原图是 1280×720，素材都是 1 倍图，高分屏上略软；拿到更高分辨率的源文件后按同样比例替换，并按 P-121 升纹样包版本、放进新的版本目录。
- 素材包里还有场景分层（舱壁、海景、人物、道具）、圆形系统按钮、进度条与标题字，目前没用：场景适合做具体作品的封面，不适合做回廊全景（全景要 2048×576、中间留空）。
