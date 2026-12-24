# 鹦鹉螺（`nautilus`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；铭牌、图标、圆钮、进度条、面板边框、结局章与立绘框是 ADR-072 补充引入的位图。本文件不在版本目录里，不进对象存储。

## 版本 2

除航海图外都是 2 倍图，由图像模型参照同事 2026-12-09 的《海底两万里》主菜单设计稿重绘（用户确认同事的设计稿可商用；第二批、第三批素材交付里附有制作提示词）。PNG 转 WebP：全景质量 78，其余 90。

| 文件 | 尺寸 | 内容 |
| --- | --- | --- |
| `2/plate/normal.webp`、`active.webp` | 666×172 | 雕花铭牌常态、悬停（切片 80 / 128） |
| `2/plate/primary.webp` | 644×196 | 「继续」海青主操作铭牌（切片 92 / 208） |
| `2/icons/gallery.webp`、`codex.webp`、`ending.webp` | 128×128 | 书本、鱼画框、星形书签 |
| `2/icons/settings.webp`、`quit.webp` | 64×64 | 齿轮、带箭头的门 |
| `2/round/normal.webp`、`active.webp` | 128×128 | 空底圆钮两态 |
| `2/progress/track.webp` | 1200×40 | 空轨道（两端保留 48） |
| `2/progress/fill.webp` | 64×14 | 金色填充，横向平铺 |
| `2/progress/milestone.webp`、`milestone-lit.webp` | 56×56 | 菱形节点暗、亮 |
| `2/panel/frame.webp` | 512×512 | 面板边框，中心透明（切片 128） |
| `2/seal/normal.webp`、`lit.webp` | 256×256 | 舷窗结局章暗、亮（玻璃直径约 124） |
| `2/portrait/frame.webp` | 480×640 | 椭圆立绘框（开口 40, 40, 399×560） |
| `2/slider/knob.webp`、`knob-active.webp` | 64×64 | 音量滑块圆钮两态（第三批） |
| `2/chip/normal.webp`、`active.webp` | 240×88 | 设置页小铭牌两态（切片 32，第三批） |
| `2/tab/normal.webp`、`active.webp` | 176×112 | 图鉴分类书签两态（左右切片 24，第三批） |
| `2/icons/sound.webp` | 64×64 | 喇叭（第二批交付，第三批起使用） |
| `2/icons/sound-off.webp`、`gallery-small.webp`、`codex-small.webp`、`close.webp` | 64×64 | 控制条小图标：静音、航图、合拢书册、关闭叉（第三批） |
| `2/map/zh.webp`、`en.webp` | 2560×1440 | 地图式选路页的航海图，海域名中英文各一张（ADR-097） |
| `2/backdrop/landscape.webp`、`portrait.webp` | 2048×576、576×2048 | 海底遗迹回廊全景（中间一带留空） |

- 航海图不是图像模型出的，由 [map.mjs](map.mjs) 画出来：海岸线取自 Natural Earth 1:50m（公有领域），不画国界；字体 Noto Serif SC、EB Garamond（OFL）只画进图里。WebP 质量 82。
- 交付时核对过：尺寸、透明边、亮暗两态逐像素对齐、九宫格切片安全区、平铺接缝。
- 改图后按 P-121 升纹样包版本、放进新的版本目录。
