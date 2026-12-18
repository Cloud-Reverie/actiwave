import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWN_CONTENT_MIGRATIONS, contentGateOf } from "@actiwave/db/content-gate";
import { CONTENT_MIGRATIONS, implementationsMatchKnownList } from "./index";
import { PROMPT_TEXT_MAX, Shot, boardIntegrityIssues, emptyBoard, type ShotBoard } from "@actiwave/dsl";
import { parseShotDoc } from "@actiwave/canvas-model";
import { buildFirstFrameBoard, type BeatFrameFacts } from "./first-frames";
import { convertOldPrompt, splitBeatPrompts, splitPromptSkillOverride, type SkillOverrideRow } from "./prompts";
import { convertShotDoc, stripBundlePrompts } from "./storyboard-rework";

const names = new Map([
  ["shen_yan", "沈砚"],
  ["fog_lane", "雾巷"],
]);

const goodBeat = (id: string, lines: Array<{ id?: string; speaker: string; text: string }> = []) => ({
  id,
  durationMs: 3000,
  description: "雾里",
  shotSize: "中景",
  cameraMove: "固定",
  lighting: "",
  dialogue: lines,
  sfx: "",
});

describe("内容迁移的登记", () => {
  it("代码里的实现和 KNOWN_CONTENT_MIGRATIONS 一一对应、顺序相同", () => {
    expect(implementationsMatchKnownList()).toBe(true);
    expect(CONTENT_MIGRATIONS.map((m) => m.id)).toEqual([...KNOWN_CONTENT_MIGRATIONS]);
  });

  it("部署前的检查脚本按标记行之间的文字取到的列表,和代码里的列表一致", () => {
    // 与检查脚本同样的取法:两行标记之间,每行一个双引号括起、只含小写字母数字连字符的 id
    const text = readFileSync(join(process.cwd(), "../../packages/db/src/content-gate.ts"), "utf8") /* vitest 在 apps/server 下运行 */.split("\n");
    const start = text.findIndex((l) => l.trim() === "// known-content-migrations:start");
    const end = text.findIndex((l) => l.trim() === "// known-content-migrations:end");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const between = text.slice(start + 1, end).map((l) => l.trim()).filter(Boolean);
    for (const line of between) expect(line).toMatch(/^"[a-z0-9-]+",$/);
    expect(between.map((l) => l.slice(1, -2))).toEqual([...KNOWN_CONTENT_MIGRATIONS]);
  });
});

describe("闸门状态", () => {
  const known = ["a", "b"];
  it("表不存在或缺记录 = pending", () => {
    expect(contentGateOf([], known)).toEqual({ state: "pending", ids: ["a", "b"] });
    expect(contentGateOf([{ id: "a", opened: true }], known)).toEqual({ state: "pending", ids: ["b"] });
  });
  it("库里有不认识的迁移 = unknown,优先于其它状态", () => {
    expect(contentGateOf([{ id: "z", opened: true }], known)).toEqual({ state: "unknown", ids: ["z"] });
  });
  it("都跑过但没开放 = sealed;都开放 = open", () => {
    expect(contentGateOf([{ id: "a", opened: true }, { id: "b", opened: false }], known)).toEqual({ state: "sealed", ids: ["b"] });
    expect(contentGateOf([{ id: "a", opened: true }, { id: "b", opened: true }], known)).toEqual({ state: "open" });
  });
});

