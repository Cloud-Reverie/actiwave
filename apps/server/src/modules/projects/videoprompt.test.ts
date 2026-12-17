import { describe, expect, it } from "vitest";
import { Beat, EntityCard } from "@actiwave/dsl";
import type { Beat as BeatT } from "@actiwave/dsl";
import { assembleBeatVideoPrompt, prevBeatSummaryOf } from "./videoprompt";

const entity = (name: string, id: string, profile: string, visualPrompt: string): EntityCard =>
  EntityCard.parse({
    id,
    type: "character",
    name,
    profile,
    visual: { prompt: visualPrompt, slots: [] },
  });

const beat = (patch: Partial<BeatT> = {}): BeatT =>
  Beat.parse({
    id: "b1",
    durationMs: 5000,
    description: "",
    shotSize: "特写",
    cameraMove: "推",
    lighting: "",
    dialogue: [],
    sfx: "",
    ...patch,
  });

describe("assembleBeatVideoPrompt(ADR-026)", () => {
  it("分段顺序与命名对齐 LibTV:镜头规格→画面内容→光影氛围→运镜→声音→视觉风格", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "民国胶片质感",
      beat: beat({
        description: "窄巷深处,雾气弥漫",
        lighting: "路灯昏黄",
        dialogue: [{ id: "line_t1", speaker: "林探长", text: "案子不说谎。" }],
        sfx: "脚步声",
      }),
      entities: [],
    });
    const order = r.text.indexOf("镜头规格:");
    const idx = (label: string) => r.text.indexOf(label);
    expect(order).toBeGreaterThanOrEqual(0);
    expect(idx("画面内容:")).toBeGreaterThan(order);
    expect(idx("光影氛围:")).toBeGreaterThan(idx("画面内容:"));
    expect(idx("运镜:")).toBeGreaterThan(idx("光影氛围:"));
    expect(idx("声音:")).toBeGreaterThan(idx("运镜:"));
    expect(idx("视觉风格:")).toBeGreaterThan(idx("声音:"));
    expect(r.segments.spec).toContain("特写");
    expect(r.segments.spec).toContain("5秒");
    expect(r.segments.camera).toContain("镜头缓缓推近");
    expect(r.segments.audio).toContain("林探长:「案子不说谎。」");
    expect(r.segments.audio).toContain("脚步声");
    expect(r.warnings).toHaveLength(0);
  });

  it("@名 替换为实体名(视觉摘要=profile+visual.prompt 截断)", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "",
      beat: beat({ description: "@林探长 驻足回望,雾中只剩剪影" }),
      entities: [entity("林探长", "ent_lin", "32 岁私家侦探,清瘦", "风衣礼帽,手持白手杖")],
    });
    expect(r.segments.scene).toContain("林探长(32 岁私家侦探,清瘦;风衣礼帽,手持白手杖)");
    expect(r.segments.scene).toContain("驻足回望");
    expect(r.segments.scene).not.toContain("@");
    // 无画风时省略视觉风格段
    expect(r.text).not.toContain("视觉风格:");
  });

  it("视觉摘要带上结构化设定里进画面的字段(身份、年龄),不带性格和台词", () => {
    const card = EntityCard.parse({
      id: "ent_lin",
      type: "character",
      name: "林探长",
      profile: "清瘦",
      visual: { prompt: "风衣礼帽", slots: [] },
      text: { identity: "私家侦探", age: "三十出头", personality: "寡言", quote: "雾会散的。" },
    });
    const r = assembleBeatVideoPrompt({ stylePrompt: "", beat: beat({ description: "@林探长 回望" }), entities: [card] });
    expect(r.segments.scene).toContain("林探长(身份:私家侦探;年龄:三十出头;清瘦;风衣礼帽)");
    expect(r.segments.scene).not.toContain("寡言");
    expect(r.segments.scene).not.toContain("雾会散的");
  });

  it("悬空 @ 保留原词并告警;slug 也能匹配", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "",
      beat: beat({ description: "@路人甲 慌张跑过,@ent_lin 回望" }),
      entities: [entity("林探长", "ent_lin", "侦探", "")],
    });
    expect(r.warnings.some((w) => w.includes("@路人甲"))).toBe(true);
    expect(r.segments.scene).toContain("@路人甲");
    expect(r.segments.scene).toContain("林探长(侦探)");
  });

  it("空段省略:无光影/无对白音效时不输出对应段;时长超 15s 告警", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "水墨风",
      beat: beat({ durationMs: 20_000, description: "空巷", lighting: "", dialogue: [], sfx: "" }),
      entities: [],
    });
    expect(r.text).not.toContain("光影氛围:");
    expect(r.text).not.toContain("声音:");
    expect(r.warnings.some((w) => w.includes("偏长"))).toBe(true);
  });

  it("秒数保留一位小数(2500ms → 2.5秒)", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "",
      beat: beat({ durationMs: 2500 }),
      entities: [],
    });
    expect(r.segments.spec).toContain("2.5秒");
  });
});

describe("prevBeatSummaryOf", () => {
  const beats = [
    beat({ id: "a", description: "第一拍:伏案敲键盘" }),
    beat({ id: "b", description: "第二拍:抬头,视线模糊" }),
  ];
  it("取同镜上一拍描述(截 300 字)", () => {
    expect(prevBeatSummaryOf(beats, 1)).toBe("第 1 拍:第一拍:伏案敲键盘");
  });
  it("首拍返回空串(skill 变量兜底文案)", () => {
    expect(prevBeatSummaryOf(beats, 0)).toBe("");
  });
});
