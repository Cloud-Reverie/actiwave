import { describe, expect, it } from "vitest";
import { shotInfoOps, shotInfoProblem } from "./shot-info-ops";

describe("剧情分支页改分镜信息", () => {
  const before = { title: "雨夜", intent: "压抑", chapter: "ch1" };

  it("只发改了的字段,带旧值", () => {
    expect(shotInfoOps(before, { title: "雨夜", intent: "压抑" })).toEqual([]);
    expect(shotInfoOps(before, { title: "雨夜·续", intent: "压抑" })).toEqual([
      { op: "set", target: { kind: "shot" }, field: "title", old: "雨夜", value: "雨夜·续" },
    ]);
  });

  it("没标题的分镜不带旧值;清空导演意图写空串;改成未分章 = 去掉章节", () => {
    const ops = shotInfoOps({ title: null, intent: "压抑", chapter: "ch1" }, { title: "新名", intent: "", chapter: null });
    expect(ops).toEqual([
      { op: "set", target: { kind: "shot" }, field: "title", value: "新名" },
      { op: "set", target: { kind: "shot" }, field: "intent", old: "压抑", value: "" },
      { op: "set", target: { kind: "shot" }, field: "chapter", old: "ch1" },
    ]);
  });

  it("没改章节就不碰章节;从未分章改到某章不带旧值", () => {
    expect(shotInfoOps({ title: "a", intent: "", chapter: undefined }, { title: "a", intent: "" })).toEqual([]);
    expect(shotInfoOps({ title: "a", intent: "", chapter: undefined }, { title: "a", intent: "", chapter: "ch2" })).toEqual([
      { op: "set", target: { kind: "shot" }, field: "chapter", value: "ch2" },
    ]);
  });

  it("冲突和拒绝拼成一句话;都写成了没有话", () => {
    const ops = shotInfoOps(before, { title: "x", intent: "y", chapter: "gone" });
    expect(shotInfoProblem(ops, ops.map(() => ({ status: "applied" as const })))).toBeNull();
    expect(
      shotInfoProblem(ops, [
        { status: "conflict", current: "别处的名字" },
        { status: "applied" },
        { status: "rejected", rule: "chapter-missing", message: "章节已经不在了" },
      ]),
    ).toBe("标题刚在别处改过，没有覆盖；面板里留着你填的，再点一次保存就用你的；所属章节：章节已经不在了");
  });
});
