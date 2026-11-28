import { describe, expect, it } from "vitest";
import type { Beat } from "@actiwave/dsl";
import { choiceIdle, idleAfterBeat, type PlayBundle } from "./engine";

/** 选择时的待机画面（ADR-063 C8）：发布包里按选择卡 id 取解析好的片段 */

const beat = (id: string): Beat => ({ id, durationMs: 2000, description: "", shotSize: "中景", cameraMove: "固定", lighting: "", dialogue: [], sfx: "" });

function bundle(idles?: PlayBundle["shots"][string]["idles"]): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "待机" },
    variables: [],
    codex: [],
    storylines: [{ id: "main", graph: { nodes: [{ id: "n0", kind: "start" }, { id: "n1", kind: "ending", shot: "s1" }], edges: [{ from: "n0", to: "n1" }] } }],
    shots: {
      s1: {
        id: "s1",
        beats: [beat("b0"), beat("b1")],
        choices: [{ id: "card", anchorBeat: "b1", narration: "", options: [{ id: "o1", label: "进", effects: [] }, { id: "o2", label: "退", effects: [] }] }],
        effects: [],
        ...(idles ? { idles } : {}),
      },
    },
  };
}

describe("待机画面", () => {
  it("按选择卡 id 取片段；锚定拍播放时就能拿到（用来预载）", () => {
    const b = bundle({ card: { clips: [{ url: "/v/a.mp4", from: 1, to: 4 }, { url: "/v/b.mp4" }] } });
    expect(choiceIdle(b, "s1", "card")?.clips).toEqual([{ url: "/v/a.mp4", from: 1, to: 4 }, { url: "/v/b.mp4" }]);
    expect(idleAfterBeat(b, "s1", 1)).toBe(choiceIdle(b, "s1", "card"));
    expect(idleAfterBeat(b, "s1", 0)).toBeNull();
  });

  it("旧包没有待机画面、片段为空、卡不存在：都是 null", () => {
    expect(choiceIdle(bundle(), "s1", "card")).toBeNull();
    expect(choiceIdle(bundle({ card: { clips: [] } }), "s1", "card")).toBeNull();
    expect(choiceIdle(bundle({ card: { clips: [{ url: "/v/a.mp4" }] } }), "s1", "other")).toBeNull();
    expect(idleAfterBeat(bundle(), "missing", 0)).toBeNull();
  });
});
