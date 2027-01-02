import { describe, expect, it } from "vitest";
import { readMs } from "./beat-lines";
import { groupRows, rowStarts } from "./row-reveal";

const rect = (top: number, width: number, height = 20) => ({ top, bottom: top + height, width });

describe("一句折成几行时一行一行出现（ADR-103）", () => {
  it("同一行里的说话人、高亮词、正文归成一行，份额按宽度算", () => {
    const rows = groupRows([rect(100, 60), rect(101, 240, 18), rect(130, 100)], 95, 60);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ bottom: 30, share: 0.75 }); // 第一行底 120 与第二行顶 130 的中线
    expect(rows[1]).toEqual({ bottom: 55, share: 0.25 });
  });

  it("限行裁掉的行不算", () => {
    expect(groupRows([rect(0, 300), rect(24, 300), rect(48, 300)], 0, 48)).toHaveLength(2);
  });

  it("没有排版信息（服务端、测试环境）：没有行，整句直接显示", () => {
    expect(groupRows([], 0, 0)).toEqual([]);
  });

  it("时间够：按读完要多久分给各行", () => {
    const text = "「不是一头鲸。是一个我们还没命名的东西。」";
    expect(rowStarts([{ bottom: 30, share: 0.6 }, { bottom: 55, share: 0.4 }], text, 9000)).toEqual([0, Math.round(readMs(text) * 0.6)]);
    expect(rowStarts([{ bottom: 30, share: 0.6 }, { bottom: 55, share: 0.4 }], text, null)).toEqual([0, Math.round(readMs(text) * 0.6)]);
  });

  it("停留得比读完还短：换句之前每一行都亮过", () => {
    const starts = rowStarts([{ bottom: 30, share: 0.5 }, { bottom: 55, share: 0.5 }], "一二三四五六七八九十一二三四五六七八九十", 1000);
    expect(starts).toEqual([0, 500]);
  });
});
