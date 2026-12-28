import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { codexMatcher, type PlayEntity } from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, getPreset, normalizeTheme, type PlayerKit } from "@actiwave/theme";
import type { ReactNode } from "react";
import { LAB_CODEX_LABELS, labBundle } from "../../lab/fixture";
import { LocaleContext, stringsFor, withCodexLabels } from "../i18n";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { CodexAnnouncer, CodexLiveContext, CodexPeek, HighlightText } from "./codex-live";
import { PlayerKitContext } from "./registry";
import { Subtitle } from "./subtitle";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
const bundle = labBundle({ codex: "live" });
const entity = (id: string) => bundle.codex.find((e) => e.id === id)! as PlayEntity;
const live = { match: codexMatcher(bundle.codex), open: noop };

function render(node: ReactNode, kit: Partial<PlayerKit> = {}, withCodex = true) {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ...kit }}>
        <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>
          <CodexLiveContext.Provider value={withCodex ? live : null}>{node}</CodexLiveContext.Provider>
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>,
  );
}

const beat = (narration: string, dialogue: { speaker: string; text: string }[] = []) => (
  <Subtitle cmd={{ type: "RENDER_BEAT", shot: "s1", beatIndex: 0, narration, dialogue, sprites: [], transition: "fade" }} line={0} />
);

describe("文字高亮（ADR-063 C2b）", () => {
  it("名字、别称都高亮成可点的按钮，最长匹配优先", () => {
    const html = render(<HighlightText text="上元夜，林大人在宫门外等苏绾。" />);
    expect(html).toContain('data-codex-mark="lantern"');
    expect(html).toContain('data-codex-mark="lin"');
    expect(html).toContain('data-codex-mark="palace"');
    expect(html).toContain('data-codex-mark="su"');
    expect(html).toContain(">林大人</button>");
  });

  it("没有图鉴（改版前的包）：字幕原样输出，与不包高亮时一致", () => {
    const narration = "宫门前灯火通明，上元夜守卫换岗。";
    const dialogue = [{ speaker: "苏绾", text: "林照会来的。" }];
    const plain = render(beat(narration, dialogue), {}, false);
    expect(plain).not.toContain("<button");
    expect(plain).toContain(narration);
    expect(plain).toContain("林照会来的。");
    expect(render(beat(narration, dialogue))).toContain('data-codex-mark="lin"');
  });

  it("说话人标签不高亮", () => {
    const html = render(beat("", [{ speaker: "苏绾", text: "嗯。" }]));
    expect(html).not.toContain('data-codex-mark="su"');
  });
});

describe("出场卡与收录提示", () => {
  it("出场卡：头衔、名牌、一句介绍；队列只显示第一张", () => {
    const html = render(<CodexAnnouncer intros={[{ key: "1", entity: entity("su") }, { key: "2", entity: entity("lin") }]} toasts={[]} halted={false} onIntroDone={noop} onToastDone={noop} />, { button: "tang-cloud", panel: "scroll" });
    expect(html).toContain('data-codex-intro="su"');
    expect(html).toContain("尚书府千金");
    expect(html).toContain("写信的人。她知道灯楼上等着的是谁。");
    expect(html).not.toContain("林照");
  });

  it("人名题卡（C6）：同一张出场卡，头衔换成这一刻的", () => {
    const html = render(<CodexAnnouncer intros={[{ key: "1", entity: entity("su"), title: "新任女官" }]} toasts={[]} halted={false} onIntroDone={noop} onToastDone={noop} />);
    expect(html).toContain("新任女官");
    expect(html).not.toContain("尚书府千金");
    expect(html).toContain("苏绾");
  });

  it("物品提示「已出现」带小图；词条提示「词条 上元 已收录」带新内容角标", () => {
    const item = render(<CodexAnnouncer intros={[]} toasts={[{ kind: "appear", entity: entity("token") }]} halted={false} onIntroDone={noop} onToastDone={noop} />);
    expect(item).toMatch(/金吾卫腰牌<\/span> 已出现/);
    expect(item).toContain("<img");
    const term = render(<CodexAnnouncer intros={[]} toasts={[{ kind: "collect", entity: entity("lantern") }]} halted={false} onIntroDone={noop} onToastDone={noop} />);
    expect(term).toMatch(/词条 <span[^>]*>上元<\/span> 已收录/);
    expect(term).toContain('aria-label="有新内容"');
  });

  it("作品改了词条分类名（C3）：提示写「典故 上元 已收录」", () => {
    const html = render(
      <LocaleContext.Provider value={withCodexLabels(stringsFor("zh"), LAB_CODEX_LABELS)}>
        <CodexAnnouncer intros={[]} toasts={[{ kind: "collect", entity: entity("lantern") }]} halted={false} onIntroDone={noop} onToastDone={noop} />
      </LocaleContext.Provider>,
    );
    expect(html).toMatch(/典故 <span[^>]*>上元<\/span> 已收录/);
  });

  it("图鉴小卡：名字、头衔、一句介绍与「在图鉴中查看」", () => {
    const html = render(<CodexPeek entity={entity("lin")} onClose={noop} onOpenCodex={noop} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain("金吾卫中郎将");
    expect(html).toContain("奉命巡夜，却收到一封没有署名的信。");
    expect(html).toContain("在图鉴中查看");
  });
});
