# 蒸汽朋克（`steampunk`）位图素材登记

素材规格见 [docs/design/ornament-pack-assets.md](../../../../docs/design/ornament-pack-assets.md)；管线见 ADR-061 补充九。本文件不在版本目录里，不进对象存储。

## 版本 3

图形版本因回廊门窗放大与过场幕小窗（ADR-061 补充，2026-12-02）升到 3，位图没有改：`3/backdrop/` 下两张与版本 2 逐字节相同，从 `2/backdrop/` 复制而来。

## 版本 2

图形版本因主题背景（ADR-068）升到 2，位图没有改：`2/backdrop/` 下两张与版本 1 逐字节相同，从 `1/backdrop/` 复制而来（同一版本目录写入后不再覆盖，升版本就要有新目录）。

## 版本 1

| 文件 | 尺寸 | 体积 | 来源 |
| --- | --- | --- | --- |
| `1/backdrop/landscape.webp` | 2048×576 | 60.9 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |
| `1/backdrop/portrait.webp` | 576×2048 | 66.3 KB | MiniMax `image-01` 文生图（2026-11-28），候选 1 张，`cwebp -q 78` |

### 提示词

横版（2048×576）：

> Ultra-wide panoramic night cityscape illustration, Victorian steampunk industrial harbour city in the 1880s, warm dark umber and smoky brown sky with drifting steam and a hazy brass-coloured moon in the upper right. Along the horizon: silhouettes of brick factories, cast-iron bridges, clock towers, tall chimneys with plumes of steam, a moored airship with a riveted brass gondola, gas lamps glowing amber, a few verdigris copper domes with patina green accents. Foreground at the very bottom: dark canal water reflecting lamp light, iron railings and gears at the far left and right edges. The middle band of the image is calm, open and uncluttered (misty empty water and sky) so that map markers can be placed over it. Muted, low-contrast, dark tones, brass and copper accents, painterly engraving texture, no text, no people, no modern objects, no screens.

竖版（576×2048）：

> Tall vertical night illustration, Victorian steampunk city in the 1880s, warm dark umber and smoky brown sky with drifting steam, a hazy brass-coloured moon near the top, an airship with a riveted brass gondola high in the sky. In the lower third: silhouettes of a clock tower, brick factories, chimneys with steam plumes, cast-iron bridge, gas lamps glowing amber, verdigris copper domes. At the very bottom: dark canal water reflecting lamp light, iron railing with a gear at one side edge. The central vertical band is calm, open and uncluttered (empty steamy sky) so that map markers can be placed over it. Muted, low-contrast, dark tones, brass and copper accents, painterly engraving texture, no text, no people, no modern objects, no screens.

### 形制与文化核对

- 维多利亚时代（19 世纪 80 年代）港口工业城的夜景：砖砌工厂、铸铁桥、钟楼、烟囱与蒸汽、飞艇、煤气灯、铜绿穹顶。
- 虚构类型，核对重点是风格一致与没有现代元素（屏幕、霓虹）。
- 结论：通过（2026-11-28，开发自查，未经专家复核）：无屏幕、无文字；铸铁桥占据中段，节点与道路叠在其上仍可读（洗色压暗）。