describe("分镜内容的转换", () => {
  it("ADR-018 之前的旧版分镜转成分镜表行,台词说话人换成实体名,补上拍 id 和台词 id", () => {
    const legacy = {
      id: "s1",
      title: "雾夜",
      scene: "fog_lane",
      characters: ["shen_yan"],
      beats: [
        { kind: "shot", prompt: "巷口", durationMs: 4000 },
        { kind: "line", character: "shen_yan", text: "案子不说谎" },
        { kind: "narration", text: "雾更浓了" },
        { kind: "sfx", prompt: "脚步声" },
        { kind: "bgm", prompt: "慢板" },
        { kind: "choice", options: [] },
      ],
    };
    const r = convertShotDoc(legacy, "s1", names, "2026-12-01T00:00:00.000Z");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.rules).toEqual(["旧版分镜转成分镜表行(ADR-018 之前)", "补拍 id", "补台词 id"]);
    expect(r.doc.beats).toHaveLength(1);
    const beat = r.doc.beats[0]!;
    expect(beat.description).toBe("@雾巷 @沈砚 巷口");
    expect(beat.durationMs).toBe(4000);
    expect(beat.sfx).toBe("脚步声");
    expect(beat.dialogue.map((l) => [l.speaker, l.text])).toEqual([["沈砚", "案子不说谎"], ["旁白", "雾更浓了"]]);
    expect(beat.id).toMatch(/^beat_/);
    expect(beat.dialogue.every((l) => /^line_/.test(l.id))).toBe(true);
    expect(r.doc.bgm).toEqual({ prompt: "慢板" });
  });

  it("现行结构只补缺的 id,已有的 id 不动;什么都不缺就没有规则命中", () => {
    const doc = { id: "s2", intent: "", beats: [goodBeat("b1", [{ id: "l1", speaker: "旁白", text: "一" }, { speaker: "旁白", text: "二" }])], effects: [] };
    const r = convertShotDoc(doc, "s2", names, "2026-12-01T00:00:00.000Z");
    expect(r.ok && r.rules).toEqual(["补台词 id"]);
    if (!r.ok) return;
    expect(r.doc.beats[0]!.id).toBe("b1");
    expect(r.doc.beats[0]!.dialogue[0]!.id).toBe("l1");
    expect(r.doc.beats[0]!.dialogue[1]!.id).toMatch(/^line_/);

    const done = convertShotDoc(r.doc, "s2", names, "2026-12-01T00:00:00.000Z");
    expect(done.ok && done.rules).toEqual([]);
  });

  it("内容里的 id 不等于 slug、读不过严格校验时失败,给出原因", () => {
    const doc = { id: "s3", intent: "", beats: [goodBeat("b1")], effects: [] };
    const wrongSlug = convertShotDoc(doc, "other", names, "2026-12-01T00:00:00.000Z");
    expect(wrongSlug.ok).toBe(false);
    expect(!wrongSlug.ok && wrongSlug.reason).toContain("不等于分镜 slug");

    const extraKey = convertShotDoc({ ...doc, unexpected: 1 }, "s3", names, "2026-12-01T00:00:00.000Z");
    expect(extraKey.ok).toBe(false);
    expect(!extraKey.ok && extraKey.reason).toContain("读不过校验");

    expect(convertShotDoc({ id: "s3", beats: "x" }, "s3", names, "2026-12-01T00:00:00.000Z").ok).toBe(false);
    expect(convertShotDoc(null, "s3", names, "2026-12-01T00:00:00.000Z").ok).toBe(false);
  });
});

describe("发布包去掉视频提示词", () => {
  it("只删拍上的 videoprompt,别的原样;没有可删的时候返回原对象", () => {
    const bundle = {
      meta: { title: "t" },
      shots: {
        s1: { id: "s1", beats: [{ id: "b1", videoprompt: { text: "x" }, description: "d" }, { id: "b2" }] },
        s2: { id: "s2", beats: [] },
      },
    };
    const r = stripBundlePrompts(bundle);
    expect(r.removed).toBe(1);
    expect(r.bundle).toEqual({ meta: { title: "t" }, shots: { s1: { id: "s1", beats: [{ id: "b1", description: "d" }, { id: "b2" }] }, s2: { id: "s2", beats: [] } } });
    expect(bundle.shots.s1.beats[0]).toHaveProperty("videoprompt");

    const clean = stripBundlePrompts(r.bundle);
    expect(clean.removed).toBe(0);
    expect(clean.bundle).toBe(r.bundle);
    expect(stripBundlePrompts({ meta: { title: "legacy" } }).removed).toBe(0);
  });
});

