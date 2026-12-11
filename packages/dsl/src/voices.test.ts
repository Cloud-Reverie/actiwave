import { describe, expect, it } from "vitest";
import { NARRATOR_VOICE, voiceWhoOf } from "./localization";
import { MINIMAX_VOICES, voiceLangOf, voicePreviewText, voicesForLang } from "./voices";

describe("每种语言的音色表(ADR-074 第 4 期)", () => {
  it("按语言挑音色:en-US 用英文音色;没有音色表的语言给全部", () => {
    expect(voicesForLang("zh").every((v) => v.lang === "zh")).toBe(true);
    expect(voicesForLang("en-US").every((v) => v.lang === "en")).toBe(true);
    expect(voicesForLang("en").length).toBeGreaterThan(20);
    expect(voicesForLang("ja")).toBe(MINIMAX_VOICES);
    expect(new Set(MINIMAX_VOICES.map((v) => v.id)).size).toBe(MINIMAX_VOICES.length);
  });

  it("认音色的语言,试听按音色的语言念", () => {
    expect(voiceLangOf("minimax:female-shaonv")).toBe("zh");
    expect(voiceLangOf("minimax:English_Graceful_Lady")).toBe("en");
    expect(voiceLangOf("minimax:English_SomethingNew")).toBe("en");
    expect(voiceLangOf("minimax:custom-123")).toBeNull();
    expect(voiceLangOf("温柔的女声")).toBeNull();
    expect(voicePreviewText("minimax:English_CalmWoman")).toMatch(/^Hello/);
    expect(voicePreviewText("minimax:male-qn-jingying")).toMatch(/^你好/);
  });

  it("说话人 → 音色表位置:旁白、实体(名字、@名字、id),临时说话人没有", () => {
    const codex = [{ id: "nemo", name: "尼摩" }];
    expect(voiceWhoOf("旁白", codex)).toBe(NARRATOR_VOICE);
    expect(voiceWhoOf("@旁白", codex)).toBe(NARRATOR_VOICE);
    expect(voiceWhoOf("@尼摩", codex)).toBe("nemo");
    expect(voiceWhoOf("nemo", codex)).toBe("nemo");
    expect(voiceWhoOf("路人", codex)).toBeNull();
  });
});
