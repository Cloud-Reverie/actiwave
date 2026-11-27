import { describe, expect, it } from "vitest";
import { AiThemeOutputSchema, fillSecondaryColors, suggestionFromCandidate, suggestionsFromOutput, themeCatalogText, type AiThemeCandidate } from "./ai";
import "./packs";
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

describe("AI 主题候选：播放器版式（A11）", () => {
  it("已实现的版式写进主题；未知或未实现的丢弃并记录", () => {
    const s = suggestionFromCandidate({ ...good, player: { title: "poster", choices: "grid", subtitle: "karaoke", ending: "seal" } });
    expect(s.theme.player).toEqual({ title: "poster", choices: "grid", ending: "seal" });
    expect(s.dropped).toEqual(["player.subtitle"]);
    expect(ThemeSpecSchema.safeParse(s.theme).success).toBe(true);
  });

  it("纹样包追加的名牌只有选了该纹样包才收", () => {
    expect(suggestionFromCandidate({ ...good, player: { button: "tang-cloud" } }).dropped).toEqual(["player.button"]);
    const tang = suggestionFromCandidate({ ...good, ornament: "tang-palace", player: { button: "tang-cloud" } });
    expect(tang.theme.player).toEqual({ button: "tang-cloud" });
  });

  it("不给 player 时主题里没有 player；清单列出可选版式", () => {
    expect(suggestionFromCandidate(good).theme).not.toHaveProperty("player");
    expect(themeCatalogText()).toMatch(/title panel \/ menu \/ poster/);
  });
});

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

  it("漏给 exit/idle 时 schema 仍通过，并由主色推导从属色(P-91)", () => {
    // 线上 MiniMax 实际返回形态:palette 只有四色
    const output = {
      candidates: [{ ...good, palette: { bg: "#061b24", ink: "#f2e1b7", primary: "#c99a48", accent: "#e8b13f" } }],
    };
    const parsed = AiThemeOutputSchema.safeParse(output);
    expect(parsed.success).toBe(true);
    const [s0] = suggestionsFromOutput(parsed.data!);
    expect(s0!.theme.palette.exit).not.toBe("#4f8fe8"); // 不回落凌波蓝
    expect(s0!.theme.palette.idle).not.toBe("#a7b8cd");
    expect(s0!.dropped).toEqual([]);
    expect(ThemeSpecSchema.safeParse(s0!.theme).success).toBe(true);
  });

  it("fillSecondaryColors 只补缺失项，主色不可用时不推导", () => {
    expect(fillSecondaryColors({ bg: "#000000", ink: "#ffffff", primary: "#336699", accent: "#ff9900", exit: "#123456", idle: "#654321" }).derived).toEqual([]);
    expect(fillSecondaryColors({ bg: "#000000", ink: "#ffffff", primary: "bad", accent: "#ff9900" }).derived).toEqual(["palette.idle"]);
  });
});
