import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BASE_PLAYER_KIT, derivePlayerTokens, getOrnament, getPreset, normalizeTheme, packAssetFiles, resolvePlayerSkin, type PlayerKit } from "@actiwave/theme";
import { LocaleContext, stringsFor } from "../i18n";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { Controls, type ControlsProps } from "./controls";
import { PlayerKitContext } from "./registry";

const noop = () => undefined;
const all: ControlsProps = { open: true, onOpenChange: noop, autoPlay: true, onToggleAuto: noop, muted: false, onToggleMute: noop, onGallery: noop, onCodex: noop, codexNew: true, onSettings: noop, onExit: noop };

function render(presetId: string, kit: Partial<PlayerKit>, props: Partial<ControlsProps> = {}, files?: Record<string, string>) {
  const theme = normalizeTheme(getPreset(presetId)!.theme);
  const tokens = derivePlayerTokens(theme);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor("zh")}>
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: theme.ornament, theme, ...(files ? { files } : {}) }}>
            <Controls {...all} {...props} />
          </SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
  );
}

describe("游戏内控件（ADR-067 player.controls）", () => {
  it("鹦鹉螺位图图标（ADR-072 补充）：素材齐了换位图、静音换带叉的喇叭；缺一张整组退回矢量", () => {
    const pack = getOrnament("nautilus")!;
    const files = Object.fromEntries(packAssetFiles(pack).map((r) => [r, `/f/${r}`]));
    const html = render("nautilus", { controls: "strip", button: "nautilus-plate" }, { muted: true }, files);
    for (const rel of ["icons/sound-off.webp", "icons/gallery-small.webp", "icons/codex-small.webp", "icons/settings.webp", "icons/close.webp"]) expect(html, rel).toContain(`/f/${rel}`);
    expect(html).not.toContain("/f/icons/sound.webp");
    const partial = { ...files };
    delete partial["icons/close.webp"];
    const fallback = render("nautilus", { controls: "strip", button: "nautilus-plate" }, {}, partial);
    expect(fallback).not.toContain("/f/icons/");
    expect(fallback).toContain("<svg");
    // 开关钮没有位图，和位图排在一起时用强调色；退回矢量时跟着大家用文字色
    const hl = derivePlayerTokens(normalizeTheme(getPreset("nautilus")!.theme)).hl;
    const toggleColor = (h: string) => h.slice(h.indexOf("data-controls-toggle")).match(/<span style="color:([^"]+)"/)?.[1];
    expect(toggleColor(html)).toBe(hl);
    expect(toggleColor(fallback)).toBeUndefined();
  });

  for (const controls of ["buttons", "strip"] as const) {
    it(`${controls}：展开时六个控件和开关钮都在、都有名字，不用 emoji 与符号字`, () => {
      const html = render("steampunk", { controls, button: "steam-plate" });
      expect(html).toContain(`data-controls="${controls}"`);
      expect(html.match(/<button/g)).toHaveLength(7);
      for (const label of ["自动播放：开（点击关闭）", "静音", "打开剧情回廊", "打开图鉴", "设置", "结束游戏", "收起操作栏"]) expect(html, label).toContain(`aria-label="${label}"`);
      expect(html).not.toMatch(/[🔊🔇✕]/u);
      expect(html).toContain('aria-label="有新内容"');
    });

    it(`${controls}：没给回调的控件不出现`, () => {
      const html = render("steampunk", { controls }, { onGallery: undefined, onCodex: undefined, onSettings: undefined, onExit: undefined });
      expect(html.match(/<button/g)).toHaveLength(3);
    });

    it(`${controls}：收起时只有一个开关钮，图鉴有新内容时角标挂在它上面（ADR-100）`, () => {
      const html = render("steampunk", { controls, button: "steam-plate" }, { open: false });
      expect(html).toContain(`data-controls="${controls}"`);
      expect(html.match(/<button/g)).toHaveLength(1);
      expect(html).toContain('aria-label="展开操作栏"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain('aria-label="有新内容"');
      expect(render("steampunk", { controls }, { open: false, codexNew: false })).not.toContain('aria-label="有新内容"');
      expect(render("steampunk", { controls }, { open: false, onCodex: undefined })).not.toContain('aria-label="有新内容"');
    });
  }

  it("strip：整组只有一块底板，里面的控件不各画底", () => {
    const html = render("steampunk", { controls: "strip", button: "rounded" });
    // 六个控件和开关钮都是透明底，底板色（配色推导的 plate）只出现在外面那一条上
    expect(html.match(/<button[^>]*background:none/g)).toHaveLength(7);
    const plate = makePlayerStyles(derivePlayerTokens(normalizeTheme(getPreset("steampunk")!.theme))).iconBtn!.background as string;
    expect(html.split(`background:${plate}`)).toHaveLength(2);
  });

  it("深海预设的套装解析出 strip，没有主题或没声明的包保持现状 buttons", () => {
    expect(resolvePlayerSkin(normalizeTheme(getPreset("deepsea")!.theme)).kit.controls).toBe("strip");
    expect(resolvePlayerSkin(normalizeTheme(getPreset("tang")!.theme)).kit.controls).toBe("buttons");
    expect(resolvePlayerSkin(null).kit.controls).toBe("buttons");
  });
});
