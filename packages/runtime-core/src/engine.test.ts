import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { BundleBeat as Beat } from "./engine";
import {
  deserialize,
  evalCondition,
  newGame,
  peekNextBeat,
  serialize,
  transition,
  ENGINE_VERSION,
  normalizeCodexLabels,
  normalizeGallery,
  type EngineState,
  type PlayBundle,
} from "./engine";

const beat = (id: string, description: string): Beat => ({
  id,
  durationMs: 2000,
  description,
  shotSize: "中景",
  cameraMove: "固定",
  lighting: "",
  dialogue: [],
  sfx: "",
});

/** 单线 bundle:start→s1(选择卡锚中拍)→[hp≥50→endA | 兜底→s2→endB];实体变量 gu.trust */
function singleLineBundle(): PlayBundle {
  return {
    schemaVersion: 1,
    meta: { title: "雾巷", synopsis: "测试剧本" },
    variables: [
      { key: "hp", type: "number", initial: 100, min: 0, max: 100 },
      { key: "trust", entity: "gu", type: "number", initial: 0 },
    ],
    codex: [
      { id: "shen", name: "沈砚", type: "character", portraitUrl: "/img/shen.png", fullFrontUrl: "/img/shen_full.png" },
      { id: "gu", name: "顾晚秋", type: "character", portraitUrl: "/img/gu.png" },
      { id: "alley", name: "雾巷", type: "scene", portraitUrl: "/img/alley.png" },
    ],
    storylines: [
      {
        id: "main",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_s1", kind: "shot", shot: "s1" },
            { id: "n_s2", kind: "shot", shot: "s2" },
            { id: "n_endA", kind: "ending", shot: "endA" },
            { id: "n_endB", kind: "ending", shot: "endB" },
          ],
          edges: [
            { from: "n_start", to: "n_s1" },
            { from: "n_s1", to: "n_endA", guard: { var: "hp", op: "gte", value: 50 } },
            { from: "n_s1", to: "n_s2", label: "兜底" },
            { from: "n_s2", to: "n_endB" },
          ],
        },
      },
    ],
    shots: {
      s1: {
        id: "s1",
        title: "开场",
        beats: [
          beat("bt1", "@雾巷 深夜。@沈砚 走进巷口"),
          { ...beat("bt2", "@沈砚 停下脚步。"), videoUrl: "/vid/bt2.mp4" },
          beat("bt3", "脚步声逼近。"),
        ],
        choices: [
          {
            id: "ch1",
            anchorBeat: "bt2",
            narration: "怎么办?",
            options: [
              { id: "optA", label: "深入查案", effects: [{ key: "hp", op: "add", value: -200 }, { key: "trust", entity: "gu", op: "add", value: 2 }], goto: "s2" },
              { id: "optB", label: "谨慎撤退", effects: [{ key: "hp", op: "add", value: -5 }] },
            ],
          },
        ],
        effects: [],
      },
      s2: { id: "s2", beats: [beat("bt4", "@沈砚 潜入密室。")], choices: [], effects: [] },
      endA: { id: "endA", title: "真相大白", beats: [beat("btA", "晨光。")], choices: [], effects: [] },
      endB: { id: "endB", title: "遗憾离场", beats: [beat("btB", "入雾。")], choices: [], effects: [] },
    },
  };
}

/** 双线 bundle:选角卡 + 镜象共享镜 s_open(两线播同一份数据) */
function twoLineBundle(): PlayBundle {
  const b = singleLineBundle();
  return {
    ...b,
    selection: {
      prompt: "选择你的视角",
      candidates: [
        { storylineId: "line_shen", character: "shen", name: "沈砚", portraitUrl: "/img/shen_full.png", intro: "侦探" },
        { storylineId: "line_gu", character: "gu", name: "顾晚秋", portraitUrl: "/img/gu.png", intro: "歌女" },
      ],
    },
    storylines: [
      {
        id: "line_shen",
        graph: {
          nodes: [
            { id: "st", kind: "start" },
            { id: "n_open", kind: "shot", shot: "s_open" },
            { id: "n_a", kind: "ending", shot: "endA" },
          ],
          edges: [
            { from: "st", to: "n_open" },
            { from: "n_open", to: "n_a" },
          ],
        },
      },
      {
        id: "line_gu",
        graph: {
          nodes: [
            { id: "st", kind: "start" },
            { id: "n_open", kind: "shot", shot: "s_open" },
            { id: "n_b", kind: "ending", shot: "endB" },
          ],
          edges: [
            { from: "st", to: "n_open" },
            { from: "n_open", to: "n_b" },
          ],
        },
      },
    ],
    shots: {
      ...b.shots,
      s_open: { id: "s_open", title: "序", beats: [beat("bt_open", "@雾巷 雨夜。")], choices: [], effects: [] },
    },
  };
}

