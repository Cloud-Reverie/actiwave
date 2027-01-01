import { describe, expect, it } from "vitest";
import { CLASSIC_PLAYER, PRESETS, contrast, derivePlayerTokens, type PlayerTokens } from "@actiwave/theme";
import { makePlayerStyles } from "./index";
import { subtitleCompact } from "./subtitle";

const cases: [string, PlayerTokens][] = [["经典", CLASSIC_PLAYER], ...PRESETS.map((p): [string, PlayerTokens] => [p.id, derivePlayerTokens(p.theme)])];
const BOXES = ["textbox", "captionBox", "stripBox"] as const;
const PARTS = ["narration", "dialogueLine", "speaker", "captionNarration", "captionDialogueLine", "captionSpeaker", "stripInner", "stripNarration", "stripDialogueLine", "stripSpeaker"] as const;

describe("字幕没有底色，靠描边看清（ADR-103）", () => {
  it.each(cases)("%s：三种版式都不画底、不画框，描边包住字", (_, t) => {
    const s = makePlayerStyles(t);
    for (const sheet of [s, subtitleCompact]) {
      for (const key of [...BOXES, ...PARTS]) {
        for (const prop of ["background", "backgroundColor", "border", "backdropFilter", "boxShadow"] as const) expect(sheet[key]?.[prop], `${key}.${prop}`).toBeUndefined();
      }
    }
    for (const key of BOXES) {
      expect(s[key]!.color, key).toBe(t.captionInk);
      // 八个方向的实边 + 两层柔光
      expect(String(s[key]!.textShadow).split(t.captionEdge).length - 1, key).toBeGreaterThanOrEqual(8);
    }
    // 字的四周就是描边色：正文与说话人的名字都要和它拉得开
    expect(contrast(t.captionInk, t.captionEdge)).toBeGreaterThanOrEqual(7);
    for (const key of ["speaker", "captionSpeaker", "stripSpeaker"] as const) expect(contrast(String(s[key]!.color), t.captionEdge), key).toBeGreaterThanOrEqual(4.5);
  });
});
