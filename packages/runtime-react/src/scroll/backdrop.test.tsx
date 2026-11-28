import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getPreset, normalizeTheme } from "@actiwave/theme";
import { ScrollThemeScope } from "./parts";
import { ScrollBackdrop } from "./view";

const tang = normalizeTheme(getPreset("tang")!.theme);
const render = (props: Parameters<typeof ScrollBackdrop>[0]) =>
  renderToStaticMarkup(
    <ScrollThemeScope theme={tang}>
      <ScrollBackdrop {...props} />
    </ScrollThemeScope>,
  );

describe("ScrollBackdrop 全景（ADR-061 补充九）", () => {
  it("有全景时铺全景、不画封面虚化与纹理", () => {
    const html = render({ coverUrl: "/cover.webp", panorama: "/api/files/packs/tang-palace/1/backdrop/landscape.webp" });
    expect(html).toContain("data-panorama");
    expect(html).toContain("landscape.webp");
    expect(html).not.toContain("cover.webp");
    expect(html).not.toContain("<svg");
  });

  it("没有全景时退回封面虚化", () => {
    const html = render({ coverUrl: "/cover.webp" });
    expect(html).not.toContain("data-panorama");
    expect(html).toContain("cover.webp");
  });
});
