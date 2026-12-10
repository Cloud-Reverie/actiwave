import { describe, expect, it } from "vitest";
import { getPreset, derivePlayerTokens, normalizeTheme } from "@actiwave/theme";
import { compactOverrides, makePlayerStyles, SYSTEM_STYLES } from "./index";
import { scriptLang, track, TRACKING_CSS, withLocaleTracking } from "./tracking";

describe("字距按文字的语言走（P-126）", () => {
  it("track：数字按 px、带单位的值都乘上 --aw-track；0、关键字与已换过的值原样", () => {
    expect(track(4)).toBe("calc(4px * var(--aw-track, 1))");
    expect(track("0.3em")).toBe("calc(0.3em * var(--aw-track, 1))");
    expect(track(0)).toBe(0);
    expect(track("inherit")).toBe("inherit");
    expect(track(track("2px"))).toBe(track("2px"));
  });

  it("withLocaleTracking：与字距等值的 textIndent 一起换，其余 textIndent 不动", () => {
    const out = withLocaleTracking({ a: { letterSpacing: "0.3em", textIndent: "0.3em" }, b: { letterSpacing: 2, textIndent: 6 }, c: { color: "red" } });
    expect(out.a).toEqual({ letterSpacing: "calc(0.3em * var(--aw-track, 1))", textIndent: "calc(0.3em * var(--aw-track, 1))" });
    expect(out.b!.textIndent).toBe(6);
    expect(out.c).toEqual({ color: "red" });
  });

  it("整张样式表（含紧凑覆盖与系统层）里没有写死的字距", () => {
    const sheets = [makePlayerStyles(derivePlayerTokens(normalizeTheme(getPreset("nautilus")!.theme))), compactOverrides, SYSTEM_STYLES];
    for (const sheet of sheets) {
      for (const [key, style] of Object.entries(sheet)) {
        const v = style.letterSpacing;
        if (v === undefined || v === 0 || v === "inherit") continue;
        expect(String(v), key).toContain("var(--aw-track, 1)");
      }
    }
  });

  it("规则：中日韩保持原字距，其他语言收窄；只在播放器根节点之内生效", () => {
    expect(TRACKING_CSS).toContain('[data-aw-root] [lang|="zh"]');
    expect(TRACKING_CSS).toMatch(/\[data-aw-root\]\[lang\],\[data-aw-root\] \[lang\]\{--aw-track:0\.2\}/);
  });

  it("scriptLang：按文字本身判断作品内容的语言", () => {
    expect(scriptLang("灯下来信")).toBe("zh");
    expect(scriptLang("ことば")).toBe("ja");
    expect(scriptLang("이야기")).toBe("ko");
    expect(scriptLang("Story Gallery")).toBeUndefined();
    expect(scriptLang(undefined)).toBeUndefined();
  });
});
