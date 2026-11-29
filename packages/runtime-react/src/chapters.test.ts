import { describe, expect, it } from "vitest";
import { emptyProgress, type PlayBundle, type PlayProgress, type PlayShot } from "@actiwave/runtime-core";
import { labBundle } from "../lab/fixture";
import { galleryPanorama } from "@actiwave/theme";
import { chapterPercent, chapterScroll, EXIT_PREFIX, lineChaptered, lineChapters, lineSummary, scrollBackdrop } from "./chapters";

const progress = (p: Partial<PlayProgress>): PlayProgress => ({ ...emptyProgress(), ...p });

/**
 * 三章一条线：c1 有 a1（选择：留下 → b1 走图边、直奔 → c1x 跳到第三章）、a2（倒叙回来的一幕）；
 * c2 有 b1、结局 e1；c3 有 c1x、结局 e3。b1 → a2 是倒叙，a2 → e1 回到第二章。
 */
function threeChapters(): PlayBundle {
  const shot = (id: string, chapter: string | undefined, extra: Partial<PlayShot> = {}): PlayShot => ({
    id,
    title: id,
    thumbUrl: `/thumb/${id}.webp`,
    beats: [{ id: `${id}_b`, durationMs: 1000, description: id, shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" }],
    choices: [],
    effects: [],
    ...(chapter ? { chapter } : {}),
    ...extra,
  });
  return {
    schemaVersion: 1,
    meta: { title: "三章" },
    variables: [],
    codex: [],
    storylines: [
      {
        id: "main",
        title: "主线",
        graph: {
          nodes: [
            { id: "n0", kind: "start" },
            { id: "na1", kind: "shot", shot: "a1" },
            { id: "na2", kind: "shot", shot: "a2" },
            { id: "nb1", kind: "shot", shot: "b1" },
            { id: "ne1", kind: "ending", shot: "e1" },
            { id: "nc1", kind: "shot", shot: "c1x" },
            { id: "ne3", kind: "ending", shot: "e3" },
          ],
          edges: [
            { from: "n0", to: "na1" },
            { from: "na1", to: "nb1" },
            { from: "nb1", to: "na2" },
            { from: "na2", to: "ne1" },
            { from: "nc1", to: "ne3" },
          ],
        },
      },
    ],
    shots: {
      a1: shot("a1", "c1", { choices: [{ id: "card", anchorBeat: "a1_b", narration: "去哪", options: [{ id: "stay", label: "留下", effects: [] }, { id: "rush", label: "直奔", effects: [], goto: "c1x" }] }] }),
      a2: shot("a2", "c1"),
      b1: shot("b1", "c2"),
      e1: shot("e1", "c2"),
      c1x: shot("c1x", "c3"),
      e3: shot("e3", "c3"),
    },
    chapters: [
      { id: "c1", title: "灯市", epigraph: "上元夜", recap: { event: "认出写信的人", quotes: [] } },
      { id: "c2", title: "胡商宅", coverUrl: "/cover/c2.webp" },
      { id: "c3", title: "城外", recap: { event: "出城", quotes: [] } },
      { id: "c4", title: "没有幕的章" },
    ],
  };
}

describe("回廊一章一卷（ADR-064 E6）", () => {
  it("按章分卷：作品有章节、这条线走得到的幕都归了章；没有章节的作品、草稿里有没分章的幕时整条线一卷", () => {
    const b = threeChapters();
    expect(lineChaptered(b, b.storylines[0]!)).toBe(true);
    expect(lineChaptered(labBundle({ recap: "text" }), labBundle({ recap: "text" }).storylines[0]!)).toBe(true);
    const plain = labBundle();
    expect(lineChaptered(plain, plain.storylines[0]!)).toBe(false);
    const draft: PlayBundle = { ...b, shots: { ...b.shots, a2: { ...b.shots.a2!, chapter: undefined } } };
    expect(lineChaptered(draft, draft.storylines[0]!)).toBe(false);
  });

  it("章节列表：只列线上有幕的章；开头那一章与进过的章能点开，卷首图缺省取本章第一幕首帧，没解锁的不给图", () => {
    const b = threeChapters();
    const line = b.storylines[0]!;
    const fresh = lineChapters(b, line, emptyProgress());
    expect(fresh.map((c) => [c.id, c.open, c.coverUrl ?? null])).toEqual([
      ["c1", true, "/thumb/a1.webp"],
      ["c2", false, null],
      ["c3", false, null],
    ]);
    expect(fresh[0]).toMatchObject({ index: 0, title: "灯市", epigraph: "上元夜", hasRecap: true, here: false, exploration: { visited: 0, total: 2, untried: 0 } });
    const played = lineChapters(b, line, progress({ visitedShots: ["a1", "b1"], choices: ["a1:stay"], recaps: { c1: { quotes: [{ speaker: "x", text: "走吧" }], at: "1" } } }), "b1");
    expect(played.map((c) => [c.id, c.open, c.here, c.coverUrl ?? null])).toEqual([
      ["c1", true, false, "/thumb/a1.webp"],
      ["c2", true, true, "/cover/c2.webp"],
      ["c3", false, false, null],
    ]);
    expect(played[0]!.recap?.quotes).toEqual([{ speaker: "x", text: "走吧" }]);
    expect(played[0]!.exploration).toEqual({ visited: 1, total: 2, untried: 1 });
    expect(played[1]!.hasRecap).toBe(false);
  });

  it("分章画卷：别章进来的连线汇到开始点，连到别章的连线（含倒叙、选项跳转）汇成卷尾出口，每个目标章一个", () => {
    const b = threeChapters();
    const line = b.storylines[0]!;
    const c1 = chapterScroll(b, line, 0, (i) => i === 1);
    expect(c1.graph.nodes.map((n) => n.id)).toEqual(["n0", "na1", "na2", `${EXIT_PREFIX}c2`, `${EXIT_PREFIX}c3`]);
    expect(c1.exits).toEqual([
      { nodeId: "exit:c2", chapterId: "c2", index: 1, open: true },
      { nodeId: "exit:c3", chapterId: "c3", index: 2, open: false },
    ]);
    // 开始点 → a1；倒叙回来的 a2 也从开始点进（来自第二章的 b1）；a1 → 第二章、a2 → 第二章的结局都汇到同一个出口
    expect(c1.graph.edges.map((e) => `${e.from}->${e.to}`)).toEqual(["n0->na1", "n0->na2", "na1->exit:c2", "na2->exit:c2"]);
    expect(c1.choices).toEqual([{ id: "choice:rush", from: "na1", to: "exit:c3", label: "直奔" }]);
    // 子图连线对应原图：汇到开始点的记原图的进入连线，出口记原连线
    expect(c1.origin.get("n0->na2")).toEqual(["nb1->na2"]);
    expect(c1.origin.get("na1->exit:c2")).toEqual(["na1->nb1"]);
    expect(c1.origin.get("choice:rush")).toEqual(["choice:rush"]);
    // 出口排在最右一列
    const xs = (id: string) => c1.layout[id]!.x;
    expect(xs("exit:c2")).toBeGreaterThan(xs("na2"));
    expect(xs("exit:c3")).toBe(xs("exit:c2"));

    // 第二章：从第一章进来（a1 → b1）与倒叙出去（b1 → a2）
    const c2 = chapterScroll(b, line, 1, () => true);
    expect(c2.graph.edges.map((e) => `${e.from}->${e.to}`)).toEqual(["n0->nb1", "n0->ne1", "nb1->exit:c1"]);
    expect(c2.exits.map((x) => x.chapterId)).toEqual(["c1"]);
  });

  it("本线小结：探索度含结局，幕数不含结局；进过几章、看过几章的结算", () => {
    const b = threeChapters();
    const line = b.storylines[0]!;
    const p = progress({ visitedShots: ["a1", "b1", "a2", "e1"], endings: [{ shot: "e1", at: "1" }], recaps: { c1: { quotes: [], at: "1" } } });
    const cards = lineChapters(b, line, p);
    expect(lineSummary(b, line, p, cards)).toEqual({ percent: 66, scenesSeen: 3, scenesTotal: 4, chaptersEntered: 2, recapsSeen: 1 });
    // 只走到某章的结局也算进过这一章；这一章的探索度按过场幕算，没有过场幕时按结局算
    const ending = lineChapters(b, line, progress({ visitedShots: ["a1", "e3"] }));
    expect(ending.map((c) => [c.id, c.open, c.reached])).toEqual([
      ["c1", true, { seen: 1, total: 2 }],
      ["c2", false, { seen: 0, total: 2 }],
      ["c3", true, { seen: 1, total: 2 }],
    ]);
    expect(lineSummary(b, line, progress({ visitedShots: ["a1", "e3"] }), ending).chaptersEntered).toBe(2);
    expect(chapterPercent(ending[2]!)).toBe(0);
    expect(chapterPercent({ exploration: null, reached: { seen: 1, total: 2 } })).toBe(50);
  });

  it("画卷背景（E7）：分章画卷本章设了就用本章整套，没设或地址不合法用本线的；章节列表用本线的；竖屏取法不变", () => {
    const b = threeChapters();
    const line = { ...b.storylines[0]!, backdrop: { landscape: "/line-wide.webp", portrait: "/line-tall.webp" } };
    const chapters = b.chapters!.map((c) =>
      c.id === "c2" ? { ...c, backdrop: { landscape: "/c2-wide.webp" } } : c.id === "c3" ? { ...c, backdrop: { landscape: "javascript:alert(1)" } } : c,
    );
    const bundle: PlayBundle = { ...b, chapters, storylines: [line] };
    expect(scrollBackdrop(bundle, line, "c2")).toEqual({ landscape: "/c2-wide.webp" });
    expect(scrollBackdrop(bundle, line, "c1")).toBe(line.backdrop);
    expect(scrollBackdrop(bundle, line, "c3")).toBe(line.backdrop);
    expect(scrollBackdrop(bundle, line, null)).toBe(line.backdrop);
    // 本章没有竖版：竖屏先找纹样包竖版，没有就用本章横版（不混用本线竖版）
    expect(galleryPanorama(scrollBackdrop(bundle, line, "c2"), undefined, true)).toBe("/c2-wide.webp");
    expect(galleryPanorama(scrollBackdrop(bundle, line, "c2"), undefined, false)).toBe("/c2-wide.webp");
    expect(galleryPanorama(scrollBackdrop(bundle, line, "c1"), undefined, true)).toBe("/line-tall.webp");
  });
});
