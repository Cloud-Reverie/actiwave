import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CLASSIC_PLAYER, derivePlayerTokens, getPreset, normalizeTheme } from "@actiwave/theme";
import { ScrollThemeScope } from "./parts";
import { ScrollBackdrop } from "./view";
import { PageBackdrop } from "../screens/page-backdrop";
import { SkinContext } from "../styles-context";

const deepsea = normalizeTheme(getPreset("deepsea")!.theme);
const tang = normalizeTheme(getPreset("tang")!.theme);
/** 基础预设：不带纹样包 */
const plain = normalizeTheme(getPreset("gilt")!.theme);
const backdrop = (theme: typeof deepsea, props: Parameters<typeof ScrollBackdrop>[0] = {}) =>
  renderToStaticMarkup(
    <ScrollThemeScope theme={theme}>
      <ScrollBackdrop {...props} />
    </ScrollThemeScope>,
  );
const page = (theme: typeof deepsea | null) =>
  renderToStaticMarkup(
    <SkinContext.Provider value={{ tokens: theme ? derivePlayerTokens(theme) : CLASSIC_PLAYER, ornament: theme?.ornament, theme }}>
      <PageBackdrop />
    </SkinContext.Provider>,
  );
const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("主题背景（ADR-068）：各页按层组合", () => {
  it("剧情分支画布（缺省 canvas）：远景、光、暗角，不加边饰、四角与浮动", () => {
    const html = backdrop(deepsea);
    expect(html).toContain('data-stage="canvas"');
    for (const layer of ["data-stage-far", "data-stage-light", "data-stage-vignette"]) expect(html, layer).toContain(layer);
    for (const layer of ["data-stage-edge", "data-stage-corner", "data-stage-float"]) expect(html, layer).not.toContain(layer);
    // 画布上远景减淡，节点卡片是主角
    expect(html).toMatch(/data-stage-far[^>]*>.*?<g opacity="0\.6"/);
  });

  it("剧情回廊（gallery）：多了浮动，仍不加边饰与四角；有全景位图时远景与光都让给位图", () => {
    const html = backdrop(deepsea, { stage: "gallery" });
    expect(html).toContain("data-stage-float");
    expect(html).not.toContain("data-stage-corner");
    const withPanorama = backdrop(tang, { stage: "gallery", panorama: "/p.webp" });
    expect(withPanorama).not.toContain("data-stage-far");
    expect(withPanorama).not.toContain("data-stage-light");
    expect(withPanorama).toContain("data-stage-vignette");
  });

  it("层序：光 → 远景 → 底纹 → 暗角，纹理里的近景剪影压在远景前面", () => {
    const html = page(tang);
    const at = (needle: string) => html.indexOf(needle);
    expect(at("data-stage-light")).toBeGreaterThan(-1);
    expect(at("data-stage-light")).toBeLessThan(at("data-stage-far"));
    // 唐的预设底纹是宫阙剪影（scene）：在远景之后、暗角之前
    const texture = html.indexOf('viewBox="0 0 1200 700"', at("data-stage-far") + 1);
    expect(texture).toBeGreaterThan(at("data-stage-far"));
    expect(texture).toBeLessThan(at("data-stage-vignette"));
    // 唐的月亮是光源本体，和光晕画在同一层
    expect(html).toMatch(/data-stage-light.*data-stage-disc/);
  });

  it("选角、结算、结局页（PageBackdrop）：底纹加全部几层，四角各一、边饰上下各一，垫在内容下面", () => {
    const html = page(deepsea);
    expect(html).toContain('data-stage="page"');
    expect(html).toContain("data-page-backdrop");
    expect(count(html, "data-stage-corner=")).toBe(4);
    expect(count(html, "data-stage-edge=")).toBe(2);
    expect(html).toContain("data-stage-float");
    expect(html).toContain("z-index:-1");
    // 底纹是预设的海雪（平铺图案）
    expect(html).toContain("<pattern");
  });

  it("纹样包没有主题背景、或没有主题时照旧：长卷背景不加层，页面不垫背景", () => {
    const html = backdrop(plain);
    expect(html).not.toContain("data-stage");
    expect(page(plain)).toBe("");
    expect(page(null)).toBe("");
  });
});
