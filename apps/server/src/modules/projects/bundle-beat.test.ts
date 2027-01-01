import { describe, expect, it } from "vitest";
import { Beat } from "@actiwave/dsl";
import { bundleBeat } from "./bundle-beat";

describe("发布包按白名单组拍", () => {
  it("不带视频提示词、台词 id 和声音的引用,其余字段原样", () => {
    const beat = Beat.parse({
      id: "beat_a",
      durationMs: 3000,
      description: "@林舟 看见灯塔",
      shotSize: "近景",
      cameraMove: "推",
      lighting: "夜",
      dialogue: [{ id: "line_a", speaker: "林舟", text: "到了。", voice: { asset: { assetId: "v1" }, text: "到了。" } }],
      sfx: "海浪",
      cameraMoveNote: "缓推",
      videoprompt: { src: "ai", text: "运动", writtenAt: "2026-12-17T00:00:00.000Z" },
      transition: "cut",
      video: { assetId: "vid1" },
      videoMuted: true,
      sound: { assetId: "snd1" },
    });
    const out = bundleBeat(beat);
    expect(out).not.toHaveProperty("videoprompt");
    expect(out.dialogue).toEqual([{ speaker: "林舟", text: "到了。", voice: { asset: { assetId: "v1" }, text: "到了。" } }]);
    expect(Object.keys(out).sort()).toEqual(["cameraMove", "cameraMoveNote", "description", "dialogue", "durationMs", "id", "lighting", "sfx", "shotSize", "transition", "video", "videoMuted"]);
  });

  it("Beat 的每个字段都在白名单里做过决定(加字段要回来看这里)", () => {
    const decided = ["id", "durationMs", "description", "shotSize", "cameraMove", "lighting", "dialogue", "sfx", "cameraMoveNote", "videoprompt", "transition", "video", "videoMuted", "sound", "card"];
    expect(Object.keys(Beat.shape).sort()).toEqual([...decided].sort());
  });
});