/** 走到指定 phase 的便利函数 */
function drive(bundle: PlayBundle, events: Parameters<typeof transition>[1][], start?: EngineState): ReturnType<typeof transition> {
  let cur = start ?? newGame(bundle).state;
  let out = { state: cur, commands: [] as ReturnType<typeof newGame>["commands"] };
  for (const e of events) {
    out = transition(out.state, e, bundle);
  }
  return out;
}

describe("evalCondition(条件树求值)", () => {
  const vars = { "$global.hp": 42, "gu.trust": 3 };
  it("组合节点 all/any/not 递归", () => {
    expect(evalCondition({ all: [{ var: "hp", op: "gte", value: 40 }, { any: [{ var: "hp", op: "lt", value: 50 }] }] }, vars)).toBe(true);
    expect(evalCondition({ not: { var: "hp", op: "eq", value: 42 } }, vars)).toBe(false);
    expect(evalCondition({ any: [{ var: "hp", op: "eq", value: 1 }, { var: "hp", op: "eq", value: 42 }] }, vars)).toBe(true);
  });
  it("实体变量经复合键寻址;未声明变量恒 false", () => {
    expect(evalCondition({ var: "trust", entity: "gu", op: "gte", value: 2 }, vars)).toBe(true);
    expect(evalCondition({ var: "trust", op: "gte", value: 2 }, vars)).toBe(false); // 全局无 trust
    expect(evalCondition({ var: "mana", op: "eq", value: 1 }, vars)).toBe(false);
  });
  it("ne / 布尔 eq", () => {
    expect(evalCondition({ var: "hp", op: "ne", value: 0 }, vars)).toBe(true);
    expect(evalCondition({ var: "hp", op: "eq", value: "42" }, vars)).toBe(false); // 类型严格
  });
});