describe("旧提示词转成新形状", () => {
  const at = "2026-12-01T00:00:00.000Z";
  const old = (shotPrompt: string, motionPrompt: string, origin: "template" | "ai", edited: boolean) => ({ videoprompt: { shotPrompt, motionPrompt, origin, edited } });

  it("一段:模板没改过的不存,AI 写没改过的记成 AI 写(不带指纹),改过的记成自己写,空的不存,超长截断", () => {
    expect(convertOldPrompt("雾里的巷口", { origin: "ai", edited: false }, at)).toEqual({ prompt: { src: "ai", text: "雾里的巷口", writtenAt: at }, truncated: false });
    expect(convertOldPrompt(" 改过的 ", { origin: "template", edited: true }, at)).toEqual({ prompt: { src: "mine", text: "改过的", writtenAt: at }, truncated: false });
    expect(convertOldPrompt("模板生成的", { origin: "template", edited: false }, at)).toEqual({ truncated: false });
    expect(convertOldPrompt("  ", { origin: "ai", edited: true }, at)).toEqual({ truncated: false });
    const long = convertOldPrompt("雾".repeat(PROMPT_TEXT_MAX + 5), { origin: "ai", edited: false }, at);
    expect(long.truncated).toBe(true);
    expect(long.prompt?.text).toHaveLength(PROMPT_TEXT_MAX);
  });

  it("一镜:视频提示词写回拍上,首帧提示词按拍交出来;新形状的不动;没有旧提示词时原样返回", () => {
    const raw = {
      id: "s1",
      beats: [
        { ...goodBeat("b1"), ...old("首帧 AI", "视频 AI", "ai", false) },
        { ...goodBeat("b2"), ...old("首帧改过", "", "template", true) },
        { ...goodBeat("b3"), ...old("模板首帧", "模板视频", "template", false) },
        { ...goodBeat("b4"), videoprompt: { src: "mine", text: "新形状", writtenAt: at } },
        goodBeat("b5"),
      ],
    };
    const r = splitBeatPrompts(raw, at);
    const beats = (r.next as { beats: Array<Record<string, unknown>> }).beats;
    expect(beats[0]!.videoprompt).toEqual({ src: "ai", text: "视频 AI", writtenAt: at });
    expect(beats[1]).not.toHaveProperty("videoprompt");
    expect(beats[2]).not.toHaveProperty("videoprompt");
    expect(beats[3]!.videoprompt).toEqual({ src: "mine", text: "新形状", writtenAt: at });
    expect([...r.framePrompts]).toEqual([
      ["b1", { src: "ai", text: "首帧 AI", writtenAt: at }],
      ["b2", { src: "mine", text: "首帧改过", writtenAt: at }],
    ]);
    expect(r.rules).toEqual(["视频提示词记成 AI 写", "模板生成没改过的旧提示词去掉,回到跟随剧本"]);
    expect(raw.beats[0]).toHaveProperty("videoprompt.shotPrompt");
    const again = splitBeatPrompts(r.next, at);
    expect(again.next).toBe(r.next);
    expect(again.rules).toEqual([]);
  });

  it("整条分镜的转换带上提示词:转完严格校验读得过,再转一次没有规则命中", () => {
    const raw = { id: "s9", beats: [{ ...goodBeat("b1"), ...old("首帧", "视频", "ai", true) }] };
    const r = convertShotDoc(raw, "s9", names, at);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.doc.beats[0]!.videoprompt).toEqual({ src: "mine", text: "视频", writtenAt: at });
    expect(r.framePrompts.get("b1")).toEqual({ src: "mine", text: "首帧", writtenAt: at });
    expect(r.rules).toContain("视频提示词记成自己写");
    const again = convertShotDoc(r.doc, "s9", names, at);
    expect(again.ok && again.rules).toEqual([]);
  });
});

