# 鹦鹉螺（`nautilus`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；铭牌与入口图标是 ADR-072 补充引入的位图。本文件不在版本目录里，不进对象存储。

## 版本 2

| 文件 | 尺寸 | 来源 |
| --- | --- | --- |
| `2/plate/normal.webp` | 760×160 | 程序渲染：`packages/theme/scripts/render-nautilus-plates.mjs`（SVG 光照滤镜，Chromium 截图，canvas 编码 WebP 0.9） |
| `2/plate/active.webp` | 760×160 | 同上（海青底的高亮态） |
| `2/icons/gallery.webp` | 112×112 | 程序渲染：`packages/theme/scripts/render-nautilus-icons.mjs`（翻开的书） |
| `2/icons/codex.webp` | 112×112 | 同上（鱼） |
| `2/icons/ending.webp` | 112×112 | 同上（带星的书签） |

- 全部由仓库里的脚本从矢量路径渲染，没有使用外部图片或生成模型，没有授权问题；改图后重跑脚本，并按 P-121 升纹样包版本、放进新的版本目录。
- 外形参考同事 2026-12-09 的主菜单设计稿（深青、旧金、四角内凹的双线铭框、卷草端饰），不含设计稿像素。
