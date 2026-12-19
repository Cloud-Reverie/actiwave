import { describe, expect, it } from "vitest";
import type { ShotBoard } from "@actiwave/dsl";
import type { GenVideoModel } from "@actiwave/canvas-model";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { applyChange, invertChange, type StagedChange, type WorkCopy } from "./changeset";
import { describeChanges } from "./describe";
import { BOARD_TOOLS, boardAssetIds, ShotBoardEditInput } from "./board-tools";
import { EDIT_TOOLS, runEdit, type EditState } from "./edit-tools";
import { applyGenOp, invertGenOp, type GenModels } from "./gen";
import { READ_TOOLS } from "./read-tools";
import { assetListOutput, resolveAssetQuery, AssetListInput } from "./asset-list";
import { mediaSettingsPending, resolveMediaTargets, stagedForMedia } from "./media";
import { ToolInputError } from "./tools";

const caps = (o: Partial<GenVideoModel["capabilities"]> = {}): GenVideoModel["capabilities"] => ({
  firstFrame: true, lastFrame: true, subjectRefs: 3, refsExcludeFrames: true, textOnly: true, maxPromptChars: 2000,
  durations: [], durationRange: { min: 4, max: 10 }, resolutions: ["720P", "1080P"], defaultResolution: "720P", ...o,
});
const price = { table: [], discountPermille: 1000 };
const MODELS: GenModels = {
  video: [
    { key: "seedance-2-5", label: "Seedance 2.5", isDefault: true, capabilities: caps(), price },
    { key: "minimax-h3", label: "海螺 H3", isDefault: false, capabilities: caps({ resolutions: ["768P", "1080P"], defaultResolution: "768P", lastFrame: false, subjectRefs: 0 }), price },
    { key: "old-video", label: "旧视频模型", isDefault: false, offline: true, capabilities: caps(), price },
  ],
  image: [{ key: "h3-image", label: "H3 图片", isDefault: true }, { key: "image-01", label: "Image-01", isDefault: false }],
  text: [{ key: "deepseek", label: "DeepSeek", isDefault: true }, { key: "minimax-m3", label: "MiniMax M3", isDefault: false }],
};

const AI_NODE_BOARD: ShotBoard = {
  nodes: [{ id: "node_ai1", kind: "imageAi", owner: { beatId: "b_s1s_1", when: "start" }, picked: { assetId: "ast_pick" } }],
  beats: [{ beatId: "b_s1s_1", first: { node: "node_ai1" } }],
};
const base: WorkCopy = { project: DEMO_PROJECT, boards: { s1_shen: AI_NODE_BOARD }, genDefaults: {}, models: MODELS };
const start = (work: WorkCopy = base): EditState => ({ base: work, work, staged: [] });
let seq = 0;
const ids = { newContentId: (p: string) => `${p}_t${++seq}`, now: () => "2026-12-19T00:00:00.000Z" };
const board = BOARD_TOOLS[0]!;
const boardEdit = (input: unknown, state: EditState, extra: { usableImages?: Set<string> } = {}) =>
  runEdit(board, ShotBoardEditInput.parse(input), state, { ...ids, ...extra });
const meta = EDIT_TOOLS.find((t) => t.spec.name === "work_edit_meta")!;
const metaEdit = (input: unknown, state: EditState) => runEdit(meta, meta.spec.input.parse(input), state, ids);
const beatBoard = (w: WorkCopy, beat: string) => w.boards.s1_shen?.beats.find((b) => b.beatId === beat);

function applyAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of staged) {
    const r = applyChange(w, c);
    expect(r.outcome.status).toBe("applied");
    w = r.work;
  }
  return w;
}
function undoAll(work: WorkCopy, staged: readonly StagedChange[]): WorkCopy {
  let w = work;
  for (const c of [...staged].reverse()) {
    const r = applyChange(w, invertChange(c));
    expect(r.outcome.status).toBe("applied");
    w = r.work;
  }
  return w;
}