describe("后台对旧 skill 的自定义拆开", () => {
  const row = (patch: Partial<SkillOverrideRow> = {}): SkillOverrideRow => ({
    skill: "shot.beat.videoprompt", system_prompt: null, system_output: null, user_template: null, format: null,
    json_field_descs: null, example_pos: null, example_neg: null, ...patch,
  });

  it("出图那段搬到新 skill,视频那段成为产物描述,JSON 相关的去掉,自定义的用户消息模板补上新变量", () => {
    const r = splitPromptSkillOverride(row({
      json_field_descs: { shotPrompt: "我的出图要求", motionPrompt: "我的视频要求" }, format: "json",
      system_prompt: "旧整段", example_pos: '{"shotPrompt":"x"}', user_template: "画面:{{scene}}\n字数上限:{{limit}} 字\n",
    }), false)!;
    expect(r.image).toEqual({ skill: "shot.beat.imageprompt", system_output: "我的出图要求" });
    expect(r.video).toMatchObject({ system_output: "我的视频要求", json_field_descs: null, format: null, system_prompt: null, example_pos: null });
    expect(r.video.user_template).toBe("画面:{{scene}}\n字数上限:{{limit}} 字\n结局基调:{{tone}}\n创作者的草稿:{{draft}}");
  });

  it("新 skill 已经有自定义时不搬;已经写过产物描述的不覆盖;什么都不用改时返回 undefined", () => {
    const r = splitPromptSkillOverride(row({ json_field_descs: { shotPrompt: "出图", motionPrompt: "视频" }, system_output: "已经写过" }), true)!;
    expect(r.image).toBeUndefined();
    expect(r.video.system_output).toBe("已经写过");
    expect(r.rules).toContain("shot.beat.imageprompt 已经有自定义,出图那段不搬");
    expect(splitPromptSkillOverride(row({ system_output: "只改了产物描述" }), false)).toBeUndefined();
  });
});

