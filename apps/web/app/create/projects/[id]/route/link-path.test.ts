import { describe, expect, it } from "vitest";
import { linkPath } from "./link-path";
import { STOP_BOX } from "./route-view";

const mid = STOP_BOX.h / 2;
/** 从第 0 列的一张卡到第 2 列的一张卡,中间一列在 x = 236 */
const from = { x: STOP_BOX.w, y: mid };
const to = { x: 472, y: mid };

describe("章节路线图上的线(ADR-097)", () => {
  it("中间没有别的卡:一条曲线直接过去", () => {
    expect(linkPath(from, to, [{ x: 236, y: 172 }]).path).toBe(`M152,64 C312,64 312,64 472,64`);
    expect(linkPath(from, to, [{ x: 236, y: 172 }])).toMatchObject({ x: 312, y: 64 });
  });

  it("正好有一张卡挡在中间:从近的一边绕过去,不从卡片底下穿", () => {
    const below = linkPath(from, to, [{ x: 236, y: -20 }]);
    expect(below.y).toBe(-20 + STOP_BOX.h + 18);
    const above = linkPath(from, to, [{ x: 236, y: 40 }]);
    expect(above.y).toBe(10);
  });

  it("近的一边又被别的卡挡住:走另一边;都绕不开时照平常画", () => {
    const y = linkPath(from, to, [{ x: 236, y: -20 }, { x: 236, y: 130 }]).y;
    expect(y).toBe(-50);
    const wall = Array.from({ length: 9 }, (_, i) => ({ x: 236, y: -600 + i * 134 }));
    expect(linkPath(from, to, [...wall, { x: 150, y: -40 }]).path).toBe("M152,64 C312,64 312,64 472,64");
  });

  it("往回拉的线不绕", () => {
    expect(linkPath(to, from, [{ x: 236, y: 0 }]).path).toContain("C");
  });
});
