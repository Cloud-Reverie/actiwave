import { describe, expect, it } from "vitest";
import {
  checkTranslation,
  displayWidth,
  langFallbacks,
  l10nKey,
  l10nPrefix,
  localizationUnits,
  matchTranslations,
  readLanguages,
  liveLanguages,
  remapL10nKey,
  renderTranslatedMentions,
  translationMentions,
  translationTooLong,
  ProjectLanguages,
  type LocalizableWork,
} from "./localization";
import { EntityCard, Shot } from "./types";

function work(): LocalizableWork {
  return {
    title: "雾都疑云",
    synopsis: "一桩旧案。",
    codexLabels: { title: "卷宗", character: "人物" },
    selection: { prompt: "选择你的身份", candidates: [{ character: "gu", storyline: "main" }] },
    codex: [
      EntityCard.parse({ id: "gu", type: "character", name: "顾晚秋", profile: "冷静的记者。", visual: { prompt: "", slots: [] }, player: { title: "记者", intro: "她总比警察早到。", aliases: ["顾记者", "晚秋"] } }),
      EntityCard.parse({ id: "harbor", type: "scene", name: "码头", visual: { prompt: "", slots: [] } }),
    ],
    storylines: [
      {
        id: "main",
        title: "主线",
        graph: {
          nodes: [
            { id: "n0", kind: "start" },
            { id: "n1", kind: "shot", shot: "s1" },
            { id: "n2", kind: "ending", shot: "s2" },
          ],
          edges: [
            { from: "n0", to: "n1" },
            { from: "n1", to: "n2", label: "离开" },
            { from: "n1", to: "n2", label: "另一条" },
          ],
        },
      },
    ],
    shots: [
      Shot.parse({
        id: "s1",
        title: "夜雨码头",
        summary: "雨夜,她来到码头。",
        beats: [
          { id: "b1", description: "@码头 大雨,@顾晚秋 撑伞走来。" },
          { id: "b2", description: "她开口。", dialogue: [{ id: "line_t1", speaker: "顾晚秋", text: "又是这里。" }, { id: "line_t2", speaker: "路人", text: "快走吧!" }, { id: "line_t3", speaker: "旁白", text: "雨更大了。" }], card: { entity: "gu", title: "夜班记者" } },
        ],
        choices: [{ id: "c1", anchorBeat: "b2", narration: "怎么办?", options: [{ id: "o1", label: "上船" }, { id: "o2", label: "回去", lockedHint: "还没找到线索" }] }],
      }),
      Shot.parse({ id: "s2", title: "结局", beats: [{ id: "b9", description: "完。", video: { assetId: "v1" } }], ending: { hint: "回到码头看看" }, echoes: [{ speaker: "gu", text: "我还会回来。" }] }),
    ],
    chapters: [{ id: "ch1", title: "雨夜", epigraph: "雨没有停。", recap: { event: "找到了船票", quotes: [{ speaker: "gu", text: "不错。" }] } }],
  };
}

