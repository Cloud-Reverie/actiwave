# 未来科技（`future-tech`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；管线见 ADR-061 补充九。本文件不在版本目录里，不进对象存储。

## 版本 3

图形版本因回廊门窗放大与过场幕小窗（ADR-061 补充，2026-12-02）升到 3，位图没有改：`3/backdrop/` 下两张与版本 2 逐字节相同，从 `2/backdrop/` 复制而来。

## 版本 2

图形版本因主题背景（ADR-068）升到 2，位图没有改：`2/backdrop/` 下两张与版本 1 逐字节相同，从 `1/backdrop/` 复制而来（同一版本目录写入后不再覆盖，升版本就要有新目录）。

## 版本 1

| 文件 | 尺寸 | 体积 | 来源 |
| --- | --- | --- | --- |
| `1/backdrop/landscape.webp` | 2048×576 | 16.3 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |
| `1/backdrop/portrait.webp` | 576×2048 | 13.8 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |

### 提示词

横版（2048×576）：

> Ultra-wide panoramic night scene, original far-future research outpost on a quiet alien coastline, deep navy and near-black sky with a faint cyan aurora and a small distant ringed planet in the upper right, sparse stars. Along the horizon: minimal geometric low-rise structures with soft cyan light strips, slender antenna masts, a large circular signal dish, a few amber warning lights. Foreground at the very bottom: dark glassy water reflecting cyan light, faint hexagonal grid lines on a platform edge at the far left and right. The middle band of the image is calm, open and uncluttered (dark empty water and haze) so that map markers can be placed over it. Muted, low-contrast, dark tones, cyan and amber accents, clean digital painting, original design not resembling any existing film or game, no text, no logos, no people.

竖版（576×2048）：

> Tall vertical night scene, original far-future research outpost, deep navy and near-black sky with a faint cyan aurora, a small distant ringed planet near the top, sparse stars. In the lower third: minimal geometric structures with soft cyan light strips, a slender antenna mast and a large circular signal dish, a few amber warning lights. At the very bottom: dark glassy water reflecting cyan light, faint hexagonal grid lines on a platform edge at one side. The sky is a smooth even gradient with no vertical bars, beams, towers or monoliths. The central vertical band is calm, open and uncluttered (empty dark sky and haze) so that map markers can be placed over it. Muted, low-contrast, dark tones, cyan and amber accents, clean digital painting, original design not resembling any existing film or game, no text, no logos, no people.

### 形制与文化核对

- 原创的远未来海岸科考站：低矮几何建筑、青色灯带、天线桅杆、圆形信号碟、琥珀色警示灯、带环行星与极光。
- 核对重点是原创性：不模仿任何已有影视或游戏的标志性设计；没有文字与标志。
- 结论：通过（2026-11-28，开发自查，未经专家复核）：竖版第一次生成天空里有一道竖直暗条，提示词加「天空平滑渐变、不要竖条」后重生成（portrait2）。
