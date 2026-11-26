import { describe, expect, it } from "vitest";
import { estimateQueue, median, type ActiveTask } from "./queue-eta";

const now = new Date("2026-11-26T10:00:00Z");
const at = (sec: number) => new Date(now.getTime() - sec * 1000);
const task = (id: string, kind: string, status: ActiveTask["status"], createdSecAgo: number, startedSecAgo?: number): ActiveTask => ({
  id,
  kind,
  status,
  createdAt: at(createdSecAgo),
  startedAt: startedSecAgo === undefined ? null : at(startedSecAgo),
});

describe("median", () => {
  it("奇偶都对,空为 null", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20, 30, 40])).toBe(25);
    expect(median([])).toBeNull();
  });
});

describe("estimateQueue", () => {
  it("排队按创建顺序数前面几个;两路并发时每两个算一轮", () => {
    const r = estimateQueue(
      [
        task("run1", "image", "generating", 100, 20),
        task("q2", "image", "pending", 50),
        task("q1", "image", "pending", 80),
        task("q3", "image", "pending", 10),
      ],
      { image: 60 },
      { image: 2 },
      now,
    );
    expect(r.get("run1")).toEqual({ ahead: 0, etaSec: 40 });
    expect(r.get("q1")).toEqual({ ahead: 1, etaSec: 60 });
    expect(r.get("q2")).toEqual({ ahead: 2, etaSec: 120 });
    expect(r.get("q3")).toEqual({ ahead: 3, etaSec: 120 });
  });

  it("不同类型各排各的;没有历史耗时只给位置", () => {
    const r = estimateQueue([task("img", "image", "pending", 5), task("vid", "video", "pending", 50)], { image: null }, {}, now);
    expect(r.get("img")).toEqual({ ahead: 0, etaSec: null });
    expect(r.get("vid")).toEqual({ ahead: 0, etaSec: null });
  });

  it("生成中超出常规耗时:不再给时间", () => {
    const r = estimateQueue([task("slow", "video", "generating", 600, 500)], { video: 120 }, { video: 1 }, now);
    expect(r.get("slow")).toEqual({ ahead: 0, etaSec: null });
  });
});
