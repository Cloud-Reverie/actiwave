import { describe, expect, it } from "vitest";
import { l10nKey } from "@actiwave/dsl";
import { beatCodexRefs, newGame, transition, type BundleBeat as Beat, type PlayBundle, type PlayEntity } from "./engine";
import { applyBundleLocalization, applyBundleVoices, applyOverlay, diffJson, localeOf, localizeBundle, offersDubbingChoice, pickContentLang, swapUrls } from "./localize";

const beat = (id: string, description: string, dialogue: Beat["dialogue"] = []): Beat => ({
  id, durationMs: 1000, description, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue, sfx: "",
});
const ent = (id: string, name: string, type: PlayEntity["type"], extra: Partial<PlayEntity> = {}): PlayEntity => ({
  id, name, type, player: { visible: true, announce: true }, ...extra,
});

function source(): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "灯市", synopsis: "上元夜的一桩旧案。", coverUrl: "/f/cover-zh.jpg" },
    variables: [],
    codex: [
      ent("lin", "林照", "character", { portraitUrl: "/f/lin.png", player: { visible: true, announce: true, title: "少卿", aliases: ["林大人"] } }),
      ent("su", "苏绾", "character"),
      ent("gate", "宫门", "scene", { portraitUrl: "/f/gate.png" }),
    ],
    storylines: [
      {
        id: "main",
        title: "主线",
        graph: { nodes: [{ id: "n0", kind: "start" }, { id: "n1", kind: "shot", shot: "s1" }, { id: "n2", kind: "ending", shot: "s2" }], edges: [{ from: "n0", to: "n1" }, { from: "n1", to: "n2", label: "天亮" }] },
      },
    ],
    shots: {
      s1: {
        id: "s1",
        title: "灯下",
        beats: [
          beat("b0", "@宫门 外，@林照 等在灯下"),
          beat("b1", "对话", [
            { speaker: "苏绾", text: "那块玉佩，你还留着吗？" },
            { speaker: "路人", text: "让一让！" },
            { speaker: "旁白", text: "灯楼亮了。" },
          ]),
        ],
        choices: [{ id: "c1", anchorBeat: "b1", narration: "要不要去灯楼？", options: [{ id: "o1", label: "去", effects: [] }, { id: "o2", label: "不去", effects: [], lockedHint: "还不行" }] }],
        effects: [],
      },
      s2: { id: "s2", title: "天明", beats: [beat("e0", "天亮了")], choices: [], effects: [], ending: { hint: "多问几句" }, echoes: [{ speaker: "su", text: "我信你。" }] },
    },
    chapters: [{ id: "ch1", title: "第一章", recap: { event: "认出了人", quotes: [{ speaker: "su", text: "走吧。" }] } }],
  };
}

const EN: Record<string, string> = {
  [l10nKey.workTitle]: "Lantern Night",
  [l10nKey.workSynopsis]: "An old case on the Lantern Festival.",
  [l10nKey.entity("lin", "name")]: "Lin Zhao",
  [l10nKey.entity("lin", "title")]: "Vice Minister",
  [l10nKey.entity("lin", "aliases")]: "Lord Lin\n",
  [l10nKey.entity("su", "name")]: "Su Wan",
  [l10nKey.entity("gate", "name")]: "Palace Gate",
  [l10nKey.storylineTitle("main")]: "Main",
  [l10nKey.edgeLabel("main", "n1", "n2", 1)]: "Dawn",
  [l10nKey.shot("s1", "title")]: "Under the Lamps",
  [l10nKey.narration("s1", "b0")]: "@{林照} waits under the lamps outside @{gate}.",
  [l10nKey.line("s1", "b1", 0)]: "Do you still keep that jade, @{Lin Zhao}?",
  [l10nKey.line("s1", "b1", 1)]: "Make way!",
  [l10nKey.line("s1", "b1", 2)]: "The lantern tower lights up.",
  [l10nKey.speaker("路人")]: "Passerby",
  [l10nKey.choiceNarration("s1", "c1")]: "Go to the tower?",
  [l10nKey.optionLabel("s1", "c1", "o1")]: "Go",
  [l10nKey.optionLabel("s1", "c1", "o2")]: "Stay",
  [l10nKey.optionHint("s1", "c1", "o2")]: "Not yet",
  [l10nKey.shot("s2", "ending-hint")]: "Ask more",
  [l10nKey.echo("s2", 0)]: "I trust you.",
  [l10nKey.chapter("ch1", "title")]: "Chapter One",
  [l10nKey.chapter("ch1", "recap-event")]: "Recognized someone",
  [l10nKey.quote("ch1", 0)]: "Let's go.",
};
const english = () => applyBundleLocalization(source(), (k) => EN[k]);

