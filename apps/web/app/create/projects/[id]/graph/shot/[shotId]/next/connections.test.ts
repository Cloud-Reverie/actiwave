import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { shotCanvas } from "@actiwave/canvas-model";
import { connectionsOf, editorOf, nodeLabel, siblingsOf } from "./connections";

const shot = Shot.parse({
  id: "s1",
  title: "雨夜",
  beats: [
    { id: "b1", description: "@顾晚秋 推门", dialogue: [{ id: "l1", speaker: "旁白", text: "雨很大" }] },
    { id: "b2" },
  ],
  choices: [
    {
      id: "ch_a",
      anchorBeat: "b2",
      narration: "要不要跟上去？",
      options: [
        { id: "opt_a", label: "跟上去", goto: "s2", effects: [{ key: "trust", op: "add", value: 1 }] },
        { id: "opt_b", label: "留下" },
      ],
      idle: { clips: [{ src: { beat: "b1" } }] },
    },
  ],
});

const canvas = shotCanvas(shot, {
  shots: [
    { id: "s0", title: "开场", choices: [{ options: [{ goto: "s1" }] }] },
    { id: "s1", title: "雨夜" },
    { id: "s2", title: "追逐" },
  ],
  storylines: [],
  codex: [{ id: "gu", name: "顾晚秋", type: "character" }],
  variables: [{ key: "trust", type: "number", initial: 0 }],
});

describe("connectionsOf", () => {
  it("lists a beat's ports with jumpable rows and offers a new choice on an empty trigger", () => {
    const groups = connectionsOf({ kind: "beat", id: "b1" }, shot, canvas);
    const byKey = new Map(groups.map((g) => [g.key, g]));
    expect(byKey.get("entry")?.rows.map((r) => r.text)).toEqual(["开场"]);
    expect(byKey.get("trigger")?.add).toEqual({ kind: "newChoice", beat: "b1" });
    expect(byKey.get("videoOut")?.rows[0]?.target).toEqual({ kind: "choice", id: "ch_a" });
    expect(byKey.get("mention")?.rows[0]?.target).toEqual({ kind: "entity", id: "gu" });
  });

  it("groups a choice by option; an option without a target offers to pick a shot", () => {
    const groups = connectionsOf({ kind: "choice", id: "ch_a" }, shot, canvas);
    expect(groups.map((g) => g.key)).toEqual(["trigger", "idle", "option:opt_a", "option:opt_b"]);
    const [trigger, idle, a, b] = groups;
    expect(trigger!.rows[0]?.target).toEqual({ kind: "beat", id: "b2" });
    expect(idle!.rows[0]?.text).toBe("第 1 拍");
    expect(a!.rows.map((r) => r.text)).toEqual(["追逐", "trust"]);
    expect(a!.add).toBeUndefined();
    expect(b!.add).toEqual({ kind: "pickShot", choice: "ch_a", option: "opt_b" });
  });

  it("shows where a variable is written and which beats mention an entity", () => {
    const [vars] = connectionsOf({ kind: "variable", id: "$global.trust" }, shot, canvas);
    expect(vars!.rows[0]).toMatchObject({ target: { kind: "choice", id: "ch_a" }, note: "选项「跟上去」" });
    const [ent] = connectionsOf({ kind: "entity", id: "gu" }, shot, canvas);
    expect(ent!.rows.map((r) => r.text)).toEqual(["第 1 拍"]);
  });

  it("lists the shot's own entries and exits", () => {
    const groups = connectionsOf({ kind: "shot", id: "s1" }, shot, canvas);
    expect(groups.find((g) => g.key === "in")?.rows.map((r) => r.text)).toEqual(["开场"]);
    expect(groups.find((g) => g.key === "out")?.rows.map((r) => r.text)).toEqual(["追逐"]);
  });
});

describe("editorOf / siblingsOf / nodeLabel", () => {
  it("maps nodes to editors", () => {
    expect(editorOf({ kind: "shot", id: "s1" }, "s1")).toBe("shotProps");
    expect(editorOf({ kind: "shot", id: "s2" }, "s1")).toBe("portal");
    expect(editorOf({ kind: "entity", id: "gu" }, "s1")).toBe("entityRef");
    expect(editorOf({ kind: "image", id: "x" }, "s1")).toBeNull();
  });

  it("switches beats in axis order and does not switch choices", () => {
    expect(siblingsOf({ kind: "beat", id: "b2" }, shot, canvas).map((r) => r.id)).toEqual(["b1", "b2"]);
    expect(siblingsOf({ kind: "choice", id: "ch_a" }, shot, canvas)).toEqual([]);
    expect(siblingsOf({ kind: "shot", id: "s2" }, shot, canvas).map((r) => r.id)).toEqual(["s2"]);
  });

  it("names nodes the way the modal shows them", () => {
    expect(nodeLabel({ kind: "beat", id: "b2" }, shot, canvas)).toBe("第 2 拍");
    expect(nodeLabel({ kind: "choice", id: "ch_a" }, shot, canvas)).toBe("选择 · 要不要跟上去？");
    expect(nodeLabel({ kind: "shot", id: "s1" }, shot, canvas)).toBe("本镜");
  });
});
