import { describe, expect, it } from "vitest";
import { AssistantCueSchema } from "@actiwave/api";
import { focusView, type AssistantFocus } from "./assistant-focus";

const line = { id: "main", label: "译语人" };
const graph = "/create/projects/p1/graph";
const shotPage = `${graph}/shot/s3`;
const view = (path: string, focus: AssistantFocus | null) => focusView(path, focus)!;

describe("focusView:标签和发出去的线索是同一份", () => {
  it("剧情:没选中只有页面名(线索里带着是哪条剧情线),选中了带上分镜", () => {
    expect(view(graph, { storyline: line, selected: [] })).toMatchObject({ label: "剧情", cue: { page: "剧情", storyline: "main" } });
    const v = view(graph, { storyline: line, selected: [{ kind: "shot", id: "s3", label: "改译" }] });
    expect(v).toMatchObject({ label: "剧情 · 改译", cue: { page: "剧情", storyline: "main", selected: [{ kind: "shot", id: "s3" }] } });
    expect(v.detail).toBe("发送时一起告诉小秘书\n页面：剧情\n剧情线：译语人\n选中：改译");
    expect(AssistantCueSchema.parse(v.cue)).toEqual(v.cue);
  });

  it("只看某一章:没选中时写章节,选中了写分镜,线索里两样都有", () => {
    const chapter = { id: "c1", label: "第一章 立约" };
    expect(view(graph, { storyline: line, chapter }).label).toBe("剧情 · 第一章 立约");
    const v = view(graph, { storyline: line, chapter, selected: [{ kind: "shot", id: "s3", label: "改译" }] });
    expect([v.label, v.cue.chapter]).toEqual(["剧情 · 改译", "c1"]);
  });

  it("分镜画布:哪一镜、哪一拍、哪种译文", () => {
    const shot = { id: "s3", label: "改译" };
    expect(view(shotPage, { storyline: null, shot }).label).toBe("分镜 · 改译");
    const v = view(shotPage, { shot, selected: [{ kind: "beat", id: "b2", label: "第 2 拍" }], language: "en" });
    expect(v.label).toBe("分镜 · 改译 · 第 2 拍 · 英文译文");
    expect(v.cue).toEqual({ page: "分镜", shot: "s3", selected: [{ kind: "beat", id: "b2" }], language: "en" });
  });

  it("选中好几个:标签写数量,说明里逐个列出", () => {
    const beats = [1, 2, 3].map((n) => ({ kind: "beat" as const, id: `b${n}`, shot: "s3", label: `改译 第 ${n} 拍` }));
    const v = view("/create/projects/p1/frames", { selected: beats });
    expect(v.label).toBe("画面与视频 · 3 拍");
    expect(v.detail).toContain("选中：改译 第 1 拍、改译 第 2 拍、改译 第 3 拍");
    expect(v.cue.selected).toEqual(beats.map(({ kind, id, shot }) => ({ kind, id, shot })));
    expect(view(graph, { selected: [{ kind: "shot", id: "a", label: "甲" }, { kind: "ending", id: "b", label: "乙" }] }).label).toBe("剧情 · 2 个分镜");
    expect(view(graph, { selected: [{ kind: "start", id: "n", label: "开始" }, { kind: "shot", id: "b", label: "乙" }] }).label).toBe("剧情 · 2 项");
  });

  it("位置变了 key 才变;只有名字变了不算", () => {
    const at = (id: string, label: string) => view(graph, { storyline: line, selected: [{ kind: "shot", id, label }] }).key;
    expect(at("s3", "改译")).toBe(at("s3", "改译(新标题)"));
    expect(at("s3", "改译")).not.toBe(at("s4", "改译"));
  });

  it("没报选中的页面只有页面名;认不出的页面什么都不带", () => {
    expect(view("/create/projects", null)).toMatchObject({ label: "我的作品", cue: { page: "我的作品" } });
    expect(focusView("/account", { selected: [] })).toBeNull();
  });
});
