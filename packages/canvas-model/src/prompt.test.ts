import { describe, expect, it } from "vitest";
import { Beat, EntityCard } from "@actiwave/dsl";
import type { Beat as BeatT } from "@actiwave/dsl";
import { assembleBeatImagePrompt, assembleBeatVideoPrompt, beatVideoPromptOf, prevBeatSummaryOf, promptSourceHashOf, promptStaleSources, promptWriteInputOf, textFingerprint } from "./prompt";
import { joinShotDoc, type ShotDoc } from "./doc";
import { Shot } from "@actiwave/dsl";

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

  it("台词已经自带「」时不再套一层", () => {
    const r = assembleBeatVideoPrompt({
      stylePrompt: "",
      beat: beat({ dialogue: [{ id: "line_q1", speaker: "康塞尔", text: "「圆锥形。」" }, { id: "line_q2", speaker: "阿龙纳斯", text: "钢铁做不到。" }] }),
      entities: [],
    });
    expect(r.segments.audio).toBe("声音:康塞尔:「圆锥形。」;阿龙纳斯:「钢铁做不到。」");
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

describe("写过的提示词发送时", () => {
  it("@ 换成名字加外貌摘要,和现拼同一个规则;悬空的保留并告警;不再拼剧本", () => {
    const ctx = { stylePrompt: "水墨", entities: [entity("林照", "ent_lin", "少卿", "青衫")] };
    const b = beat({ description: "提灯", videoprompt: { src: "mine", text: "@林照 回头看 @无名", writtenAt: "t" } });
    const r = beatVideoPromptOf(b, ctx);
    expect(r.follows).toBe(false);
    expect(r.text).toBe("林照(少卿;青衫) 回头看 @无名");
    expect(r.warnings).toEqual(["@无名 未匹配到实体卡,原样保留"]);
    expect(beatVideoPromptOf(beat({ description: "提灯" }), ctx).follows).toBe(true);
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

describe("指纹与「剧本已改」", () => {
  const qing = entity("阿青", "qing", "少年剑客", "青衫");
  const ctx = { stylePrompt: "水墨", entities: [qing, entity("老周", "zhou", "船夫", "斗笠")] };
  const docOf = (patch: Record<string, unknown> = {}): ShotDoc =>
    joinShotDoc(
      Shot.parse({
        id: "s1",
        intent: "让玩家决定信不信她",
        beats: [
          { id: "b1", description: "雨夜渡口" },
          { id: "b2", description: "@阿青 回头", dialogue: [{ id: "l1", speaker: "阿青", text: "走吧" }] },
        ],
        ...patch,
      }),
    );
  const ai = (d: ShotDoc, beatId: string) => ({ src: "ai" as const, text: "AI 写的", sourceHash: promptSourceHashOf(d, beatId, ctx)!, writtenAt: "t" });

  it("指纹按五类记;本镜第一拍没有上一拍;同样的内容同样的指纹", () => {
    const d = docOf();
    expect(Object.keys(promptSourceHashOf(d, "b1", ctx)!).sort()).toEqual(["beat", "entities", "shot", "style"]);
    expect(Object.keys(promptSourceHashOf(d, "b2", ctx)!).sort()).toEqual(["beat", "entities", "prev", "shot", "style"]);
    expect(promptSourceHashOf(docOf(), "b2", ctx)).toEqual(promptSourceHashOf(d, "b2", ctx));
    expect(promptSourceHashOf(d, "nowhere", ctx)).toBeUndefined();
    expect(textFingerprint("a")).not.toBe(textFingerprint("b"));
  });

  it("改了哪一类就标哪一类:本拍、导演意图、上一拍、画风、人物设定", () => {
    const d = docOf();
    const p = ai(d, "b2");
    expect(promptStaleSources(p, d, "b2", ctx)).toEqual([]);
    const beats = (desc1: string, desc2: string, text = "走吧") => [
      { id: "b1", description: desc1 },
      { id: "b2", description: desc2, dialogue: [{ id: "l1", speaker: "阿青", text }] },
    ];
    expect(promptStaleSources(p, docOf({ beats: beats("雨夜渡口", "@阿青 回头", "等等") }), "b2", ctx)).toEqual(["beat"]);
    expect(promptStaleSources(p, docOf({ intent: "她在说谎" }), "b2", ctx)).toEqual(["shot"]);
    expect(promptStaleSources(p, docOf({ beats: beats("雪夜渡口", "@阿青 回头") }), "b2", ctx)).toEqual(["prev"]);
    expect(promptStaleSources(p, d, "b2", { ...ctx, stylePrompt: "油画" })).toEqual(["style"]);
    expect(promptStaleSources(p, d, "b2", { ...ctx, entities: [entity("阿青", "qing", "少年剑客", "白衣"), ctx.entities[1]!] })).toEqual(["entities"]);
    // 没 @ 到的设定改了不算
    expect(promptStaleSources(p, d, "b2", { ...ctx, entities: [qing, entity("老周", "zhou", "船夫", "蓑衣")] })).toEqual([]);
  });

  it("只给 AI 的字段不进现拼,但会让 AI 写的标黄;不喂的字段改了不标", () => {
    const d = docOf();
    const p = ai(d, "b1");
    expect(assembleBeatVideoPrompt({ stylePrompt: "水墨", beat: d.beats[0]!, entities: [] }).text).not.toContain("信不信");
    expect(promptStaleSources(p, docOf({ summary: "玩家看到的简介改了", title: "新名字" }), "b1", ctx)).toEqual([]);
  });

  it("自己写的、跟随剧本的、没有指纹的、拍不在了都不标", () => {
    const d = docOf();
    const changed = docOf({ intent: "她在说谎" });
    expect(promptStaleSources({ src: "mine", text: "x", writtenAt: "t" }, changed, "b1", ctx)).toEqual([]);
    expect(promptStaleSources(undefined, changed, "b1", ctx)).toEqual([]);
    expect(promptStaleSources({ src: "ai", text: "x", writtenAt: "t" }, changed, "b1", ctx)).toEqual([]);
    expect(promptStaleSources(ai(d, "b1"), changed, "gone", ctx)).toEqual([]);
  });

  it("AI 写读的变量:导演意图、结局基调、上一拍、@ 到的设定;指纹就是读到的这些", () => {
    const d = docOf({ ending: { tone: "bad" } });
    const input = promptWriteInputOf(d, "b2", ctx)!;
    expect(input.vars).toMatchObject({ intent: "让玩家决定信不信她", tone: "坏结局", style: "水墨", prevBeat: "第 1 拍:雨夜渡口" });
    // 设定名单:外观和设定分开两行(设定里是画不出来的身份、经历,只给 AI 理解人物用)
    expect(input.vars.entities).toBe("- 阿青(角色)\n  外观:青衫\n  设定(只用来理解,画不出来的不写进提示词):少年剑客");
    // 画面内容里的 @ 只换成名字:外貌在名单里给过一次,不在正文里再带一遍
    expect(input.vars.scene).toBe("阿青 回头");
    expect(input.vars.audio).toContain("阿青:「走吧」");
    expect(input.sourceHash).toEqual(promptSourceHashOf(d, "b2", ctx));
    expect(promptWriteInputOf(d, "gone", ctx)).toBeUndefined();
  });

  it("AI 写读的变量:上一拍里的 @ 也只换成名字;没填外观描述的设定在名单里说明", () => {
    const d = joinShotDoc(
      Shot.parse({
        id: "s1",
        beats: [
          { id: "b1", description: "@阿青 在渡口等 @老周" },
          { id: "b2", description: "@无名 上船" },
        ],
      }),
    );
    const input = promptWriteInputOf(d, "b2", { stylePrompt: "", entities: [...ctx.entities, entity("无名", "anon", "过客", "")] })!;
    expect(input.vars.prevBeat).toBe("第 1 拍:阿青 在渡口等 老周");
    expect(input.vars.entities).toBe("- 无名(角色)\n  外观:(没填外观描述,从设定里取看得见的部分)\n  设定(只用来理解,画不出来的不写进提示词):过客");
    // 发给模型的现拼文本不变:@ 仍然展开成名字加外貌摘要
    expect(assembleBeatVideoPrompt({ stylePrompt: "", beat: d.beats[0]!, entities: ctx.entities }).text).toContain("阿青(少年剑客;青衫)");
  });
});

describe("assembleBeatImagePrompt(AI 图片节点跟随剧本)", () => {
  it("只取看得见的:镜头规格(不带秒数)、画面内容、光影氛围、视觉风格;不带台词、音效、运镜", () => {
    const r = assembleBeatImagePrompt({
      stylePrompt: "民国胶片质感",
      beat: beat({
        description: "@林探长 驻足回望,雾气弥漫",
        lighting: "路灯昏黄",
        dialogue: [{ id: "line_t1", speaker: "林探长", text: "案子不说谎。" }],
        sfx: "脚步声",
      }),
      entities: [entity("林探长", "ent_lin", "32 岁私家侦探,清瘦", "风衣礼帽")],
    });
    expect(r.text).toBe(
      "镜头规格:特写。\n\n画面内容:林探长(32 岁私家侦探,清瘦;风衣礼帽) 驻足回望,雾气弥漫\n\n光影氛围:路灯昏黄\n\n视觉风格:民国胶片质感",
    );
    for (const absent of ["运镜", "声音", "案子不说谎", "脚步声", "秒", "「"]) expect(r.text).not.toContain(absent);
    expect(r.warnings).toEqual([]);
  });

  it("悬空 @ 照样提示;时长再长也不报拆拍(那是视频的事)", () => {
    const r = assembleBeatImagePrompt({ stylePrompt: "", beat: beat({ description: "@无名氏 走过", durationMs: 30_000 }), entities: [] });
    expect(r.text).toBe("镜头规格:特写。\n\n画面内容:@无名氏 走过");
    expect(r.warnings).toEqual(["@无名氏 未匹配到实体卡,原样保留"]);
  });
});
