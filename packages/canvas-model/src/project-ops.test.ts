import { describe, expect, it } from "vitest";
import { applyProjectOp, invertProjectOp, keepMineProject, replayProjectOps, type ProjectInfoDoc } from "./project-ops";

const doc: ProjectInfoDoc = {
  title: "雾都疑云",
  synopsis: "民国上海",
  premise: "设定",
  stylePrompt: "胶片",
  chapters: [{ id: "c1", title: "第一章" }],
  variables: [{ key: "trust", entity: "gu", type: "number", initial: 0, description: "信任" }, { key: "trust", type: "number", initial: 0 }],
};

describe("作品信息的操作", () => {
  it("旧值对得上才改;对不上是冲突,带上现在的值", () => {
    const ok = applyProjectOp(doc, { op: "set", target: { kind: "project" }, field: "title", old: "雾都疑云", value: "雾都" });
    expect(ok.outcome.status).toBe("applied");
    expect(ok.doc.title).toBe("雾都");
    expect(doc.title).toBe("雾都疑云");
    const clash = applyProjectOp(ok.doc, { op: "set", target: { kind: "project" }, field: "title", old: "雾都疑云", value: "别的" });
    expect(clash.outcome).toEqual({ status: "conflict", current: "雾都" });
    const mine = applyProjectOp(ok.doc, keepMineProject({ op: "set", target: { kind: "project" }, field: "title", old: "雾都疑云", value: "别的" }, clash.outcome as never));
    expect(mine.doc.title).toBe("别的");
  });

  it("章节按 id、变量按实体加变量名认;可选字段能去掉,必填的不能", () => {
    const r = replayProjectOps(doc, [
      { op: "set", target: { kind: "chapter", chapter: "c1" }, field: "epigraph", value: "雾起" },
      { op: "set", target: { kind: "variable", key: "trust", entity: "gu" }, field: "description", old: "信任" },
      { op: "set", target: { kind: "project" }, field: "synopsis", old: "民国上海" },
      { op: "set", target: { kind: "project" }, field: "title", old: "雾都疑云" },
      { op: "set", target: { kind: "chapter", chapter: "nope" }, field: "title", value: "x" },
      { op: "set", target: { kind: "project" }, field: "visibility", value: "public" },
    ]);
    expect(r.outcomes.map((o) => (o.status === "rejected" ? o.rule : o.status))).toEqual(["applied", "applied", "applied", "shape", "target-missing", "field"]);
    expect(r.doc.chapters![0]!.epigraph).toBe("雾起");
    expect(r.doc.variables[0]!.description).toBeUndefined();
    expect(r.doc.variables[1]).toEqual(doc.variables[1]);
    expect("synopsis" in r.doc).toBe(false);
  });

  it("章节结算整份替换,形状按章节结算校验", () => {
    const recap = { event: "雾散了", quotes: [{ speaker: "gu", text: "原来如此" }] };
    const t = { kind: "chapter" as const, chapter: "c1" };
    const ok = applyProjectOp(doc, { op: "set", target: t, field: "recap", value: recap });
    expect(ok.outcome.status).toBe("applied");
    expect(ok.doc.chapters![0]!.recap).toEqual(recap);
    const bad = applyProjectOp(doc, { op: "set", target: t, field: "recap", value: { event: "", quotes: [] } });
    expect(bad.outcome.status).toBe("rejected");
    const off = applyProjectOp(ok.doc, { op: "set", target: t, field: "recap", old: recap });
    expect(off.doc.chapters![0]).toEqual({ id: "c1", title: "第一章" });
  });

  it("逆操作把旧值放回", () => {
    const op = { op: "set" as const, target: { kind: "project" as const }, field: "synopsis", old: "民国上海", value: "新的" };
    const done = applyProjectOp(doc, op).doc;
    expect(applyProjectOp(done, invertProjectOp(op)).doc).toEqual(doc);
  });
});