describe("第三期:每拍的模型和分辨率(set_gen)", () => {
  it("按模型名选,分辨率按模型的写法存;和作品默认一样时不存", () => {
    const r = boardEdit({ shot: "雾夜现场·沈砚", edits: [{ action: "set_gen", beats: [1], model: "海螺h3", resolution: "1080p" }] }, start());
    expect(beatBoard(r.state.work, "b_s1s_1")?.gen).toEqual({ modelKey: "minimax-h3", resolution: "1080P" });
    const views = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(views[0]).toMatchObject({ where: "第 1 拍 · 画布板", field: "本拍生成设置", before: "跟随作品默认", after: "海螺 H3 · 1080P" });
    // 换回后台默认的模型和它的默认档 = 回到跟随作品默认,和原来一样,这一项去掉
    const back = boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1], model: "Seedance 2.5" }] }, r.state);
    expect(beatBoard(back.state.work, "b_s1s_1")?.gen).toBeUndefined();
    expect(back.state.staged).toHaveLength(0);
  });

  it("all = 每一拍各一项;只给分辨率用这一拍现在的模型;null 回到跟随", () => {
    const r = boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: "all", resolution: "1080P" }] }, start());
    expect(r.state.staged).toHaveLength(2);
    expect(beatBoard(r.state.work, "b_s1s_2")?.gen).toEqual({ modelKey: "seedance-2-5", resolution: "1080P" });
    const clear = boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: ["b_s1s_2"], model: null }] }, r.state);
    expect(beatBoard(clear.state.work, "b_s1s_2")).toBeUndefined();
    expect(clear.state.staged).toHaveLength(1);
  });

  it("不认识、已下线的模型和没有的档都报错并列出能选的", () => {
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1], model: "Sora" }] }, start())).toThrow(/能选的有:Seedance 2.5\(后台默认\)、海螺 H3/);
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1], model: "旧视频模型" }] }, start())).toThrow(/已下线/);
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1], model: "海螺 H3", resolution: "720P" }] }, start())).toThrow(/没有 720P 这一档,能选:768P、1080P/);
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1] }] }, start())).toThrow(ToolInputError);
  });
});

