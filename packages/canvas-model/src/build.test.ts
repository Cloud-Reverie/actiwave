import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { deleteOp, insertOp, moveOp, moveToIndexOp, setOp } from "./build";
import { applyOp, invertOp } from "./ops";

function shot(): Shot {
  return Shot.parse({
    id: "s1",
    beats: [{ id: "b1", description: "推门" }, { id: "b2" }, { id: "b3" }],
    ending: { tone: "good" },
  });
}

const ids = (s: Shot) => s.beats.map((b) => b.id);

describe("拼操作", () => {
  it("改字段带上旧值;值一样时不拼;去掉字段时不带 value", () => {
    const s = shot();
    expect(setOp(s, { kind: "beat", beat: "b1" }, "description", "推门")).toBeUndefined();
    const op = setOp(s, { kind: "beat", beat: "b1" }, "description", "推开门")!;
    expect(op).toEqual({ op: "set", target: { kind: "beat", beat: "b1" }, field: "description", old: "推门", value: "推开门" });
    expect(applyOp(s, op).shot.beats[0]!.description).toBe("推开门");
    const clear = setOp(s, { kind: "shot" }, "ending.tone", undefined)!;
    expect(clear).toEqual({ op: "set", target: { kind: "shot" }, field: "ending.tone", old: "good" });
    expect(applyOp(s, clear).shot.ending).toBeUndefined();
    expect(setOp(s, { kind: "beat", beat: "nope" }, "description", "x")).toBeUndefined();
  });

  it("加一项缺省排在最后;删一项带上整项和前一项,逆操作原样加回", () => {
    const s = shot();
    const ins = insertOp(s, { kind: "beats" }, { id: "b4" });
    expect(ins).toMatchObject({ op: "insert", after: "b3" });
    expect(ids(applyOp(s, ins).shot)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(ids(applyOp(s, insertOp(s, { kind: "beats" }, { id: "b0" }, null)).shot)).toEqual(["b0", "b1", "b2", "b3"]);
    const del = deleteOp(s, { kind: "beats" }, "b2")!;
    expect(del).toMatchObject({ op: "delete", id: "b2", after: "b1" });
    const gone = applyOp(s, del).shot;
    expect(ids(gone)).toEqual(["b1", "b3"]);
    expect(ids(applyOp(gone, invertOp(del)).shot)).toEqual(["b1", "b2", "b3"]);
    expect(deleteOp(s, { kind: "beats" }, "nope")).toBeUndefined();
  });

  it("调顺序:顺序没变时不拼;按位置挪", () => {
    const s = shot();
    expect(moveOp(s, { kind: "beats" }, "b2", "b1")).toBeUndefined();
    expect(ids(applyOp(s, moveOp(s, { kind: "beats" }, "b3", null)!).shot)).toEqual(["b3", "b1", "b2"]);
    expect(ids(applyOp(s, moveToIndexOp(s, { kind: "beats" }, "b1", 2)!).shot)).toEqual(["b2", "b3", "b1"]);
    expect(ids(applyOp(s, moveToIndexOp(s, { kind: "beats" }, "b3", 1)!).shot)).toEqual(["b1", "b3", "b2"]);
    expect(moveToIndexOp(s, { kind: "beats" }, "b2", 1)).toBeUndefined();
  });
});
