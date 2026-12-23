import { describe, expect, it } from "vitest";
import type { WorkProgress } from "./creator";
import { workSteps } from "./work-steps";

type Beat = WorkProgress["shots"][number]["beats"][number];
const beat = (x: Partial<Beat> = {}): Beat => ({ beatId: "b", frameUrl: null, video: false, busy: null, canFrame: true, ...x });
const person = (ready: boolean) => ({ slug: "c", name: "陈默", ready, imageUrl: null });
const work = (x: Partial<WorkProgress> & { beats?: Beat[] } = {}): WorkProgress => {
  const { beats = [beat(), beat()], ...rest } = x;
  return { characters: [person(true)], shots: [{ shotId: "s", title: null, beats }], skipped: [], playtest: "never", published: null, ...rest };
};
const framed = beat({ frameUrl: "/a.png" });
const filmed = beat({ frameUrl: "/a.png", video: true });
const states = (p: WorkProgress) => workSteps(p).steps.map((s) => s.state);

describe("作品进度的五步", () => {
  it("还没有分镜时先写故事", () => {
    expect(workSteps(work({ beats: [] })).current).toBe("story");
    expect(states(work({ beats: [] }))).toEqual(["todo", "todo", "todo", "todo", "todo"]);
  });
  it("从人物长相开始,跳过以后轮到首帧;没有人物的作品直接出首帧", () => {
    expect(workSteps(work({ characters: [person(true), person(false)] })).current).toBe("looks");
    expect(states(work({ characters: [person(false)], skipped: ["looks"] }))).toEqual(["skipped", "current", "todo", "todo", "todo"]);
    expect(workSteps(work({ characters: [] })).current).toBe("frames");
  });
  it("首帧没齐时,后面做好的视频不算过", () => {
    const p = work({ beats: [filmed, beat()], playtest: "fresh" });
    expect(states(p)).toEqual(["done", "current", "todo", "todo", "todo"]);
    expect(workSteps(p).counts).toMatchObject({ beats: 2, framed: 1, filmed: 1 });
  });
  it("首帧齐了就不再催定长相", () => {
    expect(workSteps(work({ characters: [person(false)], beats: [framed] })).current).toBe("videos");
  });
  it("做了几拍视频、没有在生成的,就去试玩;跳过视频也一样", () => {
    expect(workSteps(work({ beats: [filmed, framed] })).current).toBe("playtest");
    expect(workSteps(work({ beats: [filmed, { ...framed, busy: "video" }] })).current).toBe("videos");
    expect(states(work({ beats: [framed], skipped: ["videos"] }))).toEqual(["done", "done", "skipped", "current", "todo"]);
  });
  it("试玩之后内容又变了要再玩一遍;发布之后又改了草稿要再发一版", () => {
    expect(workSteps(work({ beats: [filmed], playtest: "stale" })).current).toBe("playtest");
    expect(workSteps(work({ beats: [filmed], playtest: "fresh" })).current).toBe("publish");
    expect(workSteps(work({ beats: [filmed], playtest: "fresh", published: { version: 1, changed: true } })).current).toBe("publish");
    expect(workSteps(work({ beats: [filmed], playtest: "fresh", published: { version: 1, changed: false } })).current).toBeNull();
  });
});