describe("第三期:接线(connect / disconnect / set_prefer)", () => {
  it("接设定的定妆照、指定槽位;没有的槽位报错列出有图的槽位", () => {
    const r = boardEdit({ shot: "s1_shen", edits: [
      { action: "connect", beats: [2], port: "first", image: { entity: "沈砚", slot: "side" } },
      { action: "connect", beats: [2], port: "refs", image: { entity: "雾巷" } },
    ] }, start());
    expect(beatBoard(r.state.work, "b_s1s_2")).toMatchObject({ first: { entity: "shen_yan", slot: "side" }, refs: [{ entity: "fog_alley" }] });
    const views = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(views.map((v) => v.after)).toEqual(["设定「沈砚」的side", "设定「雾巷」的主图(还没有图)"]);
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [2], port: "first", image: { entity: "沈砚", slot: "back" } }] }, start()))
      .toThrow(/有图的槽位:front.*side/);
    // 雾巷只有夜景、黎明两张槽位图,没有主图:接上后提醒生成时拿不到图
    expect(JSON.parse(r.output.text).note).toMatch(/设定「雾巷」还没有定妆照或主图/);
  });

  it("换掉接着 AI 图节点的首帧:卡片上的原值写成人话,不写节点 id", () => {
    const r = boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [1], port: "first", image: { entity: "沈砚" } }] }, start());
    const [view] = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(view).toMatchObject({ before: "AI 图(第 1 拍开头)", after: "设定「沈砚」的定妆照(还没有图)" });
    expect(JSON.stringify(view)).not.toMatch(/node_/);
  });

  it("接素材库的图:先加图片节点再接;同一张图第二拍直接接已有节点;不能用的素材报错", () => {
    const usableImages = new Set(["11111111-1111-4111-8111-111111111111"]);
    const r = boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: "all", port: "refs", image: { asset: "11111111-1111-4111-8111-111111111111" } }] }, start(), { usableImages });
    const nodes = r.state.work.boards.s1_shen!.nodes.filter((n) => n.kind === "image");
    expect(nodes).toHaveLength(1);
    expect(beatBoard(r.state.work, "b_s1s_1")?.refs).toEqual([{ node: nodes[0]!.id }]);
    expect(beatBoard(r.state.work, "b_s1s_2")?.refs).toEqual([{ node: nodes[0]!.id }]);
    const views = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(views[0]!.notes).toContain("在画布板上加一个图片节点接上");
    expect(boardAssetIds(ShotBoardEditInput.parse({ shot: "s1_shen", edits: [{ action: "connect", beats: [1], port: "refs", image: { asset: "x1" } }] }))).toEqual(["x1"]);
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [1], port: "refs", image: { asset: "22222222-2222-4222-8222-222222222222" } }] }, start(), { usableImages }))
      .toThrow(/不是本作品已就绪的图片/);
    // 断开:按素材认出接着的节点
    const off = boardEdit({ shot: "s1_shen", edits: [{ action: "disconnect", beats: [1], port: "refs", image: { asset: "11111111-1111-4111-8111-111111111111" } }] }, r.state, { usableImages });
    expect(beatBoard(off.state.work, "b_s1s_1")?.refs).toBeUndefined();
  });

  it("断首帧时尾帧一起断;尾帧要先有首帧;模型不接的口给提醒", () => {
    const withLast = boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [1], port: "last", image: { entity: "雾巷", slot: "dawn" } }] }, start());
    expect(beatBoard(withLast.state.work, "b_s1s_1")).toMatchObject({ first: { node: "node_ai1" }, last: { entity: "fog_alley", slot: "dawn" } });
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [2], port: "last", image: { entity: "雾巷" } }] }, start())).toThrow(/尾帧要先有首帧/);
    const off = boardEdit({ shot: "s1_shen", edits: [{ action: "disconnect", beats: [1], port: "first" }] }, withLast.state);
    expect(beatBoard(off.state.work, "b_s1s_1")).toBeUndefined();
    const h3 = boardEdit({ shot: "s1_shen", edits: [
      { action: "set_gen", beats: [1], model: "海螺 H3" },
      { action: "connect", beats: [1], port: "refs", image: { entity: "沈砚", slot: "front" } },
    ] }, withLast.state);
    expect(JSON.parse(h3.output.text).note).toMatch(/第 1 拍现在用的 海螺 H3 不接尾帧;第 1 拍现在用的 海螺 H3 不接参考图/);
  });

  it("首尾帧和参考图都接了时提醒二选一;set_prefer 定下来,null 清掉", () => {
    const r = boardEdit({ shot: "s1_shen", edits: [{ action: "connect", beats: [1], port: "refs", image: { entity: "沈砚", slot: "front" } }] }, start());
    expect(JSON.parse(r.output.text).note).toMatch(/首尾帧和参考图都接了,Seedance 2.5 只能用一边/);
    const p = boardEdit({ shot: "s1_shen", edits: [{ action: "set_prefer", beats: [1], prefer: "refs" }] }, r.state);
    expect(beatBoard(p.state.work, "b_s1s_1")?.prefer).toBe("refs");
    expect(describeChanges(p.state.base, p.state.work, p.state.staged).at(-1)).toMatchObject({ field: "首尾帧与参考图用哪边", after: "用参考图" });
    const q = boardEdit({ shot: "s1_shen", edits: [{ action: "set_prefer", beats: [1], prefer: null }] }, p.state);
    expect(beatBoard(q.state.work, "b_s1s_1")?.prefer).toBeUndefined();
  });

  it("AI 图节点:参考口只能接 refs;改画面提示词(自己写)和出图模型;撤销回到原样", () => {
    expect(() => boardEdit({ shot: "s1_shen", edits: [{ action: "connect", node: "node_ai1", port: "first", image: { entity: "沈砚" } }] }, start())).toThrow(/只有参考口/);
    const r = boardEdit({ shot: "s1_shen", edits: [
      { action: "connect", node: "node_ai1", port: "refs", image: { entity: "沈砚", slot: "front" } },
      { action: "set_image_node", node: "node_ai1", prompt: "雾中侧影,煤气灯逆光", model: "Image-01" },
    ] }, start());
    const node = r.state.work.boards.s1_shen!.nodes[0]!;
    expect(node).toMatchObject({ refs: [{ entity: "shen_yan", slot: "front" }], prompt: { src: "mine", text: "雾中侧影,煤气灯逆光" }, modelKey: "image-01" });
    const views = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(views.map((v) => [v.where, v.field, v.after])).toEqual([
      ["画布板 · AI 图(第 1 拍开头)", "参考图", "设定「沈砚」的front"],
      ["画布板 · AI 图(第 1 拍开头)", "画面提示词", "自己写:雾中侧影,煤气灯逆光"],
      ["画布板 · AI 图(第 1 拍开头)", "图片模型", "Image-01"],
    ]);
    const applied = applyAll(base, r.state.staged);
    expect(applied.boards.s1_shen).toEqual(r.state.work.boards.s1_shen);
    expect(undoAll(applied, r.state.staged).boards.s1_shen).toEqual(AI_NODE_BOARD);
  });
});

