import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import {
  checkpointFor,
  deserialize,
  emptyProgress,
  newGame,
  recordProgress,
  serialize,
  transition,
  type EngineEvent,
  type EngineState,
  type PlayProgress,
} from "@actiwave/runtime-core";
import { BASE_PLAYER_KIT, derivePlayerTokens, endingToneVars, getPreset, normalizeTheme } from "@actiwave/theme";
import { labBundle } from "../../lab/fixture";
import { endingsOf } from "../exploration";
import { makePlayerStyles } from "../styles";
import { SkinContext, StylesContext } from "../styles-context";
import { EchoPanel, echoBarWidth } from "./echoes";
import { EndScreen, type EndScreenProps } from "./end";
import { PlayerKitContext } from "./registry";

const tang = normalizeTheme(getPreset("tang")!.theme);
const noop = () => undefined;
const cmd: EndScreenProps["cmd"] = { type: "END", endingShot: "endA", title: "灯火可亲" };

function render(props: Partial<EndScreenProps>, ending = "seal") {
  const tokens = derivePlayerTokens(tang);
  return renderToStaticMarkup(
    <StylesContext.Provider value={makePlayerStyles(tokens)}>
      <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ending, button: "tang-cloud" }}>
        <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>
          <EndScreen cmd={cmd} onRestart={noop} {...props} />
        </SkinContext.Provider>
      </PlayerKitContext.Provider>
    </StylesContext.Provider>,
  );
}

const two = [
  { shot: "endA", title: "灯火可亲", reached: false },
  { shot: "endB", title: "各自天涯", reached: true },
];

describe("结局页 seal（A7）", () => {
  it("多结局：序号、已达成数（含本次）、说明、收藏栏、四个操作", () => {
    const html = render({ endings: two, summary: "你留在了灯楼上。", onGallery: noop, onExit: noop, onReplayChoice: noop });
    expect(html).toContain("结局之一");
    expect(html).toContain("已达成 2 / 2");
    expect(html).toContain("你留在了灯楼上。");
    expect(html).toContain("结局之一，本次达成");
    expect(html).toContain("结局之二，已达成");
    expect(html.match(/<button/g)).toHaveLength(4);
    expect(html).toContain("从关键选择重来");
  });

  it("收藏栏画主题的结局章：达成的照常画，没达成的画成未解锁（问号），本次达成单独标出", () => {
    const three = [...two, { shot: "endC", title: "灯灭", reached: false }];
    const html = render({ endings: three });
    expect(html.match(/data-ending-state="now"/g)).toHaveLength(1);
    expect(html.match(/data-ending-state="reached"/g)).toHaveLength(1);
    expect(html.match(/data-ending-state="locked"/g)).toHaveLength(1);
    // 没达成的那一格：结局章里是问号，不剧透名字
    const locked = /data-ending-state="locked"[\s\S]*?<\/div>/.exec(html)![0];
    expect(locked).toContain("？");
    expect(html).not.toContain("灯灭");
    expect(html).toContain("结局之三，未达成");
  });

  it("空状态：只有一个结局时不显示序号、已达成数与收藏栏", () => {
    const html = render({ endings: [two[0]!] });
    expect(html).not.toContain("已达成");
    expect(html).not.toContain("结局收藏");
    expect(html).toContain("— 结局 —");
  });

  it("空状态：没有说明不留段落；没有回放点不显示「从关键选择重来」", () => {
    const html = render({ endings: two });
    expect(html).not.toContain("从关键选择重来");
    expect(html.match(/<p[ >]/g)).toHaveLength(1); // 只有序号行
  });

  it("classic（现状）不受影响", () => {
    const html = render({ endings: two, summary: "说明", onReplayChoice: noop }, "classic");
    expect(html).not.toContain("说明");
    expect(html).not.toContain("从关键选择重来");
  });
});

