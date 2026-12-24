import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getPreset, normalizeTheme } from "@actiwave/theme";
import type { RouteCommand } from "@actiwave/runtime-core";
import { PlayerScreenPreview, RoutePagePreview, type PlayerPreviewScreen } from "./preview";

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

describe("RoutePagePreview（选路页样式的预览）", () => {
  const cmd: RouteCommand = {
    type: "SHOW_ROUTE",
    storylineId: "main",
    map: { pictureUrl: "/map.webp" },
    stops: [
      { chapter: "forest", state: "open", title: "海底森林", spot: { x: 0.25, y: 0.5 } },
      { chapter: "wreck", state: "open", title: "沉船", spot: { x: 0.75, y: 0.5 } },
    ],
    walked: [],
  };
  const page = (props: Partial<Parameters<typeof RoutePagePreview>[0]> = {}) => renderToStaticMarkup(<RoutePagePreview cmd={cmd} {...props} />);

  it("摆地点时画出每一条线，走过的样子另画；把手拿到底图在预览里的位置", () => {
    const seen: number[] = [];
    const html = page({
      links: [{ from: "forest", to: "wreck", walked: true }, { from: "wreck", to: "pole" }],
      children: (plane) => {
        seen.push(plane.width);
        return <i data-over="" />;
      },
    });
    expect(html).toContain('data-route-look="map"');
    expect(html.match(/data-chart-line="walked"/g)).toHaveLength(1);
    expect(html).not.toContain('data-chart-line="open"');
    expect(html).toContain("data-over");
    expect(seen).toEqual([1280 * 0.4]);
  });

  it("没有底图时玩家看到的是卡片，把手也不画", () => {
    const html = page({ cmd: { ...cmd, map: {} }, children: () => <i data-over="" /> });
    expect(html).not.toContain('data-route-look="map"');
    expect(html).not.toContain("data-over");
    expect(html).toContain("海底森林");
  });

  it("试一下时可以点，平时点不到；手机横屏按 844 × 390 排", () => {
    expect(page()).toContain("inert");
    expect(page({ live: true })).not.toContain("inert");
    expect(page({ device: "phone" })).toContain("aspect-ratio:844 / 390");
  });

  it("样式里的 vw / vh 按预览的画面算，不跟浏览器窗口走", () => {
    expect(page({ cmd: { ...cmd, map: undefined } })).not.toMatch(/\d(vw|vh)\b/);
  });
});