describe("叠加层(ADR-074)", () => {
  it("diffJson + applyOverlay 往返:得到目标,原件不动", () => {
    const a = { x: 1, s: "甲", o: { p: "乙", q: [1, 2, 3], gone: true }, arr: [{ t: "丙" }, { t: "丁" }], keep: { deep: { v: 1 } } };
    const b = { x: 1, s: "A", o: { p: "B", q: [1, 2], added: "new" }, arr: [{ t: "C" }, { t: "丁" }], keep: { deep: { v: 1 } } };
    const frozen = JSON.stringify(a);
    const ops = diffJson(a, b);
    expect(ops).toEqual([
      [["s"], "A"],
      [["o", "p"], "B"],
      [["o", "q"], [1, 2]],
      [["o", "added"], "new"],
      [["o", "gone"]],
      [["arr", 0, "t"], "C"],
    ]);
    const out = applyOverlay(a, ops);
    expect(out).toEqual(b);
    expect(JSON.stringify(a)).toBe(frozen);
    expect(out.keep).toBe(a.keep); // 没改到的部分共用
    expect(out.arr[1]).toBe(a.arr[1]);
  });

  it("值为 undefined 的键当作没有;没有改动时原样返回", () => {
    expect(diffJson({ a: 1, b: undefined }, { a: 1 })).toEqual([]);
    const a = { a: 1 };
    expect(applyOverlay(a, [])).toBe(a);
  });

  it("路径走到不存在的地方时补上容器;不碰原型", () => {
    expect(applyOverlay({}, [[["a", 0, "b"], "x"]])).toEqual({ a: [{ b: "x" }] });
    const out = applyOverlay({}, [[["__proto__", "polluted"], true]]) as Record<string, unknown>;
    expect(out).toEqual({});
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("pickContentLang:完全一致 → 去掉地区 → 同语言地区版 → 原文;旧包没有语言信息", () => {
    const langs = { source: "zh", available: ["zh", "en-US", "ja"] };
    expect(pickContentLang(langs, "ja")).toBe("ja");
    expect(pickContentLang(langs, "en")).toBe("en-US");
    expect(pickContentLang({ source: "zh", available: ["zh", "en"] }, "en-GB")).toBe("en");
    expect(pickContentLang(langs, "fr")).toBe("zh");
    expect(pickContentLang(langs, null)).toBe("zh");
    expect(pickContentLang(undefined, "en")).toBeUndefined();
  });
});

describe("换上译文(ADR-074)", () => {
  it("文字逐项换上,原文包不动", () => {
    const src = source();
    const before = JSON.stringify(src);
    const b = applyBundleLocalization(src, (k) => EN[k]);
    expect(JSON.stringify(src)).toBe(before);
    expect(b.meta).toMatchObject({ title: "Lantern Night", synopsis: "An old case on the Lantern Festival." });
    expect(b.storylines[0]!.title).toBe("Main");
    expect(b.storylines[0]!.graph.edges[1]!.label).toBe("Dawn");
    expect(b.shots.s1!.choices[0]).toMatchObject({ narration: "Go to the tower?", options: [{ label: "Go" }, { label: "Stay", lockedHint: "Not yet" }] });
    expect(b.shots.s2!.ending!.hint).toBe("Ask more");
    expect(b.shots.s2!.echoes![0]!.text).toBe("I trust you.");
    expect(b.chapters![0]).toMatchObject({ title: "Chapter One", recap: { event: "Recognized someone", quotes: [{ speaker: "su", text: "Let's go." }] } });
  });

  it("实体换名记下原文名字;别称、头衔一起换;没译的保留原文", () => {
    const b = english();
    const lin = b.codex.find((e) => e.id === "lin")!;
    expect(lin).toMatchObject({ name: "Lin Zhao", refNames: ["林照"], player: { title: "Vice Minister", aliases: ["Lord Lin"] } });
    expect(b.codex.find((e) => e.id === "su")!.player).toEqual({ visible: true, announce: true });
  });

  it("旁白译文放进 narration,引用换成英文名;情节描述留着画面推导", () => {
    const b = english();
    const b0 = b.shots.s1!.beats[0]!;
    expect(b0.description).toBe("@宫门 外，@林照 等在灯下");
    expect(b0.narration).toBe("Lin Zhao waits under the lamps outside Palace Gate.");
    expect(b.shots.s1!.beats[1]!.dialogue.map((l) => [l.speaker, l.text])).toEqual([
      ["苏绾", "Do you still keep that jade, Lin Zhao?"],
      ["Passerby", "Make way!"],
      ["旁白", "The lantern tower lights up."],
    ]);
  });

  it("引擎照常解析引用,显示当前语言:旁白、立绘名、说话人、图鉴收录", () => {
    const b = english();
    const start = newGame(b);
    const r0 = start.commands[0]!;
    expect(r0).toMatchObject({ type: "RENDER_BEAT", narration: "Lin Zhao waits under the lamps outside Palace Gate.", bgUrl: "/f/gate.png", sprites: [{ entityId: "lin", name: "Lin Zhao" }] });
    const r1 = transition(start.state, { type: "ADVANCE" }, b).commands[0]!;
    expect(r1).toMatchObject({ type: "RENDER_BEAT", dialogue: [{ speaker: "Su Wan" }, { speaker: "Passerby" }, { speaker: "旁白" }] });
    expect(beatCodexRefs(b, "s1", 0, () => [])).toEqual({ present: ["gate", "lin"], mentioned: [] });
    expect(beatCodexRefs(b, "s1", 1, () => []).present).toEqual(["su"]);
  });

  it("叠加层:原文包 + localeOf 盖上后与整包换上的一致;原文语言原样返回", () => {
    const src = source();
    const en = english();
    const published: PlayBundle = { ...src, languages: { source: "zh", available: ["zh", "en"] }, locales: { en: localeOf(src, en) } };
    const shown = localizeBundle(published, "en");
    const { languages: _l, locales: _o, ...rest } = shown;
    expect(rest).toEqual(en);
    expect(localizeBundle(published, "zh")).toBe(published);
    expect(localizeBundle(published, "ja")).toBe(published);
    expect(localizeBundle(src, "en")).toBe(src);
  });

  it("swapUrls:换掉素材的语言版本地址,没换到的部分共用", () => {
    const src = source();
    const out = swapUrls(src, new Map([["/f/cover-zh.jpg", "/f/cover-en.jpg"], ["/f/gate.png", "/f/gate-en.png"]]));
    expect(out.meta.coverUrl).toBe("/f/cover-en.jpg");
    expect(out.codex[2]!.portraitUrl).toBe("/f/gate-en.png");
    expect(out.codex[0]).toBe(src.codex[0]);
    expect(out.shots).toBe(src.shots);
    expect(src.meta.coverUrl).toBe("/f/cover-zh.jpg");
  });
});

describe("配音层(ADR-074 第 4 期)", () => {
  const zhVoice = (n: number) => ({ url: `/f/zh-${n}.mp3`, ms: 1000 + n });
  const enVoice = (n: number) => ({ url: `/f/en-${n}.mp3`, ms: 2000 + n });
  /** 原文有配音的包:对白三句、回响、评语都配了中文;b1 放一段视频 */
  function voiced(): PlayBundle {
    const b = source();
    const b1 = b.shots.s1!.beats[1]!;
    b1.voices = [zhVoice(0), null, zhVoice(2)];
    b1.videoUrl = "/f/talk-zh.mp4";
    b.shots.s2!.echoes = [{ speaker: "su", text: "我信你。", voice: zhVoice(3) }];
    b.chapters![0]!.recap!.quotes = [{ speaker: "su", text: "走吧。", voice: zhVoice(4) }];
    return b;
  }

  it("逐句换成这种语言的配音;译过但没配的不播;没译的保留原文配音", () => {
    const shown = applyBundleLocalization(voiced(), (k) => EN[k]);
    const voices: Record<string, ReturnType<typeof enVoice> | null> = {
      [l10nKey.line("s1", "b1", 0)]: enVoice(0),
      [l10nKey.line("s1", "b1", 2)]: null,
      [l10nKey.echo("s2", 0)]: enVoice(3),
    };
    const out = applyBundleVoices(shown, (k) => (k in voices ? voices[k] : undefined));
    expect(out.shots.s1!.beats[1]!.voices).toEqual([enVoice(0), null, null]);
    expect(out.shots.s2!.echoes![0]!.voice).toEqual(enVoice(3));
    // 评语没给这种语言的结果(没译):原文配音照旧
    expect(out.chapters![0]!.recap!.quotes[0]!.voice).toEqual(zhVoice(4));
    // 原件不动
    expect(shown.shots.s1!.beats[1]!.voices).toEqual([zhVoice(0), null, zhVoice(2)]);
  });

  it("一句都没有配音的拍去掉 voices;回响、评语去掉 voice", () => {
    const shown = applyBundleLocalization(voiced(), (k) => EN[k]);
    const out = applyBundleVoices(shown, () => null);
    expect(out.shots.s1!.beats[1]!.voices).toBeUndefined();
    expect(out.shots.s2!.echoes![0]!.voice).toBeUndefined();
    expect(out.chapters![0]!.recap!.quotes[0]!.voice).toBeUndefined();
  });

  it("带人声的视频换成这种语言的版本,这一拍不再叠合成配音", () => {
    const shown = applyBundleLocalization(voiced(), (k) => EN[k]);
    const out = applyBundleVoices(shown, () => enVoice(9), new Map([["/f/talk-zh.mp4", "/f/talk-en.mp4"]]));
    const b1 = out.shots.s1!.beats[1]!;
    expect(b1.videoUrl).toBe("/f/talk-en.mp4");
    expect(b1.voices).toBeUndefined();
    expect(out.shots.s2!.echoes![0]!.voice).toEqual(enVoice(9));
  });

  it("叠加层:跟随语言盖配音层;原声只换文字,原片原声", () => {
    const src = voiced();
    const shown = applyBundleLocalization(src, (k) => EN[k]);
    const withVoices = applyBundleVoices(shown, (k) => (k === l10nKey.line("s1", "b1", 0) ? enVoice(0) : null), new Map([["/f/talk-zh.mp4", "/f/talk-en.mp4"]]));
    const layer = localeOf(src, shown, withVoices);
    expect(layer.voice?.length).toBeGreaterThan(0);
    const published: PlayBundle = { ...src, languages: { source: "zh", available: ["zh", "en"] }, locales: { en: layer } };

    const follow = localizeBundle(published, "en");
    expect(follow.shots.s1!.beats[1]!.dialogue[0]!.text).toBe("Do you still keep that jade, Lin Zhao?");
    expect(follow.shots.s1!.beats[1]!.videoUrl).toBe("/f/talk-en.mp4");
    expect(follow.shots.s1!.beats[1]!.voices).toBeUndefined();
    expect(follow.shots.s2!.echoes![0]!.voice).toBeUndefined();

    const original = localizeBundle(published, "en", "original");
    expect(original.shots.s1!.beats[1]!.dialogue[0]!.text).toBe("Do you still keep that jade, Lin Zhao?");
    expect(original.shots.s1!.beats[1]!.videoUrl).toBe("/f/talk-zh.mp4");
    expect(original.shots.s1!.beats[1]!.voices).toEqual([zhVoice(0), null, zhVoice(2)]);
    expect(original.shots.s2!.echoes![0]!.voice).toEqual(zhVoice(3));
    // 没有配音层的语言:两档一样
    expect(localeOf(src, shown, shown).voice).toBeUndefined();
  });

  it("配音语言这一项:多语言且有配音时才给", () => {
    const src = voiced();
    const layered = (b: PlayBundle, voice?: PlayBundle["locales"]): PlayBundle => ({ ...b, languages: { source: "zh", available: ["zh", "en"] }, locales: voice ?? { en: { ops: [] } } });
    expect(offersDubbingChoice(src)).toBe(false);
    expect(offersDubbingChoice(layered(src))).toBe(true);
    expect(offersDubbingChoice(layered(source()))).toBe(false);
    expect(offersDubbingChoice(layered(source(), { en: { ops: [], voice: [[["shots", "s1", "beats", 1, "voices"], [enVoice(0), null, null]]] } }))).toBe(true);
  });
});