describe("localizationUnits", () => {
  const units = localizationUnits(work());
  const keys = units.map((u) => u.key);

  it("登记玩家看得到的每一处文字", () => {
    expect(keys).toEqual(
      expect.arrayContaining([
        l10nKey.workTitle,
        l10nKey.workSynopsis,
        l10nKey.codexLabel("title"),
        l10nKey.codexLabel("character"),
        l10nKey.selectionPrompt,
        l10nKey.candidateIntro("gu"),
        l10nKey.entity("gu", "name"),
        l10nKey.entity("gu", "title"),
        l10nKey.entity("gu", "intro"),
        l10nKey.entity("gu", "aliases"),
        l10nKey.entity("harbor", "name"),
        l10nKey.chapter("ch1", "title"),
        l10nKey.chapter("ch1", "epigraph"),
        l10nKey.chapter("ch1", "recap-event"),
        l10nKey.quote("ch1", 0),
        l10nKey.storylineTitle("main"),
        l10nKey.edgeLabel("main", "n1", "n2", 1),
        l10nKey.edgeLabel("main", "n1", "n2", 2),
        l10nKey.shot("s1", "title"),
        l10nKey.shot("s1", "summary"),
        l10nKey.narration("s1", "b1"),
        l10nKey.line("s1", "b2", 0),
        l10nKey.line("s1", "b2", 1),
        l10nKey.line("s1", "b2", 2),
        l10nKey.card("s1", "b2"),
        l10nKey.choiceNarration("s1", "c1"),
        l10nKey.optionLabel("s1", "c1", "o1"),
        l10nKey.optionLabel("s1", "c1", "o2"),
        l10nKey.optionHint("s1", "c1", "o2"),
        l10nKey.shot("s2", "ending-hint"),
        l10nKey.echo("s2", 0),
        l10nKey.speaker("路人"),
      ]),
    );
  });

  it("不登记创作用字段、有对白或视频的拍的情节描述、旁白说话人", () => {
    expect(keys).not.toContain(l10nKey.narration("s1", "b2"));
    expect(keys).not.toContain(l10nKey.narration("s2", "b9"));
    expect(keys).not.toContain(l10nKey.speaker("旁白"));
    expect(keys).not.toContain(l10nKey.speaker("顾晚秋"));
    expect(units.some((u) => u.source.includes("冷静的记者") && u.key !== l10nKey.candidateIntro("gu"))).toBe(false);
  });

  it("没写选角简介时翻译玩家看到的人设", () => {
    expect(units.find((u) => u.key === l10nKey.candidateIntro("gu"))?.source).toBe("冷静的记者。");
  });

  it("旁白按服务端给的判断登记", () => {
    const u = localizationUnits(work(), { beatShowsNarration: () => false });
    expect(u.map((x) => x.key)).not.toContain(l10nKey.narration("s1", "b1"));
  });

  it("对白带说话人(实体 id 或原文)", () => {
    expect(units.find((u) => u.key === l10nKey.line("s1", "b2", 0))?.speaker).toBe("gu");
    expect(units.find((u) => u.key === l10nKey.line("s1", "b2", 1))?.speaker).toBe("路人");
  });

  it("key 不重复", () => {
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("l10nPrefix(就地编辑按对象取条目)", () => {
  it("与 l10nKey 的拼法一致", () => {
    expect(l10nKey.narration("s1", "b1").startsWith(l10nPrefix.beat("s1", "b1"))).toBe(true);
    expect(l10nKey.line("s1", "b1", 0).startsWith(l10nPrefix.beat("s1", "b1"))).toBe(true);
    expect(l10nKey.card("s1", "b1").startsWith(l10nPrefix.beat("s1", "b1"))).toBe(true);
    expect(l10nKey.choiceNarration("s1", "c1").startsWith(l10nPrefix.choice("s1", "c1"))).toBe(true);
    expect(l10nKey.optionLabel("s1", "c1", "o1").startsWith(l10nPrefix.choice("s1", "c1"))).toBe(true);
    expect(l10nKey.optionHint("s1", "c1", "o1").startsWith(l10nPrefix.choice("s1", "c1"))).toBe(true);
    expect(l10nKey.shot("s1", "title").startsWith(l10nPrefix.shot("s1"))).toBe(true);
    expect(l10nKey.echo("s1", 0).startsWith(l10nPrefix.shot("s1"))).toBe(true);
    expect(l10nKey.entity("e1", "bio").startsWith(l10nPrefix.entity("e1"))).toBe(true);
    expect(l10nKey.codexLabel("characters").startsWith(l10nPrefix.codexLabels)).toBe(true);
    // 前缀以 / 结尾:s1 的条目不会混进 s10
    expect(l10nKey.narration("s10", "b1").startsWith(l10nPrefix.shot("s1"))).toBe(false);
  });
});

describe("长度与引用", () => {
  it("显示宽度:汉字 1,西文 0.5", () => {
    expect(displayWidth("人物")).toBe(2);
    expect(displayWidth("Characters")).toBe(5);
  });

  it("标签按宽度,句子在西文里放宽 3 倍", () => {
    expect(translationTooLong({ form: "label", max: 8 }, "Characters & Places", "en")).toBe(true);
    expect(translationTooLong({ form: "label", max: 8 }, "Characters", "en")).toBe(false);
    expect(translationTooLong({ form: "sentence", max: 40 }, "x".repeat(120), "en")).toBe(false);
    expect(translationTooLong({ form: "sentence", max: 40 }, "x".repeat(121), "en")).toBe(true);
    expect(translationTooLong({ form: "sentence", max: 40 }, "字".repeat(41), "ja")).toBe(true);
  });

  it("译文里的 @{…} 与原文 @ 引用按实体比", () => {
    const unit = localizationUnits(work()).find((u) => u.key === l10nKey.narration("s1", "b1"))!;
    const resolve = (t: string) => ({ 码头: "harbor", harbor: "harbor", 顾晚秋: "gu", gu: "gu" })[t];
    expect(translationMentions("Rain at @{码头}; @{gu}'s umbrella")).toEqual(["码头", "gu"]);
    expect(checkTranslation(unit, "Rain pours over @{harbor}. @{顾晚秋} walks in.", "en", resolve)).toEqual([]);
    expect(checkTranslation(unit, "Rain pours. Gu walks in.", "en", resolve).map((i) => i.code)).toEqual(["mentions"]);
    expect(checkTranslation(unit, " ", "en", resolve).map((i) => i.code)).toEqual(["empty"]);
  });

  it("渲染译文引用:换成当前语言的名字,西文空格保留", () => {
    const names: Record<string, string> = { gu: "Gu Wanqiu", 码头: "the Docks" };
    expect(renderTranslatedMentions("@{gu}'s umbrella at @码头 now", (t) => names[t])).toBe("Gu Wanqiu's umbrella at the Docks now");
    expect(renderTranslatedMentions("@{nobody} came", () => undefined)).toBe("nobody came");
  });
});

describe("matchTranslations", () => {
  const units = localizationUnits(work());
  it("原文一致 done,原文改了 stale,没有的不出现", () => {
    const m = matchTranslations(units, [
      { key: l10nKey.workTitle, value: "Fog City", source: "雾都疑云" },
      { key: l10nKey.workSynopsis, value: "An old case.", source: "一桩新案。" },
    ]);
    expect(m.get(l10nKey.workTitle)).toEqual({ value: "Fog City", status: "done", from: l10nKey.workTitle });
    expect(m.get(l10nKey.workSynopsis)?.status).toBe("stale");
    expect(m.has(l10nKey.shot("s1", "title"))).toBe(false);
  });

  it("对白插入一行后,译文按原文跟着句子走", () => {
    // 原来第 0 行「又是这里。」、第 1 行「快走吧!」;作者在前面插了一行
    const w = work();
    w.shots[0]!.beats[1]!.dialogue.unshift({ id: "line_new", speaker: "顾晚秋", text: "嗯?" });
    const u = localizationUnits(w);
    const m = matchTranslations(u, [
      { key: l10nKey.line("s1", "b2", 0), value: "Here again.", source: "又是这里。" },
      { key: l10nKey.line("s1", "b2", 1), value: "Hurry!", source: "快走吧!" },
    ]);
    expect(m.get(l10nKey.line("s1", "b2", 1))).toMatchObject({ value: "Here again.", status: "done" });
    expect(m.get(l10nKey.line("s1", "b2", 2))).toMatchObject({ value: "Hurry!", status: "done" });
    // 新插入的第 0 行:key 上的译文已经跟着句子挪走,当作没译(不会把同一句译文显示两遍)
    expect(m.has(l10nKey.line("s1", "b2", 0))).toBe(false);
  });
});

describe("语言设置", () => {
  it("没设 = 只有中文;对玩家开放的语言原文在前", () => {
    expect(readLanguages(null)).toEqual({ source: "zh", targets: [] });
    expect(liveLanguages({ source: "zh", targets: [{ lang: "en", live: true }, { lang: "ja", live: false }] })).toEqual(["zh", "en"]);
  });

  it("拒绝重复语言与和原文相同的语言", () => {
    expect(ProjectLanguages.safeParse({ source: "zh", targets: [{ lang: "en", live: true }, { lang: "en", live: false }] }).success).toBe(false);
    expect(ProjectLanguages.safeParse({ source: "zh", targets: [{ lang: "zh", live: true }] }).success).toBe(false);
    expect(ProjectLanguages.safeParse({ source: "zh", targets: [{ lang: "zh-Hant", live: true }] }).success).toBe(true);
  });

  it("地区版本逐级回退", () => {
    expect(langFallbacks("en-US")).toEqual(["en-US", "en"]);
    expect(langFallbacks("zh-Hant-HK")).toEqual(["zh-Hant-HK", "zh-Hant", "zh"]);
  });
});

describe("remapL10nKey(改编复制)", () => {
  const idOf = (id: string) => `n_${id}`;
  const assetOf = (id: string) => `a_${id}`;
  it("按位置结构换 id,固定的词不动", () => {
    expect(remapL10nKey("work/title", idOf, assetOf)).toBe("work/title");
    expect(remapL10nKey("codexLabels/title", idOf, assetOf)).toBe("codexLabels/title");
    expect(remapL10nKey("selection/prompt", idOf, assetOf)).toBe("selection/prompt");
    expect(remapL10nKey("selection/lin/intro", idOf, assetOf)).toBe("selection/n_lin/intro");
    expect(remapL10nKey("entity/title/name", idOf, assetOf)).toBe("entity/n_title/name");
    expect(remapL10nKey("storyline/main/edge/a/b#2", idOf, assetOf)).toBe("storyline/n_main/edge/n_a/n_b#2");
    expect(remapL10nKey("shot/s1/beat/b1/line/0", idOf, assetOf)).toBe("shot/n_s1/beat/n_b1/line/0");
    expect(remapL10nKey("shot/s1/choice/c1/option/o1/label", idOf, assetOf)).toBe("shot/n_s1/choice/n_c1/option/n_o1/label");
    expect(remapL10nKey("shot/s1/echo/0", idOf, assetOf)).toBe("shot/n_s1/echo/0");
    expect(remapL10nKey("chapter/c1/quote/1", idOf, assetOf)).toBe("chapter/n_c1/quote/1");
    expect(remapL10nKey("speaker/路人", idOf, assetOf)).toBe("speaker/路人");
    expect(remapL10nKey("asset/x", idOf, assetOf)).toBe("asset/a_x");
  });
});
