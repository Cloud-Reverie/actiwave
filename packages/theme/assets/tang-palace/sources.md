# 唐·宫阙（`tang-palace`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；管线见 ADR-061 补充九。本文件不在版本目录里，不进对象存储。

## 版本 3

图形版本因回廊门窗放大与过场幕小窗（ADR-061 补充，2026-12-02）升到 3，位图没有改：`3/backdrop/` 下两张与版本 2 逐字节相同，从 `2/backdrop/` 复制而来。

## 版本 2

图形版本因主题背景（ADR-068）升到 2，位图没有改：`2/backdrop/` 下两张与版本 1 逐字节相同，从 `1/backdrop/` 复制而来（同一版本目录写入后不再覆盖，升版本就要有新目录）。

## 版本 1

| 文件 | 尺寸 | 体积 | 来源 |
| --- | --- | --- | --- |
| `1/backdrop/landscape.webp` | 2048×576 | 48.3 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |
| `1/backdrop/portrait.webp` | 576×2048 | 33.9 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |

### 提示词

横版（2048×576）：

> Ultra-wide panoramic night landscape painting in the style of Tang dynasty blue-green landscape (qinglu shanshui) murals, warm dark umber and deep brown night sky with a faint vermilion glow near the horizon, a large pale full moon in the upper right, faint stars, soft ruyi-shaped clouds. Distant layered mountains in muted warm grey-brown. Along the horizon, silhouettes of Tang dynasty palace halls with gently sloping hip roofs, deep eaves and chiwei ridge ornaments, small warm lantern windows. Foreground at the very bottom: dark still water with gentle ripples reflecting lantern light, a few pine and willow silhouettes at the far left and right edges. The middle band of the image is calm, open and uncluttered (empty misty plain) so that map markers can be placed over it. Muted, low-contrast, dark tones, gold and vermilion accents, painterly mineral pigments, no text, no people, no modern objects.

竖版（576×2048）：

> Tall vertical night landscape painting in the style of Tang dynasty blue-green landscape (qinglu shanshui) murals, warm dark umber and deep brown night sky with a faint vermilion glow, a large pale full moon near the top right, faint stars, soft ruyi-shaped clouds. In the lower third, layered misty mountains in warm grey-brown and silhouettes of Tang dynasty palace halls with gently sloping hip roofs, deep eaves and chiwei ridge ornaments, small warm lantern windows. At the very bottom, dark still water reflecting lantern light, a pine branch at one side edge. The central vertical band of the image is calm, open and uncluttered (empty misty sky and plain) so that map markers can be placed over it. Muted, low-contrast, dark tones, gold and vermilion accents, painterly mineral pigments, no text, no people, no modern objects.

### 形制与文化核对

- 屋面平缓、出檐深远、正脊两端鸱尾的殿宇剪影，未出现明清特征（黄琉璃瓦、龙吻、清式彩画）；画幅小，细部不承担形制考证，主体形制以矢量造型（楼阁、殿宇）为准。
- 设色取青绿山水的矿物色感，夜景暖褐底、朱与金点缀；没有文字、人物与现代物件。
- 结论：通过（2026-11-28，开发自查，未经专家复核）：殿宇剪影屋面平缓、出檐深，没有黄琉璃瓦与龙吻；细部尺度小，不作形制依据。