describe("newGame / 拍推进 / 呈现推导", () => {
  it("单线开始:直接 RENDER_BEAT 第 0 拍;@场景→背景,@人物→立绘(全身正面优先)", () => {
    const b = singleLineBundle();
    const { state, commands } = newGame(b);
    expect(state.phase).toBe("beat");
    expect(state.position).toEqual({ shot: "s1", beatIndex: 0 });
    expect(state.vars).toEqual({ "$global.hp": 100, "gu.trust": 0 });
    const cmd = commands[0]!;
    expect(cmd.type).toBe("RENDER_BEAT");
    if (cmd.type !== "RENDER_BEAT") return;
    expect(cmd.bgUrl).toBe("/img/alley.png");
    expect(cmd.sprites).toEqual([{ entityId: "shen", name: "沈砚", url: "/img/shen_full.png" }]);
    expect(cmd.narration).toContain("雾巷");
  });

  it("入场过渡:缺省归一为 fade,拍上设置的 cut/black 原样带出", () => {
    const b = singleLineBundle();
    const first = newGame(b).commands[0]!;
    if (first.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(first.transition).toBe("fade");
    b.shots.s1!.beats[1] = { ...b.shots.s1!.beats[1]!, transition: "black" };
    const next = drive(b, [{ type: "ADVANCE" }]).commands[0]!;
    if (next.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(next.transition).toBe("black");
  });

  it("背景沿用:后续拍无 @场景 → bgUrl 沿用上一拍", () => {
    const b = singleLineBundle();
    const out = drive(b, [{ type: "ADVANCE" }]);
    const cmd = out.commands[0]!;
    expect(cmd.type).toBe("RENDER_BEAT");
    if (cmd.type === "RENDER_BEAT") expect(cmd.bgUrl).toBe("/img/alley.png");
    expect(out.state.bgUrl).toBe("/img/alley.png");
  });

  it("换场:本拍 @ 了新场景 → 背景切换,不再沿用上一场景(F1)", () => {
    const b = singleLineBundle();
    b.codex.push({ id: "room", name: "密室", type: "scene", portraitUrl: "/img/room.png" });
    b.shots.s2!.beats = [beat("bt4", "@密室 里一片漆黑。@沈砚 潜入。")];
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }, { type: "SELECT_OPTION", optionId: "optA" }]);
    const cmd = out.commands[0]!;
    if (cmd.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(cmd.shot).toBe("s2");
    expect(cmd.bgUrl).toBe("/img/room.png");
    expect(out.state.bgUrl).toBe("/img/room.png");
  });

  it("旁白:纯图文无对白拍显示去掉 @ 的描述;slug 引用换成名字(F2)", () => {
    const b = singleLineBundle();
    b.shots.s1!.beats[0] = beat("bt1", "@alley 深夜。@沈砚 走进巷口");
    const cmd = newGame(b).commands[0]!;
    if (cmd.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(cmd.narration).toBe("雾巷深夜。沈砚走进巷口");
    expect(cmd.narration).not.toContain("@");
  });

  it("旁白:有对白或有视频的拍不显示情节描述(F2)", () => {
    const b = singleLineBundle();
    b.shots.s1!.beats[0] = { ...beat("bt1", "@雾巷 深夜。@沈砚 走进巷口"), dialogue: [{ speaker: "沈砚", text: "有人吗?" }] };
    const first = newGame(b).commands[0]!;
    if (first.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(first.narration).toBe("");
    const second = drive(b, [{ type: "ADVANCE" }]).commands[0]!; // bt2 带视频
    if (second.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(second.narration).toBe("");
  });

  it("立绘:只取描述与说话人;对白正文里提到的人物不上立绘(F3)", () => {
    const b = singleLineBundle();
    b.shots.s1!.beats[0] = {
      ...beat("bt1", "@雾巷 深夜。"),
      dialogue: [{ speaker: "沈砚", text: "得去找 @顾晚秋 问问。" }],
    };
    const cmd = newGame(b).commands[0]!;
    if (cmd.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(cmd.sprites.map((s) => s.entityId)).toEqual(["shen"]);
  });

  it("拍视频透传:bundle 拍上的 videoUrl 进 RENDER_BEAT;无视频拍不帶该字段", () => {
    const b = singleLineBundle();
    const first = newGame(b).commands[0]!;
    if (first.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(first.videoUrl).toBeUndefined();
    const second = drive(b, [{ type: "ADVANCE" }]).commands[0]!; // bt2 带 videoUrl
    if (second.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(second.videoUrl).toBe("/vid/bt2.mp4");
  });

  it("首帧(ADR-094):没有视频的拍整幅显示首帧、不叠立绘;首帧只属于这一拍,后面的拍沿用原来的场景图", () => {
    const b = singleLineBundle();
    b.shots.s1!.beats = [
      beat("bt1", "@雾巷 深夜。@沈砚 走进巷口"),
      { ...beat("bt2", "@沈砚 停下脚步。"), frameUrl: "/f/bt2.png" },
      beat("bt3", "@沈砚 回头。"),
    ];
    b.shots.s1!.choices = [];
    const second = drive(b, [{ type: "ADVANCE" }]);
    const cmd = second.commands[0]!;
    if (cmd.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(cmd.bgUrl).toBe("/f/bt2.png");
    expect(cmd.sprites).toEqual([]);
    expect(second.state.bgUrl).toBe("/img/alley.png");
    const third = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]).commands[0]!;
    if (third.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(third.bgUrl).toBe("/img/alley.png");
    expect(third.sprites.map((s) => s.entityId)).toEqual(["shen"]);
  });

  it("首帧(ADR-094):第一拍就是首帧时预取拿得到它;有视频的拍带了首帧也按视频走", () => {
    const b = singleLineBundle();
    b.shots.s1!.beats[1] = { ...b.shots.s1!.beats[1]!, frameUrl: "/f/bt2.png" };
    const second = drive(b, [{ type: "ADVANCE" }]).commands[0]!;
    if (second.type !== "RENDER_BEAT") throw new Error("expected RENDER_BEAT");
    expect(second.bgUrl).toBe("/img/alley.png");
    b.shots.s1!.beats[1] = { ...beat("bt2", "@沈砚 停下脚步。"), frameUrl: "/f/bt2.png" };
    expect(peekNextBeat(newGame(b).state, b)?.bgUrl).toBe("/f/bt2.png");
  });

  describe("peekNextBeat(下一拍预取,纯读)", () => {
    it("同镜下一拍:返回下一拍位置与其 videoUrl;无 @场景时 bgUrl 为 undefined(沿用当前背景)", () => {
      const b = singleLineBundle();
      const { state } = newGame(b); // s1 beat0(bt1,无视频)
      const next = peekNextBeat(state, b);
      expect(next).toEqual({ shotId: "s1", beatIndex: 1, videoUrl: "/vid/bt2.mp4", bgUrl: undefined });
    });

    it("锚定选择卡的拍:返回 null(将停下等待玩家)", () => {
      const b = singleLineBundle();
      const { state } = drive(b, [{ type: "ADVANCE" }]); // s1 beat1(bt2 锚 ch1)
      expect(peekNextBeat(state, b)).toBeNull();
    });

    it("镜尾:按守卫路由预取下镜第 0 拍(hp≥50 → endA)", () => {
      const b = singleLineBundle();
      const start = newGame(b).state;
      start.vars["$global.hp"] = 80; // hp≥50 → 走 endA 边
      const { state } = drive(
        b,
        [
          { type: "ADVANCE" }, // bt1 → bt2
          { type: "ADVANCE" }, // bt2 播完 → 弹选择卡 ch1
          { type: "SELECT_OPTION", optionId: "optB" }, // 谨慎撤退(无 goto)→ bt3
        ],
        start,
      );
      const next = peekNextBeat(state, b); // bt3 为镜尾
      expect(next).toMatchObject({ shotId: "endA", beatIndex: 0 });
    });

    it("结局镜(无出边)与已结束状态:返回 null", () => {
      const b = singleLineBundle();
      const start = newGame(b).state;
      start.vars["$global.hp"] = 80;
      const atEnding = drive(
        b,
        [
          { type: "ADVANCE" },
          { type: "ADVANCE" },
          { type: "SELECT_OPTION", optionId: "optB" },
          { type: "ADVANCE" }, // bt3 播完 → 路由进 endA(ending 镜 beat0)
        ],
        start,
      );
      expect(atEnding.state.phase).toBe("beat");
      expect(peekNextBeat(atEnding.state, b)).toBeNull(); // ending 节点无出边
      const ended = drive(b, [{ type: "ADVANCE" }], atEnding.state);
      expect(ended.state.phase).toBe("ended");
      expect(peekNextBeat(ended.state, b)).toBeNull();
    });
  });

  it("多线开始:先弹 SELECT_STORYLINE;选中后 playerCharacter 落定并进线", () => {
    const b = twoLineBundle();
    const start = newGame(b);
    expect(start.state.phase).toBe("select_storyline");
    expect(start.commands[0]!.type).toBe("SELECT_STORYLINE");
    const picked = transition(start.state, { type: "SELECT_STORYLINE", storylineId: "line_gu" }, b);
    expect(picked.state.playerCharacter).toBe("gu");
    expect(picked.state.storylineId).toBe("line_gu");
    expect(picked.commands[0]!.type).toBe("RENDER_BEAT");
  });

  it("镜象:同一共享镜在两条线渲染完全一致的指令", () => {
    const b = twoLineBundle();
    const a = transition(newGame(b).state, { type: "SELECT_STORYLINE", storylineId: "line_shen" }, b);
    const g = transition(newGame(b).state, { type: "SELECT_STORYLINE", storylineId: "line_gu" }, b);
    expect(a.commands[0]).toEqual(g.commands[0]);
  });

  it("非法选择(不在候选中的线)→ 原状态零指令", () => {
    const b = twoLineBundle();
    const start = newGame(b);
    const out = transition(start.state, { type: "SELECT_STORYLINE", storylineId: "line_ghost" }, b);
    expect(out.state).toBe(start.state);
    expect(out.commands).toEqual([]);
  });
});

describe("一拍的声音(ADR-104)", () => {
  const first = (patch: object) => {
    const bundle = singleLineBundle();
    const shot = bundle.shots.s1!;
    shot.beats[0] = { ...shot.beats[0]!, dialogue: [{ speaker: "旁白", text: "到了。" }], ...patch };
    return newGame(bundle).commands.find((c) => c.type === "RENDER_BEAT");
  };

  it("放了声音的拍带 soundUrl;没放的不带", () => {
    expect(first({ soundUrl: "/a/paper.mp3" })).toMatchObject({ soundUrl: "/a/paper.mp3" });
    expect(first({})).not.toHaveProperty("soundUrl");
  });

  it("关掉视频原声:告诉壳层静音,也不再按视频里的人声换句;没关时照旧", () => {
    const on = first({ videoUrl: "/v/1.mp4", lineCues: [300] });
    expect(on).toMatchObject({ lineCues: [300] });
    expect(on).not.toHaveProperty("videoMuted");
    const off = first({ videoUrl: "/v/1.mp4", lineCues: [300], videoMuted: true });
    expect(off).toMatchObject({ videoMuted: true });
    expect(off).not.toHaveProperty("lineCues");
  });
});

describe("选择卡(ADR-023 语义)", () => {
  it("锚定拍播完弹出;选项 effects 按序执行(含实体变量与 min/max 钳制);goto 跳镜", () => {
    const b = singleLineBundle();
    // bt1 →(ADVANCE)bt2 →(ADVANCE)bt2 播完 → 弹卡
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const cmd = out.commands[0]!;
    expect(cmd.type).toBe("SHOW_CHOICES");
    expect(out.state.phase).toBe("choices");
    if (cmd.type !== "SHOW_CHOICES") return;
    expect(cmd.options.map((o) => o.label)).toEqual(["深入查案", "谨慎撤退"]);

    const picked = transition(out.state, { type: "SELECT_OPTION", optionId: "optA" }, b);
    expect(picked.state.vars["$global.hp"]).toBe(0); // 100-200 → 钳到 min 0
    expect(picked.state.vars["gu.trust"]).toBe(2);
    expect(picked.state.position?.shot).toBe("s2"); // goto 跳镜
    expect(picked.commands[0]!.type).toBe("RENDER_BEAT");
  });

  it("无 goto 选项:继续锚定拍之后的下一拍", () => {
    const b = singleLineBundle();
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const picked = transition(out.state, { type: "SELECT_OPTION", optionId: "optB" }, b);
    expect(picked.state.vars["$global.hp"]).toBe(95);
    expect(picked.state.position).toEqual({ shot: "s1", beatIndex: 2 }); // bt3
    expect(picked.commands[0]!.type).toBe("RENDER_BEAT");
  });
});

describe("选项出现条件(ADR-057)", () => {
  /** 在 s1 的选择卡上追加:置灰选项(hp≥100 才可选)与隐藏选项(trust≥5 才出现) */
  const gatedBundle = (lockedHint?: string) => {
    const b = singleLineBundle();
    b.shots.s1!.choices![0]!.options.push(
      { id: "optLocked", label: "强闯", effects: [], condition: { var: "hp", op: "gte", value: 200 }, ...(lockedHint ? { lockedHint } : {}) },
      { id: "optHidden", label: "秘密", effects: [], condition: { var: "trust", entity: "gu", op: "gte", value: 5 }, lockedDisplay: "hide" },
    );
    return b;
  };

  it("未满足:置灰,作者没写提示时不带 hint(默认提示由播放器按界面语言给),隐藏的不下发;满足条件的选项 locked=false", () => {
    const out = drive(gatedBundle(), [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const cmd = out.commands[0]!;
    if (cmd.type !== "SHOW_CHOICES") throw new Error("应弹出选择卡");
    expect(cmd.options).toEqual([
      { id: "optA", label: "深入查案", locked: false },
      { id: "optB", label: "谨慎撤退", locked: false },
      { id: "optLocked", label: "强闯", locked: true },
    ]);
    const custom = drive(gatedBundle("体力不足"), [{ type: "ADVANCE" }, { type: "ADVANCE" }]).commands[0]!;
    if (custom.type === "SHOW_CHOICES") expect(custom.options[2]!.hint).toBe("体力不足");
  });

  it("选锁定或隐藏的选项 → 忽略,状态不变、零指令", () => {
    const b = gatedBundle();
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    for (const optionId of ["optLocked", "optHidden"]) {
      const picked = transition(out.state, { type: "SELECT_OPTION", optionId }, b);
      expect(picked.state).toBe(out.state);
      expect(picked.commands).toEqual([]);
    }
  });

  it("条件满足后出现并可选;读档重发选择卡时按当前变量重新求值", () => {
    const b = gatedBundle();
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const state = { ...out.state, vars: { ...out.state.vars, "gu.trust": 5 } };
    const restored = deserialize(JSON.parse(JSON.stringify(serialize(state))), b)!;
    const cmd = restored.commands[0]!;
    if (cmd.type !== "SHOW_CHOICES") throw new Error("应重发选择卡");
    expect(cmd.options.find((o) => o.id === "optHidden")).toEqual({ id: "optHidden", label: "秘密", locked: false });
    expect(transition(restored.state, { type: "SELECT_OPTION", optionId: "optHidden" }, b).commands[0]!.type).toBe("RENDER_BEAT");
  });
});

describe("边路由与结局", () => {
  it("守卫边按序求值:hp≥50 → endA;兜底边 → s2 → endB", () => {
    const b = singleLineBundle();
    // 撤退(hp=95)→ bt3 播完 → 路由:守卫命中 → endA
    const good = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }], undefined);
    const picked = transition(good.state, { type: "SELECT_OPTION", optionId: "optB" }, b);
    const routed = transition(picked.state, { type: "ADVANCE" }, b); // bt3 播完 → 路由
    expect(routed.state.position?.shot).toBe("endA");

    // 深入(hp 钳 0)→ goto s2 → bt4 播完 → 路由 → endB
    const deep = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const p2 = transition(deep.state, { type: "SELECT_OPTION", optionId: "optA" }, b);
    const done = transition(p2.state, { type: "ADVANCE" }, b);
    expect(done.state.position?.shot).toBe("endB");
  });

  it("ending 镜播完 → END 带结局标题", () => {
    const b = singleLineBundle();
    const out = drive(b, [
      { type: "ADVANCE" }, { type: "ADVANCE" },
    ]);
    const picked = transition(out.state, { type: "SELECT_OPTION", optionId: "optB" }, b);
    const routed = transition(picked.state, { type: "ADVANCE" }, b); // → endA 第 0 拍
    const ended = transition(routed.state, { type: "ADVANCE" }, b); // endA 拍尽
    expect(ended.state.phase).toBe("ended");
    expect(ended.state.endingShot).toBe("endA");
    const cmd = ended.commands[0]!;
    expect(cmd.type).toBe("END");
    if (cmd.type === "END") expect(cmd.title).toBe("真相大白");
  });
});

describe("存档(serialize/deserialize)", () => {
  it("选择等待位往返:JSON 序列化 → 恢复 → 重发 SHOW_CHOICES,变量一致", () => {
    const b = singleLineBundle();
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }]);
    const save = JSON.parse(JSON.stringify(serialize(out.state)));
    const restored = deserialize(save, b);
    expect(restored).not.toBeNull();
    expect(restored!.state.vars).toEqual(out.state.vars);
    expect(restored!.state.phase).toBe("choices");
    expect(restored!.commands[0]!.type).toBe("SHOW_CHOICES");

    // 从存档继续:选 optB 仍然推进正确
    const cont = transition(restored!.state, { type: "SELECT_OPTION", optionId: "optB" }, b);
    expect(cont.state.position).toEqual({ shot: "s1", beatIndex: 2 });
  });

  it("schemaVersion / engineVersion 不符 → null 拒读", () => {
    const b = singleLineBundle();
    const save = serialize(newGame(b).state);
    expect(deserialize({ ...save, schemaVersion: 99 as never }, b)).toBeNull();
    expect(deserialize({ ...save, engineVersion: "0.0.0" }, b)).toBeNull();
  });

  it("内容漂移(存档所在镜已不存在)→ null", () => {
    const b = singleLineBundle();
    const out = drive(b, [{ type: "ADVANCE" }, { type: "ADVANCE" }, { type: "SELECT_OPTION", optionId: "optA" }]);
    const save = serialize(out.state); // position=s2
    const drifted: PlayBundle = { ...b, shots: { ...b.shots, s2: undefined } } as never;
    expect(deserialize(save, drifted)).toBeNull();
  });

  it("engineVersion 与导出常量一致", () => {
    expect(ENGINE_VERSION).toBe("0.1.0");
  });
});

describe("纯度约束", () => {
  it("源码无 DOM/window/localStorage 引用(多端复用红线;注释除外)", () => {
    const dir = join(__dirname);
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts") && !x.endsWith(".test.ts"))) {
      const src = readFileSync(join(dir, f), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "") // 块注释里解释红线会提到这些词,剥掉再查
        .replace(/\/\/.*$/gm, "");
      expect(src, `${f} 不应引用浏览器/Node 专属 API`).not.toMatch(/\bwindow\b|\bdocument\b|localStorage|sessionStorage/);
    }
  });
});

describe("发布包可选字段(ADR-053)", () => {
  /** 一局从开始推进到结束,记录全部指令 */
  function playThrough(bundle: PlayBundle) {
    let { state, commands } = newGame(bundle);
    const log = [...commands];
    for (let i = 0; i < 40 && state.phase !== "ended"; i++) {
      const event = state.phase === "choices" ? { type: "SELECT_OPTION" as const, optionId: "optB" } : { type: "ADVANCE" as const };
      ({ state, commands } = transition(state, event, bundle));
      log.push(...commands);
    }
    return { state, log };
  }

  it("带主题、回廊、排布、缩略图、简介的新包与旧包播放结果完全一致", () => {
    const old = singleLineBundle();
    const fresh: PlayBundle = {
      ...old,
      theme: { version: 1, name: "霓虹", source: "preset", preset: "neon" } as never,
      gallery: { enabled: false, spoiler: "open" },
      storylines: old.storylines.map((l) => ({ ...l, layout: { nodes: { st: { x: 0, y: 0 } } } })),
      shots: Object.fromEntries(Object.entries(old.shots).map(([k, v]) => [k, { ...v, thumbUrl: `/thumb/${k}.jpg`, summary: "简介" }])),
    };
    expect(playThrough(fresh)).toEqual(playThrough(old));
  });

  it("normalizeGallery:缺省或非法时开启、全隐藏", () => {
    expect(normalizeGallery(undefined)).toEqual({ enabled: true, spoiler: "hidden" });
  });

  it("图鉴名称（ADR-063 C3）：只留五个键的字符串，去空白、截到 8 个汉字宽、空项去掉，全空为 null", () => {
    expect(normalizeCodexLabels({ title: " 风华录 ", character: "人物", item: "", scene: 3, custom: "长安百事通晓不止八字", extra: "x" })).toEqual({
      title: "风华录",
      character: "人物",
      custom: "长安百事通晓不止",
    });
    // 按显示宽度截:西文字母半格,英文最多约 16 个字母(ADR-074)
    expect(normalizeCodexLabels({ title: "People of the City", item: "Lantern Almanac" })).toEqual({ title: "People of the Ci", item: "Lantern Almanac" });
    expect(normalizeCodexLabels({ title: "   " })).toBeNull();
    expect(normalizeCodexLabels(null)).toBeNull();
    expect(normalizeCodexLabels("图鉴")).toBeNull();
    expect(normalizeGallery({ enabled: false, spoiler: "names" })).toEqual({ enabled: false, spoiler: "names" });
    expect(normalizeGallery({ enabled: "no", spoiler: "all" })).toEqual({ enabled: true, spoiler: "hidden" });
  });
});
