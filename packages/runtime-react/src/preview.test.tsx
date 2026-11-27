import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getPreset, normalizeTheme } from "@actiwave/theme";
import { PlayerScreenPreview, type PlayerPreviewScreen } from "./preview";

const tang = normalizeTheme(getPreset("tang")!.theme);
const meta = { title: "上元夜", synopsis: "一夜灯火" } as Parameters<typeof PlayerScreenPreview>[0]["meta"];
const render = (screen: PlayerPreviewScreen, theme: typeof tang | null = tang, sample?: Parameters<typeof PlayerScreenPreview>[0]["sample"]) =>
  renderToStaticMarkup(<PlayerScreenPreview screen={screen} meta={meta} theme={theme} sample={sample} />);

describe("PlayerScreenPreview", () => {
  it("每一页都能渲染，且整块不可交互", () => {
    for (const screen of ["title", "game", "choices", "ending", "settings"] as const) {
      const html = render(screen);
      expect(html).toContain("inert");
      expect(html).toContain('aria-hidden="true"');
    }
  });

  it("用草稿片段替换示例文字，缺的仍用示例", () => {
    const html = render("game", tang, { narration: "雨落长安。", dialogue: [] });
    expect(html).toContain("雨落长安。");
    expect(html).toContain("信是我写的");
    const choices = render("choices", tang, { question: "开门吗？", options: ["开", "不开"] });
    expect(choices).toContain("开门吗？");
    expect(choices).toContain("不开");
    expect(choices).not.toContain("当众喝破");
  });

  it("三个以上选项时最后一个示范条件未满足", () => {
    const html = render("choices");
    expect(html).toContain("需满足条件");
    expect(html).toMatch(/disabled=""[^>]*>[^]*当众喝破/);
  });

  it("主题版式按就绪闸门解析：唐用主菜单与结局章，经典仍是现状版式", () => {
    expect(render("title")).toContain("灯楼夜话");
    expect(render("title", null)).not.toContain("灯楼夜话");
    expect(render("ending")).toContain("结局收藏");
    expect(render("ending", null)).not.toContain("结局收藏");
  });

  it("英文界面用英文示例", () => {
    const html = renderToStaticMarkup(<PlayerScreenPreview screen="choices" meta={meta} theme={tang} locale="en" />);
    expect(html).toContain("Follow quietly");
  });
});
