import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KNOWN_CONTENT_MIGRATIONS, contentGateOf } from "@actiwave/db/content-gate";
import { CONTENT_MIGRATIONS, implementationsMatchKnownList } from "./index";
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
    const r = convertShotDoc(legacy, "s1", names);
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
    const r = convertShotDoc(doc, "s2", names);
    expect(r.ok && r.rules).toEqual(["补台词 id"]);
    if (!r.ok) return;
    expect(r.doc.beats[0]!.id).toBe("b1");
    expect(r.doc.beats[0]!.dialogue[0]!.id).toBe("l1");
    expect(r.doc.beats[0]!.dialogue[1]!.id).toMatch(/^line_/);

    const done = convertShotDoc(r.doc, "s2", names);
    expect(done.ok && done.rules).toEqual([]);
  });

  it("内容里的 id 不等于 slug、读不过严格校验时失败,给出原因", () => {
    const doc = { id: "s3", intent: "", beats: [goodBeat("b1")], effects: [] };
    const wrongSlug = convertShotDoc(doc, "other", names);
    expect(wrongSlug.ok).toBe(false);
    expect(!wrongSlug.ok && wrongSlug.reason).toContain("不等于分镜 slug");

    const extraKey = convertShotDoc({ ...doc, unexpected: 1 }, "s3", names);
    expect(extraKey.ok).toBe(false);
    expect(!extraKey.ok && extraKey.reason).toContain("读不过校验");

    expect(convertShotDoc({ id: "s3", beats: "x" }, "s3", names).ok).toBe(false);
    expect(convertShotDoc(null, "s3", names).ok).toBe(false);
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