describe("旧首帧搬到画布板", () => {
  const at = "2026-12-01T00:00:00.000Z";
  const vp = (shotPrompt: string, origin: "template" | "ai", edited: boolean) => ({ videoprompt: { shotPrompt, motionPrompt: "推", origin, edited } });
  const converted = convertShotDoc({
    id: "s1",
    intent: "",
    beats: [
      { ...goodBeat("b1"), ...vp("雾里的巷口", "ai", false) },
      { ...goodBeat("b2"), ...vp("改过的首帧", "template", true) },
      { ...goodBeat("b3"), ...vp("只写了提示词", "ai", false) },
      goodBeat("b4"),
      { ...goodBeat("b5"), ...vp("模板生成的", "template", false) },
      goodBeat("b6"),
      { ...goodBeat("b7"), ...vp("  ", "ai", true) },
    ],
    effects: [],
  }, "s1", names, at);
  if (!converted.ok) throw new Error(converted.reason);
  const shot = converted.doc;
  const framePrompts = converted.framePrompts;

  it("AI 首帧、上传的首帧、只有提示词、什么都没有、新版本已经接过线的拍,各按规则建节点", () => {
    const existing: ShotBoard = {
      nodes: [{ id: "node_b1_first", kind: "image", asset: { assetId: "kept" } }],
      beats: [{ beatId: "b6", first: { node: "node_b1_first" } }],
    };
    const facts = new Map<string, BeatFrameFacts>([
      ["b1", { frames: ["a1", "a2", "a0"], current: "a2" }],
      ["b2", { frames: ["a3"], current: "a3", uploaded: "u1" }],
      ["b5", { frames: [], uploaded: "u2" }],
      ["b6", { frames: ["a9"], current: "a9" }],
      ["b7", { frames: ["p1"] }],
    ]);
    const r = buildFirstFrameBoard(shot, existing, facts, framePrompts);

    expect(r.board.beats.map((b) => b.beatId)).toEqual(["b1", "b2", "b3", "b5", "b6", "b7"]);
    const byBeat = new Map(r.board.beats.map((b) => [b.beatId, b]));
    const node = (id: string) => r.board.nodes.find((n) => n.id === id);
    // b1:id 被占用时加后缀;AI 图片节点接首帧口,挑中当前首帧,提示词记成 AI 写
    expect(byBeat.get("b1")).toEqual({ beatId: "b1", first: { node: "node_b1_first_2" } });
    expect(node("node_b1_first_2")).toEqual({
      id: "node_b1_first_2", kind: "imageAi", owner: { beatId: "b1", when: "start" },
      picked: { assetId: "a2" }, prompt: { src: "ai", text: "雾里的巷口", writtenAt: at },
    });
    // b2:上传的图接首帧口,旧提示词和候选放进没接线的 AI 图片节点
    expect(byBeat.get("b2")).toEqual({ beatId: "b2", first: { node: "node_b2_first" } });
    expect(node("node_b2_first")).toEqual({ id: "node_b2_first", kind: "image", asset: { assetId: "u1" } });
    expect(node("node_b2_draft")).toMatchObject({ kind: "imageAi", owner: { beatId: "b2", when: "start" }, picked: { assetId: "a3" }, prompt: { src: "mine" } });
    // b3:还没出图的 AI 图片节点带着提示词
    expect(byBeat.get("b3")).toEqual({ beatId: "b3", first: { node: "node_b3_first" } });
    expect(node("node_b3_first")).toEqual({
      id: "node_b3_first", kind: "imageAi", owner: { beatId: "b3", when: "start" }, prompt: { src: "ai", text: "只写了提示词", writtenAt: at },
    });
    // b4 什么都没有:不建;b5 只有上传的图、模板提示词:只建文件图片节点
    expect(byBeat.has("b4")).toBe(false);
    expect(r.board.nodes.filter((n) => n.id.startsWith("node_b5"))).toEqual([{ id: "node_b5_first", kind: "image", asset: { assetId: "u2" } }]);
    // b6 新版本接过线:不动,它的图也不归节点
    expect(byBeat.get("b6")).toEqual({ beatId: "b6", first: { node: "node_b1_first" } });
    expect(node("node_b1_first")).toEqual(existing.nodes[0]);
    // b7 只有还在生成的候选:节点不挑图
    expect(node("node_b7_first")).toEqual({ id: "node_b7_first", kind: "imageAi", owner: { beatId: "b7", when: "start" } });

    expect([...r.nodeOf]).toEqual([["a1", "node_b1_first_2"], ["a2", "node_b1_first_2"], ["a0", "node_b1_first_2"], ["a3", "node_b2_draft"], ["p1", "node_b7_first"]]);
    expect(boardIntegrityIssues(r.board, new Set(shot.beats.map((b) => b.id)))).toEqual([]);
    expect(parseShotDoc({ ...shot, board: r.board }).success).toBe(true);
    expect(r.rules).toContain("首帧是上传或素材库的图:建文件图片节点接首帧口");
    expect(r.rules).toContain("还没有首帧:建还没出图的 AI 图片节点接首帧口");
  });

  it("没有首帧、也没有要存的提示词:画布板原样,没有规则命中", () => {
    const plain = convertShotDoc({ id: "s2", intent: "", beats: [goodBeat("b1"), { ...goodBeat("b2"), ...vp("模板", "template", false) }], effects: [] }, "s2", names, at);
    if (!plain.ok) throw new Error(plain.reason);
    const r = buildFirstFrameBoard(plain.doc, emptyBoard(), new Map(), plain.framePrompts);
    expect(r).toEqual({ board: emptyBoard(), nodeOf: new Map(), rules: [] });
  });
});
