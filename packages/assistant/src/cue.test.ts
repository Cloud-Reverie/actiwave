import { describe, expect, it } from "vitest";
import { varKeyOf, type Project, type ShotBoard } from "@actiwave/dsl";
// 仓库自带的示范作品《雾都疑云》
import { DEMO_PROJECT } from "../../../apps/server/scripts/demo-project.mjs";
import { cueLines } from "./cue";
import { composeUserMessage } from "./prompt";

const board: ShotBoard = {
  nodes: [{ id: "node_ai1", kind: "imageAi", owner: { beatId: "b_s1s_1", when: "start" } }, { id: "node_free", kind: "image", asset: { assetId: "ast_1" } }],
  beats: [{ beatId: "b_s1s_1", first: { node: "node_ai1" } }],
};
const project = { ...DEMO_PROJECT, chapters: [{ id: "c1", title: "第一章 雾夜" }] } as Project;
const work = { project, boards: { s1_shen: board }, l10n: { source: "zh", targets: [{ lang: "en", live: false }], videoBeats: [], rows: {} } };
const shot = project.shots.find((s) => s.id === "s1_shen")!;
const other = project.shots.find((s) => s.id !== "s1_shen" && s.beats.length > 1)!;
const line = project.storylines[0]!;

describe("界面线索:只传标识,名字和第几拍按最新的作品写", () => {
  it("剧情画布:剧情线、只看的章节、选中的分镜", () => {
    expect(cueLines({ page: "剧情", storyline: line.id, chapter: "c1", selected: [{ kind: "shot", id: "s1_shen" }] }, work)).toEqual([
      "当前页面:剧情",
      `剧情线:「${line.title}」(id ${line.id})`,
      "只看章节:「第一章 雾夜」(id c1)",
      `选中:分镜「${shot.title}」(id s1_shen)`,
    ]);
    expect(cueLines({ page: "剧情", chapter: "loose" }, work)).toEqual(["当前页面:剧情", "只看还没分章的分镜"]);
  });

  it("一次选中几镜:逐个列出", () => {
    expect(cueLines({ selected: [{ kind: "shot", id: shot.id }, { kind: "ending", id: other.id }] }, work)).toEqual([
      `选中 2 个:分镜「${shot.title}」(id ${shot.id})、结局「${other.title}」(id ${other.id})`,
    ]);
  });

  it("分镜画布:打开着哪一镜,选中的拍、选择卡、图片说清位置", () => {
    const at = (kind: string, id: string) => cueLines({ page: "分镜", shot: "s1_shen", selected: [{ kind, id }] }, work).slice(1);
    const open = `打开着的分镜:「${shot.title}」(id s1_shen)`;
    expect(at("beat", shot.beats[1]!.id!)).toEqual([open, `选中:第 2 拍(id ${shot.beats[1]!.id})`]);
    const card = shot.choices[0]!;
    expect(at("choice", card.id)[1]).toMatch(new RegExp(`^选中:选择卡「.+」\\(id ${card.id},接在第 ${shot.beats.findIndex((b) => b.id === card.anchorBeat) + 1} 拍后面\\)$`));
    expect(at("image", "node_ai1")).toEqual([open, "选中:画布上的 AI 图片节点(id node_ai1,用在第 1 拍)"]);
    expect(at("image", "node_free")).toEqual([open, "选中:画布上的图片节点(id node_free,还没接到哪一拍)"]);
    // 本镜属性:选中的就是这一镜,不重复写
    expect(at("shot", "s1_shen")).toEqual([open]);
    expect(at("shot", other.id)).toEqual([open, `选中:画布上通往别处的入口或出口,那一头是分镜「${other.title}」(id ${other.id})`]);
  });

  it("设定、变量", () => {
    const e = project.codex.find((c) => c.type === "character")!;
    expect(cueLines({ page: "人物与场景", selected: [{ kind: "entity", id: e.id }] }, work)[1]).toBe(`选中:人物「${e.name}」(id ${e.id})`);
    const v = project.variables[0]!;
    expect(cueLines({ selected: [{ kind: "variable", id: varKeyOf(v.entity, v.key) }] }, work)[0]).toMatch(/^选中:变量「.+」$/);
  });

  it("挑了好几拍:按作品的先后合成「哪一镜第几拍」", () => {
    const selected = [
      { kind: "beat", id: shot.beats[1]!.id!, shot: shot.id },
      { kind: "beat", id: other.beats[0]!.id!, shot: other.id },
      { kind: "beat", id: shot.beats[0]!.id!, shot: shot.id },
      { kind: "beat", id: "b_gone", shot: shot.id },
    ];
    expect(cueLines({ page: "画面与视频", selected }, work)[1]).toBe(`选中 3 拍:分镜「${shot.title}」(id ${shot.id})第 1、2 拍;分镜「${other.title}」(id ${other.id})第 1 拍`);
    expect(cueLines({ selected: [selected[1]!] }, work)[0]).toBe(`选中:分镜「${other.title}」(id ${other.id})第 1 拍(id ${other.beats[0]!.id})`);
  });

  it("译文语言:作品加了这种语言才写", () => {
    expect(cueLines({ page: "翻译", language: "en" }, work)).toEqual(["当前页面:翻译", "正在编辑的译文:英文(en)"]);
    expect(cueLines({ page: "翻译", language: "fr" }, work)).toEqual(["当前页面:翻译"]);
  });

  it("查不到的不写;不在作品里只有页面名;名字压成一行、太长截断", () => {
    expect(cueLines({ page: "分镜", storyline: "gone", shot: "gone", chapter: "gone", selected: [{ kind: "beat", id: "gone" }, { kind: "entity", id: "gone" }] }, work)).toEqual(["当前页面:分镜"]);
    expect(cueLines({ page: "我的作品", shot: "s1_shen" }, null)).toEqual(["当前页面:我的作品"]);
    expect(cueLines(undefined, work)).toEqual([]);
    const long = { ...work, project: { ...project, shots: [{ ...shot, title: `一\n二${"长".repeat(60)}` }] } as Project };
    expect(cueLines({ shot: shot.id }, long)[0]).toMatch(/^打开着的分镜:「一 二长+…\(还有 \d+ 字\)」/);
  });

  it("拼进用户消息的开头", () => {
    expect(composeUserMessage({ cue: ["当前页面:剧情"], text: "改短一点" })).toBe("<ui_context>\n当前页面:剧情\n</ui_context>\n\n改短一点");
  });
});
