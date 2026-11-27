import { describe, expect, it } from "vitest";
import { emptyProgress, type PlayBundle, type PlayProgress } from "@actiwave/runtime-core";
import { labBundle } from "../lab/fixture";
import { exploration, resumeOf } from "./exploration";

const progress = (p: Partial<PlayProgress>): PlayProgress => ({ ...emptyProgress(), ...p });

describe("探索度（A6）", () => {
  const bundle = labBundle();

  it("没玩过：0%，分母是可达分镜（endB 只经选择卡可达，也算）", () => {
    expect(exploration(emptyProgress(), bundle)).toEqual({ percent: 0, shotsVisited: 0, shotsTotal: 2, endingsReached: 0, endingsTotal: 2, linesWalked: 0, linesTotal: 1 });
  });

  it("走完全部分支：100%", () => {
    const done = progress({ visitedShots: ["s1", "s2", "endA", "endB"], endings: [{ shot: "endA", at: "1" }, { shot: "endB", at: "2" }] });
    expect(exploration(done, bundle)).toMatchObject({ percent: 100, shotsVisited: 2, endingsReached: 2, linesWalked: 1 });
  });

  it("有走不到的分镜也能到 100%", () => {
    const withOrphan: PlayBundle = {
      ...bundle,
      storylines: bundle.storylines.map((l) => ({ ...l, graph: { ...l.graph, nodes: [...l.graph.nodes, { id: "n_lost", kind: "shot" as const, shot: "s_lost" }] } })),
    };
    const done = progress({ visitedShots: ["s1", "s2", "endA", "endB"] });
    expect(exploration(done, withOrphan).percent).toBe(100);
  });

  it("多条剧情线：分母取并集（共用分镜只算一次），按走过的连线数剧情线", () => {
    const cast = labBundle({ cast: true });
    const p = progress({ visitedShots: ["s2"], takenLinks: ["su_line|m_start->m_s2"] });
    expect(exploration(p, cast)).toMatchObject({ shotsTotal: 2, shotsVisited: 1, linesWalked: 1, linesTotal: 2, percent: 25 });
  });

  it("上次停在：多线时带剧情线名，单线只给分镜名；没有存档为 null", () => {
    expect(resumeOf({ storylineId: "main", position: { shot: "s2" } }, bundle)).toEqual({ storyline: undefined, shot: bundle.shots.s2!.title });
    expect(resumeOf({ storylineId: "su_line", position: { shot: "s2" } }, labBundle({ cast: true }))?.storyline).toBe("灯楼之上");
    expect(resumeOf(null, bundle)).toBeNull();
  });
});