describe("第三期:作品的生成默认(work_edit_meta.genDefaults)", () => {
  const withOwn: WorkCopy = { ...base, boards: { s1_shen: { ...AI_NODE_BOARD, beats: [{ beatId: "b_s1s_1", first: { node: "node_ai1" }, gen: { modelKey: "seedance-2-5", resolution: "1080P" } }] } } };

  it("换默认模型时原来的默认分辨率新模型没有就一起去掉;列出单独选了模型的拍", () => {
    const s0 = start({ ...withOwn, genDefaults: { resolution: "720P" } });
    const r = metaEdit({ genDefaults: { videoModel: "海螺 H3" } }, s0);
    expect(r.state.work.genDefaults).toEqual({ videoModelKey: "minimax-h3" });
    const out = JSON.parse(r.output.text);
    expect(out.note).toMatch(/海螺 H3 没有原来默认的 720P 这一档/);
    expect(out.note).toMatch(/「雾夜现场·沈砚」第 1 拍/);
    const views = describeChanges(r.state.base, r.state.work, r.state.staged);
    expect(views[0]).toMatchObject({ group: { res: "project" }, where: "作品", field: "生成默认", before: "默认视频模型:跟随后台默认\n默认分辨率:720P", after: "默认视频模型:海螺 H3\n默认分辨率:模型默认档" });
    expect(views[0]!.notes[0]).toMatch(/单独选了模型的拍不跟着变/);
    // 应用、撤销
    const applied = applyAll(s0.work, r.state.staged);
    expect(applied.genDefaults).toEqual({ videoModelKey: "minimax-h3" });
    expect(undoAll(applied, r.state.staged).genDefaults).toEqual({ resolution: "720P" });
  });

  it("写提示词的模型、分辨率按默认模型的档检查;已下线、不认识的报错;同一项再改合并", () => {
    const r = metaEdit({ genDefaults: { promptModel: "minimax m3", resolution: "1080p" } }, start());
    expect(r.state.work.genDefaults).toEqual({ resolution: "1080P", promptModelKey: "minimax-m3" });
    expect(() => metaEdit({ genDefaults: { resolution: "4K" } }, start())).toThrow(/Seedance 2.5 没有 4K 这一档/);
    expect(() => metaEdit({ genDefaults: { videoModel: "旧视频模型" } }, start())).toThrow(/已下线/);
    const again = metaEdit({ genDefaults: { promptModel: null } }, r.state);
    expect(again.state.work.genDefaults).toEqual({ resolution: "1080P" });
  });

  it("GenOp:旧值对不上就是冲突;逆操作放回原值", () => {
    expect(applyGenOp({ videoModelKey: "x" }, { op: "set", field: "videoModelKey", old: "y", value: "z" }).outcome).toEqual({ status: "conflict", current: "x" });
    expect(invertGenOp({ op: "set", field: "resolution", value: "720P" })).toEqual({ op: "set", field: "resolution", old: "720P" });
  });

  it("没有模型清单时改不了生成设置", () => {
    const { models: _m, ...bare } = base;
    expect(() => metaEdit({ genDefaults: { videoModel: "海螺 H3" } }, start(bare))).toThrow(/没有读到可选的模型清单/);
  });
});

