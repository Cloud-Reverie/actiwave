import { describe, expect, it } from "vitest";
import { Shot } from "@actiwave/dsl";
import { joinShotDoc, shotCanvas, type ShotDoc } from "@actiwave/canvas-model";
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

// 画布板:第 1 拍首帧接一个 AI 图片节点(归属开始),它的参考口接一张上传的图;参考口接顾晚秋的设定图;还有一张草稿
const doc: ShotDoc = {
  ...shot,
  board: {
    nodes: [
      { id: "n_ai", kind: "imageAi", owner: { beatId: "b1", when: "start" }, refs: [{ node: "n_file" }] },
      { id: "n_file", kind: "image", asset: { assetId: "11111111-1111-4111-8111-111111111111" } },
      { id: "n_draft", kind: "image", asset: { assetId: "22222222-2222-4222-8222-222222222222" } },
    ],
    beats: [{ beatId: "b1", first: { node: "n_ai" }, refs: [{ entity: "gu" }] }],
  },
};
const boardCanvas = shotCanvas(doc, {
  shots: [{ id: "s1", title: "雨夜" }],
  storylines: [],
  codex: [{ id: "gu", name: "顾晚秋", type: "character" }],
  variables: [],
});

describe("connections on the board", () => {
  it("groups a beat's image ports and offers 接入 only where the page says the port can take more", () => {
    const groups = connectionsOf({ kind: "beat", id: "b1" }, doc, boardCanvas, { canAddImage: (p) => "beat" in p && p.port !== "first" });
    const first = groups.find((g) => g.key === "image:first")!;
    expect(first.rows.map((r) => [r.text, r.target?.id])).toEqual([["AI 图 · 第 1 拍开始时", "n_ai"]]);
    expect(first.add).toBeUndefined();
    expect(groups.find((g) => g.key === "image:last")!.add).toEqual({ kind: "imagePort", port: { beat: "b1", port: "last" } });
    expect(groups.find((g) => g.key === "image:refs")!.rows.map((r) => r.text)).toEqual(["顾晚秋"]);
    // 没给判断函数:一个「接入」都不给
    expect(connectionsOf({ kind: "beat", id: "b1" }, doc, boardCanvas).some((g) => g.add?.kind === "imagePort")).toBe(false);
  });

  it("lists an image node's refs and where its picture goes", () => {
    const ai = connectionsOf({ kind: "image", id: "n_ai" }, doc, boardCanvas, { imageName: (id) => (id === "n_file" ? "雨巷.png" : undefined) });
    expect(ai.map((g) => g.key)).toEqual(["refs", "image"]);
    expect(ai[0]!.rows.map((r) => r.text)).toEqual(["雨巷.png"]);
    expect(ai[1]!.rows.map((r) => [r.text, r.note])).toEqual([["第 1 拍", "首帧"]]);
    const file = connectionsOf({ kind: "image", id: "n_file" }, doc, boardCanvas);
    expect(file.map((g) => g.key)).toEqual(["image"]);
    expect(file[0]!.rows.map((r) => [r.target?.id, r.note])).toEqual([["n_ai", "当参考图"]]);
    const draft = connectionsOf({ kind: "image", id: "n_draft" }, doc, boardCanvas);
    expect(draft[0]!.rows).toEqual([]);
    expect(draft[0]!.empty).toBe("还没接到哪里，是一张草稿");
  });

  it("names image nodes and switches between them with wired ones first", () => {
    expect(nodeLabel({ kind: "image", id: "n_ai" }, doc, boardCanvas)).toBe("AI 图 · 第 1 拍开始时");
    expect(nodeLabel({ kind: "image", id: "n_file" }, doc, boardCanvas, { imageName: () => "雨巷.png" })).toBe("雨巷.png");
    expect(nodeLabel({ kind: "image", id: "n_draft" }, doc, boardCanvas)).toBe("图片");
    expect(siblingsOf({ kind: "image", id: "n_draft" }, doc, boardCanvas).map((r) => r.id)).toEqual(["n_ai", "n_file", "n_draft"]);
  });

  it("shows where an entity's picture is wired", () => {
    const groups = connectionsOf({ kind: "entity", id: "gu" }, doc, boardCanvas);
    expect(groups.find((g) => g.key === "portrait")!.rows.map((r) => [r.text, r.note])).toEqual([["第 1 拍", "参考图"]]);
  });
});

describe("editorOf / siblingsOf / nodeLabel", () => {
  it("maps nodes to editors", () => {
    expect(editorOf({ kind: "shot", id: "s1" }, shot)).toBe("shotProps");
    expect(editorOf({ kind: "shot", id: "s2" }, shot)).toBe("portal");
    expect(editorOf({ kind: "entity", id: "gu" }, shot)).toBe("entityRef");
    expect(editorOf({ kind: "image", id: "x" }, shot)).toBeNull();
    expect(editorOf({ kind: "image", id: "n_ai" }, doc)).toBe("imageAi");
    expect(editorOf({ kind: "image", id: "n_file" }, doc)).toBe("imageFile");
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

describe("指定成片(第 2B 期)", () => {
  const doc = joinShotDoc(
    Shot.parse({ id: "s1", beats: [{ id: "b1", video: { assetId: "v1" } }, { id: "b2", video: null }, { id: "b3" }] }),
    { nodes: [{ id: "n_v", kind: "video", asset: { assetId: "v2" }, at: { x: 0, y: 0 } }], beats: [] },
  );
  const c = shotCanvas(doc, { shots: [{ id: "s1" }], storylines: [], codex: [], variables: [] });
  const names = { videoName: (r: { assetId: string }) => (r.assetId === "v1" ? "雨夜.mp4" : r.assetId === "v2" ? "备用.mp4" : undefined) };

  it("节拍的「指定成片」一组写出现在的状态,接着的视频能跳过去", () => {
    const g = (beat: string) => connectionsOf({ kind: "beat", id: beat }, doc, c, names).find((x) => x.key === "video")!;
    expect(g("b1").rows.map((r) => [r.text, r.target])).toEqual([["雨夜.mp4", { kind: "video", id: "@b1" }]]);
    expect(g("b1").video).toEqual({ beat: "b1", state: "asset" });
    expect([g("b2").empty, g("b2").video?.state]).toEqual(["不放视频", "none"]);
    expect(g("b3").video?.state).toBe("generated");
  });

  it("视频节点:编辑器、称呼、接到哪一拍、← → 口上的在前", () => {
    expect(editorOf({ kind: "video", id: "@b1" }, doc)).toBe("video");
    expect(editorOf({ kind: "video", id: "n_v" }, doc)).toBe("video");
    expect(editorOf({ kind: "video", id: "@b3" }, doc)).toBeNull();
    expect(nodeLabel({ kind: "video", id: "@b1" }, doc, c, names)).toBe("第 1 拍 · 指定成片");
    expect(nodeLabel({ kind: "video", id: "n_v" }, doc, c, names)).toBe("备用.mp4");
    expect(connectionsOf({ kind: "video", id: "@b1" }, doc, c, names)[0]!.rows.map((r) => [r.text, r.note])).toEqual([["第 1 拍", "指定成片"]]);
    expect(connectionsOf({ kind: "video", id: "n_v" }, doc, c, names)[0]!.rows).toEqual([]);
    expect(siblingsOf({ kind: "video", id: "n_v" }, doc, c).map((r) => r.id)).toEqual(["@b1", "n_v"]);
  });
});