describe("结局信息（ADR-063）", () => {
  const hint = "若当时留在灯楼上，或许会看到不一样的灯火。";

  it("还有没达成的结局：显示提示；去关键选择处替代从关键选择重来", () => {
    const html = render({ endings: [two[0]!, { ...two[1]!, reached: false }], hint, onKeyChoice: noop, onReplayChoice: noop });
    expect(html).toContain("结局提示");
    expect(html).toContain(hint);
    expect(html).toContain("去关键选择处");
    expect(html).not.toContain("从关键选择重来");
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("有提示、玩家没走到过关键选择那一幕：只显示文字，退回从关键选择重来", () => {
    const html = render({ endings: [two[0]!, { ...two[1]!, reached: false }], hint, onReplayChoice: noop });
    expect(html).toContain(hint);
    expect(html).not.toContain("去关键选择处");
    expect(html).toContain("从关键选择重来");
  });

  it("结局都达成了、或只有一个结局：不显示提示", () => {
    expect(render({ endings: two, hint })).not.toContain(hint);
    expect(render({ endings: [two[0]!], hint })).not.toContain(hint);
  });

  it("没写提示：不留段落", () => {
    const html = render({ endings: [two[0]!, { ...two[1]!, reached: false }] });
    expect(html).not.toContain("data-ending-hint");
  });

  it("基调：坏结局给结局章换色，好结局与不设用主题原色", () => {
    const bad = endingToneVars(tang, "bad")["--sc-accent"]!;
    expect(render({ endings: two, tone: "bad" })).toContain(`--sc-accent:${bad}`);
    expect(render({ endings: two, tone: "good" })).toBe(render({ endings: two }));
  });

  it("classic 版式也显示提示与去关键选择处，基调染在标签上（ADR-063 补充一）", () => {
    const html = render({ endings: [two[0]!, { ...two[1]!, reached: false }], hint, onKeyChoice: noop, tone: "bad" }, "classic");
    expect(html).toContain(hint);
    expect(html).toContain("去关键选择处");
    expect(html).toContain('data-tone="bad"');
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("classic 版式没有结局信息时与改版前一致：不显示从关键选择重来", () => {
    const html = render({ endings: two, onReplayChoice: noop }, "classic");
    expect(html).not.toContain("从关键选择重来");
    expect(html).not.toContain("data-ending-hint");
    expect(html).not.toContain("data-tone=\"");
  });
});

describe("从关键选择重来：走现有回放点路径", () => {
  it("走到结局后，选择所在幕的回放点仍可用，恢复到该幕第一拍、进度不丢", () => {
    const bundle = labBundle();
    let progress: PlayProgress = emptyProgress();
    let step = newGame(bundle);
    progress = recordProgress(progress, null, { type: "START" }, step.state, bundle);
    let choiceShot: string | null = null;
    const send = (event: EngineEvent) => {
      const before: EngineState = step.state;
      step = transition(before, event, bundle);
      progress = recordProgress(progress, before, event, step.state, bundle);
      if (event.type === "SELECT_OPTION") choiceShot = before.position!.shot;
    };
    for (let i = 0; i < 10 && step.state.phase === "beat"; i++) send({ type: "ADVANCE" });
    expect(step.state.phase).toBe("choices");
    send({ type: "SELECT_OPTION", optionId: "optA" });
    for (let i = 0; i < 10 && step.state.phase !== "ended"; i++) send({ type: "ADVANCE" });
    expect(step.state.phase).toBe("ended");
    expect(choiceShot).toBe("s1");

    const cp = checkpointFor(progress, bundle, choiceShot!);
    expect(cp?.position).toEqual({ shot: "s1", beatIndex: 0 });
    const restored = deserialize(serialize(cp!), bundle);
    expect(restored?.commands.at(-1)).toMatchObject({ type: "RENDER_BEAT", shot: "s1", beatIndex: 0 });
    expect(endingsOf(bundle, progress).find((e) => e.shot === "endA")?.reached).toBe(true);
  });
});

describe("聆听回响（ADR-063 C7）", () => {
  const echoes = [
    { speaker: "su", name: "苏绾", portraitUrl: "/p/su.png", text: "那封信是我写的。", voice: { url: "/v/su.mp3", ms: 2300 } },
    { speaker: "lin", name: "林照", text: "我一直都知道。" },
  ];
  const withKit = (node: ReactNode) => {
    const tokens = derivePlayerTokens(tang);
    return renderToStaticMarkup(
      <StylesContext.Provider value={makePlayerStyles(tokens)}>
        <PlayerKitContext.Provider value={{ ...BASE_PLAYER_KIT, ending: "seal", button: "tang-cloud" }}>
          <SkinContext.Provider value={{ tokens, ornament: tang.ornament, theme: tang }}>{node}</SkinContext.Provider>
        </PlayerKitContext.Provider>
      </StylesContext.Provider>,
    );
  };

  it("有回响时两种版式都多一个「聆听回响」；没有回响时不显示", () => {
    for (const layout of ["seal", "classic"]) {
      expect(render({ echoes }, layout)).toContain("聆听回响");
      expect(render({ echoes: [] }, layout)).not.toContain("聆听回响");
      expect(render({}, layout)).not.toContain("data-echoes");
    }
  });

  it("面板：头像、名字、语音条（时长随秒数变长）与台词；没配音的只显示文字，没头像用名字首字", () => {
    const html = withKit(<EchoPanel echoes={echoes} onClose={noop} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-label="回响"');
    expect(html).toContain('src="/p/su.png"');
    expect(html).toContain("那封信是我写的。");
    expect(html).toContain("我一直都知道。");
    expect(html).toContain('aria-label="播放苏绾的语音"');
    expect(html).toContain("2″");
    expect(html.match(/data-echo-voice/g)).toHaveLength(1);
    expect(html).toMatch(/<span aria-hidden="true"[^>]*>林<\/span>/);
    expect(echoBarWidth(0)).toBe(96);
    expect(echoBarWidth(2300)).toBeLessThan(echoBarWidth(9000));
    expect(echoBarWidth(60_000)).toBe(220);
  });
});