describe("第三期:shot_get 的画布板视图和 asset_list", () => {
  it("board=true 带上每拍的连线、模型和分辨率,节点和作品默认", () => {
    const shotGet = READ_TOOLS.find((t) => t.spec.name === "shot_get")!;
    const out = JSON.parse(shotGet.run(shotGet.spec.input.parse({ shots: ["s1_shen"], board: true }), { ...base, genDefaults: { videoModelKey: "minimax-h3" } }).text);
    const b = out.shots[0].board;
    expect(b.beats[0]).toMatchObject({ beat: 1, first: "AI 图 node_ai1(第 1 拍开头)", gen: { model: "海螺 H3", from: "作品默认", resolution: "768P" } });
    expect(b.nodes[0]).toMatchObject({ id: "node_ai1", kind: "AI 图", for: "第 1 拍开头", prompt: "跟随剧本", picked: true, model: "跟随后台默认" });
    expect(out.genDefaults).toMatchObject({ videoModel: "海螺 H3", promptModel: "DeepSeek(跟随后台默认)" });
    expect(out.videoModels.map((m: { name: string }) => m.name)).toEqual(["Seedance 2.5", "海螺 H3"]);
    // 不带 board 时没有画布板
    expect(JSON.parse(shotGet.run(shotGet.spec.input.parse({ shots: ["s1_shen"] }), base).text).shots[0].board).toBeUndefined();
  });

  it("asset_list:三选一;分镜素材标出用在哪里", () => {
    expect(() => resolveAssetQuery(AssetListInput.parse({ shot: "s1_shen", library: true }), DEMO_PROJECT)).toThrow(/三个里填一个/);
    const q = resolveAssetQuery(AssetListInput.parse({ shot: "雾夜现场·沈砚" }), DEMO_PROJECT);
    expect(q).toEqual({ scope: "shot", shotId: "s1_shen", limit: 20 });
    const out = JSON.parse(assetListOutput(q, [
      { id: "ast_pick", kind: "image", status: "ready", adopted: false, source: "ai", name: null, createdAt: "2026-12-19T10:00:00.000Z", provenance: { skill: "shot.beat.frame", shotId: "s1_shen", beatId: "b_s1s_1", nodeId: "node_ai1", candidate: 2 }, usableImage: true },
      { id: "ast_v", kind: "video", status: "generating", adopted: false, source: "ai", name: null, createdAt: "2026-12-19T10:01:00.000Z", provenance: { skill: "video.beat", shotId: "s1_shen", beatId: "b_s1s_2" }, usableImage: false },
    ], base, 2).text);
    expect(out.items[0]).toMatchObject({ id: "ast_pick", kind: "图片", status: "已就绪", where: "第 1 拍的AI 图(节点 node_ai1,第 2 张候选)", usedIn: ["AI 图 node_ai1(第 1 拍开头) 挑中的图"], canConnect: true });
    expect(out.items[1]).toMatchObject({ kind: "视频", status: "生成中", where: "第 2 拍生成的视频" });
  });
});

describe("第三期:设置刚改、还没应用时不出生成卡", () => {
  const targets = (shot = "s1_shen") => resolveMediaTargets(DEMO_PROJECT, { kind: "video", shots: [{ shot }] });

  it("画布板刚改的分镜出首帧、视频不出卡;只改台词的照常出卡(卡上标先应用);配音不受影响", () => {
    const r = boardEdit({ shot: "s1_shen", edits: [{ action: "set_gen", beats: [1], model: "海螺 H3" }] }, start());
    const staged = stagedForMedia(r.state.staged);
    expect([...staged.boards]).toEqual(["s1_shen"]);
    expect(mediaSettingsPending("video", targets(), staged)).toMatch(/^「雾夜现场·沈砚」的画布板设置这一轮刚改过、还没应用/);
    expect(mediaSettingsPending("frame", targets(), staged)).toBeDefined();
    expect(mediaSettingsPending("voice", targets(), staged)).toBeUndefined();
    expect(mediaSettingsPending("video", targets("s2_chase"), staged)).toBeUndefined();

    const shotEdit = EDIT_TOOLS.find((t) => t.spec.name === "shot_edit")!;
    const text = runEdit(shotEdit, shotEdit.spec.input.parse({ shot: "s1_shen", edits: [{ action: "set_shot", title: "雾夜·沈砚" }] }), start(), ids);
    const textOnly = stagedForMedia(text.state.staged);
    expect([...textOnly.shots]).toEqual(["s1_shen"]);
    expect(textOnly.boards.size).toBe(0);
    expect(mediaSettingsPending("video", targets(), textOnly)).toBeUndefined();
  });

  it("作品的生成默认刚改:所有分镜都先应用再出卡", () => {
    const r = metaEdit({ genDefaults: { videoModel: "海螺 H3" } }, start());
    const staged = stagedForMedia(r.state.staged);
    expect(staged.defaults).toBe(true);
    expect(mediaSettingsPending("video", targets("s2_chase"), staged)).toMatch(/^作品的生成默认这一轮刚改过/);
  });
});
