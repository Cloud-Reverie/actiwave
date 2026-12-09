import { describe, expect, it } from "vitest";
import { nineSlice } from "./nine-slice";

describe("位图九宫格（ADR-072 补充）", () => {
  it("边框宽度恒为 0、切片显示宽度放在 border-image-width：元素再小也不会被边框撑大", () => {
    const s = nineSlice({ url: "/f/frame.webp", slice: [128, 128, 128, 128], width: [60, 60, 60, 60], repeat: "round" });
    expect(s.borderWidth).toBe(0);
    expect(s.borderImageWidth).toBe("60px 60px 60px 60px");
    expect(s.borderImageSlice).toBe("128 128 128 128");
    expect(s.borderImageRepeat).toBe("round");
    const bar = nineSlice({ url: "/f/track.webp", slice: [0, 48, 0, 48], width: [0, 16.84, 0, 16.84], fill: true });
    expect(bar.borderImageSlice).toBe("0 48 0 48 fill");
    expect(bar.borderImageWidth).toBe("0 16.8px 0 16.8px");
  });
});
