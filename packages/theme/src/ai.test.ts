import { describe, expect, it } from "vitest";
import { AiThemeOutputSchema, suggestionFromCandidate, suggestionsFromOutput, themeCatalogText, type AiThemeCandidate } from "./ai";
import { ThemeSpecSchema } from "./schema";

const good: AiThemeCandidate = {
  name: "夜雨长街",
  reason: "霓虹倒影与冷雨贴合都市悬疑。",
  keywords: ["都市", "夜", "悬疑"],
  mode: "dark",
  palette: { bg: "#0b1220", ink: "#e6edf7", primary: "#3fb8e8", exit: "#2a7fb0", idle: "#3a4658", accent: "#e8b13f" },
  frame: "glow",
  plaque: "terminal",
  track: { style: "glow", meander: false },
  ending: "hex",
  marker: "cursor",
  texture: "rain",
  font: "mono",
};

describe("AI 主题候选", () => {
  it("合法候选：来源记为 ai，严格 schema 通过，无丢弃", () => {
    const s = suggestionFromCandidate(good);
    expect(s.theme.source).toBe("ai");
    expect(s.theme.backdrop.texture).toBe("rain");
    expect(ThemeSpecSchema.safeParse(s.theme).success).toBe(true);
    expect(s.dropped).toEqual([]);
    expect(s.keywords).toEqual(["都市", "夜", "悬疑"]);
  });

  it("非法取值回落默认并记录；低对比文字被修正", () => {
    const s = suggestionFromCandidate({ ...good, frame: "spiral", palette: { ...good.palette, ink: "#0c1322", primary: "blue" } });
    expect(s.dropped).toEqual(expect.arrayContaining(["frame", "palette.primary"]));
    expect(ThemeSpecSchema.safeParse(s.theme).success).toBe(true);
    expect(s.corrections.some((c) => c.reason === "contrast")).toBe(true);
  });

  it("名字里的尖括号被去掉；未知纹样包被丢弃", () => {
    const s = suggestionFromCandidate({ ...good, name: "<b>夜</b>", ornament: "nope", reason: "<script>x</script>" });
    expect(s.theme.name).not.toMatch(/[<>]/);
    expect(s.reason).not.toMatch(/[<>]/);
    expect(s.theme.ornament).toBeUndefined();
    expect(s.dropped).toContain("ornament");
  });

  it("至多 3 套，同名去重", () => {
    const out = AiThemeOutputSchema.parse({ candidates: [good, good, { ...good, name: "A" }, { ...good, name: "B" }, { ...good, name: "C" }] });
    expect(suggestionsFromOutput(out).map((s) => s.theme.name)).toEqual(["夜雨长街", "A", "B"]);
  });

  it("清单列出全部形状枚举", () => {
    const text = themeCatalogText();
    expect(text).toContain("swallowtail");
    expect(text).toContain("lantern");
  });
});
