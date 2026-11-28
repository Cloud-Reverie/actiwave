import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PlayEntity } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme, type PlayerKit } from "@actiwave/theme";
import type { ReactNode } from "react";
import { labBundle } from "../../lab/fixture";
import { LocaleContext, stringsFor } from "../i18n";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { PlayerKitContext } from "./registry";
import { IdentityScreen, identityOf } from "./select";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
const bundle = labBundle({ codex: "live" });
const su = bundle.codex.find((e) => e.id === "su")! as PlayEntity;

function render(node: ReactNode, kit: Partial<PlayerKit> = {}, locale: "zh" | "en" = "zh") {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <LocaleContext.Provider value={stringsFor(locale)}>
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>{node}</SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>
    </LocaleContext.Provider>,
  );
}

describe("身份题卡（ADR-063 C6）", () => {
  it("主角的图鉴资料写了头衔或一句介绍才出现；不是人物、没有资料时直接开始", () => {
    expect(identityOf(su)?.id).toBe("su");
    expect(identityOf({ ...su, player: { visible: true, announce: true, intro: "只写了介绍" } })?.id).toBe("su");
    expect(identityOf({ ...su, player: { visible: true, announce: true } })).toBeNull();
    expect(identityOf({ ...su, player: undefined })).toBeNull();
    expect(identityOf({ ...su, type: "item" })).toBeNull();
    expect(identityOf(undefined)).toBeNull();
  });

  it("名字、头衔、一句介绍、选角卡立绘与「领取身份」；名牌随按钮外形", () => {
    const html = render(<IdentityScreen entity={su} portraitUrl="/lab/su-card.png" onClaim={noop} />, { button: "tang-cloud" });
    expect(html).toContain('data-identity="su"');
    expect(html).toContain("你的身份");
    expect(html).toContain("尚书府千金");
    expect(html).toContain("苏绾");
    expect(html).toContain("写信的人。她知道灯楼上等着的是谁。");
    expect(html).toContain('src="/lab/su-card.png"');
    expect(html).toContain("领取身份");
    expect(render(<IdentityScreen entity={su} onClaim={noop} />, {}, "en")).toContain("Take this role");
  });
});
