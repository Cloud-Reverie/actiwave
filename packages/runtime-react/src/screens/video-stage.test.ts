import { describe, expect, it } from "vitest";
import {
  checkpointFor,
  deserialize,
  emptyProgress,
  newGame,
  recordProgress,
  serialize,
  transition,
  type EngineCommand,
  type EngineEvent,
  type EngineState,
  type PlayBeat,
  type PlayBundle,
  type PlayProgress,
  type PlayShot,
} from "@actiwave/runtime-core";
import { awaitsPlay, EMPTY_STAGE, holdsPlay, playIdOf, servesPlay, slotKey, stageBeat, stageReady, type BeatPlay, type VideoStage } from "./video-stage";

/**
 * 拍视频双缓冲槽：同一条视频再次成为当前拍（ADR-050 允许多个拍引用同一条视频）时要从头播，播完照常往下走。
 * 《最后的商队》第一章实测：下一拍的视频只要和任一槽里播完的那条相同就不重播，这一拍停住。
 */

const OPEN = "/v/open.mp4"; // 主角开口
const ASK = "/v/ask.mp4"; // 两个问询共用的「开口」
const REPLY = "/v/reply.mp4"; // 两个问询共用的「对方反应」
const TURN = "/v/turn.mp4"; // 坏结局第一拍与「上路」第一拍共用

const beat = (id: string, videoUrl?: string): PlayBeat => ({
  id,
  durationMs: 6000,
  description: "",
  shotSize: "中景",
  cameraMove: "固定",
  lighting: "",
  dialogue: [],
  sfx: "",
  ...(videoUrl ? { videoUrl } : {}),
});
const shot = (id: string, beats: PlayBeat[], extra: Partial<PlayShot> = {}): PlayShot => ({ id, title: id, beats, choices: [], effects: [], ...extra });

/**
 * start → hub → fin。hub 第 0 拍（OPEN）挂选择卡：
 * - 问星、问营地：问询，两镜都是 ASK、REPLY 两拍，问完回到卡上
 * - 再说一遍：问询，一拍，播的就是卡前刚播完的 OPEN
 * - 拔刀：去坏结局 cut（一拍 TURN），关键选择是 hub
 * - 上路：去 dock，两拍都是 TURN（第一拍与坏结局第一拍同一条，两拍之间也相邻）
 */
function caravan(): PlayBundle {
  const ask = (id: string, label: string, goto: string) => ({ id, label, effects: [], revisit: true, goto });
  return {
    schemaVersion: 1,
    meta: { title: "商队" },
    variables: [],
    codex: [],
    storylines: [
      {
        id: "main",
        graph: {
          nodes: [
            { id: "n_start", kind: "start" },
            { id: "n_hub", kind: "shot", shot: "hub" },
            { id: "n_star", kind: "shot", shot: "star" },
            { id: "n_camp", kind: "shot", shot: "camp" },
            { id: "n_again", kind: "shot", shot: "again" },
            { id: "n_dock", kind: "shot", shot: "dock" },
            { id: "n_cut", kind: "ending", shot: "cut" },
            { id: "n_fin", kind: "ending", shot: "fin" },
          ],
          edges: [
            { from: "n_start", to: "n_hub" },
            { from: "n_hub", to: "n_fin" },
            { from: "n_dock", to: "n_fin" },
          ],
        },
      },
    ],
    shots: {
      hub: shot("hub", [beat("h0", OPEN)], {
        choices: [
          {
            id: "card",
            anchorBeat: "h0",
            narration: "怎么答？",
            options: [
              ask("star", "问星", "star"),
              ask("camp", "问营地", "camp"),
              ask("again", "再说一遍", "again"),
              { id: "draw", label: "拔刀", effects: [], goto: "cut" },
              { id: "go", label: "上路", effects: [], goto: "dock" },
            ],
          },
        ],
      }),
      star: shot("star", [beat("s0", ASK), beat("s1", REPLY)]),
      camp: shot("camp", [beat("c0", ASK), beat("c1", REPLY)]),
      again: shot("again", [beat("a0", OPEN)]),
      dock: shot("dock", [beat("d0", TURN), beat("d1", TURN)]),
      cut: shot("cut", [beat("k0", TURN)], { ending: { tone: "bad", hintShot: "hub" } }),
      fin: shot("fin", [beat("f0")]),
    },
  };
}

/** 一个 <video> 元素：key 或 src 变了就从头加载 */
interface FakeVideo {
  play: number;
  loaded: boolean;
  failed: boolean;
  playing: boolean;
  ended: boolean;
  time: number;
}

/** 网络状况：broken 里的地址加载失败（触发 error）；hung 里的地址一直挂着，既不就绪也不报错 */
interface Network {
  broken?: string[];
  hung?: string[];
}

/**
 * 照 GameScreen 的接线模拟视频层（浏览器部分只留用到的：新元素载完触发一次 canplay、播到结尾触发 ended）：
 * - 进入一拍：stageBeat；videoDone 按这次播放重置
 * - 待翻转的槽载完：stageReady
 * - kick：活跃槽承载这次播放、元素还没开播 → 从头播
 * - ended：活跃槽承载这次播放 → videoDone，自动连播往下走
 * - error：承载这次播放的槽（活跃或待翻转）→ videoDone（P-117）
 * - 久载不出：这次播放还没显示出来、也没放行 → 到点放行点击（P-117）
 */
function videoLayer(network: Network = {}) {
  let stage: VideoStage = EMPTY_STAGE;
  const els = new Map<string, FakeVideo>();
  const broken = new Set(network.broken ?? []);
  const hung = new Set(network.hung ?? []);
  let current: BeatPlay | null = null;
  let done = true;
  const el = (i: 0 | 1) => {
    const slot = stage.slots[i];
    if (!slot) return null;
    const key = `${slotKey(i, slot)}|${slot.url}`; // 同一元素换了 src，浏览器也会重新加载
    let v = els.get(key);
    if (!v) els.set(key, (v = { play: slot.play, loaded: false, failed: false, playing: false, ended: false, time: 0 }));
    return v;
  };
  const settle = () => {
    for (let round = 0; round < 3; round++) {
      const p = stage.pending;
      if (p !== undefined) {
        const v = el(p)!;
        const url = stage.slots[p]!.url;
        if (hung.has(url)) {
          // 挂着：什么事件都不来
        } else if (broken.has(url)) {
          if (!v.failed) {
            v.failed = true;
            if (holdsPlay(stage, p, current)) done = true;
          }
        } else if (!v.loaded) {
          v.loaded = true;
          stage = stageReady(stage, p, v.play);
        }
      }
      const v = el(stage.active);
      if (v && servesPlay(stage, stage.active, current) && !v.playing && !v.ended && v.time <= 0.1) {
        v.loaded = true;
        v.playing = true;
        v.time = 0;
      }
    }
  };
  return {
    show(cmd: EngineCommand | undefined) {
      current = cmd?.type === "RENDER_BEAT" && cmd.videoUrl ? { play: playIdOf(cmd), url: cmd.videoUrl } : null;
      done = !current;
      if (current) stage = stageBeat(stage, current);
    },
    /** 画面上（活跃槽）的元素：已载入就有画面 */
    picture: () => el(stage.active),
    /** 这一拍的视频还没显示出来、也没放行：等够时间就放行点击 */
    waiting(): boolean {
      settle();
      return awaitsPlay(stage, current) && !done;
    },
    /** 网络恢复：挂着的地址能载了 */
    arrive(url: string) {
      hung.delete(url);
    },
    /** 等这一拍的视频播到结尾；返回这一拍有没有放行，以及播的是哪次进入的元素 */
    playToEnd(): { done: boolean; play?: number } {
      settle();
      const v = el(stage.active);
      if (v?.playing) {
        v.playing = false;
        v.ended = true;
        v.time = 6;
        if (servesPlay(stage, stage.active, current)) done = true;
      }
      return { done, play: v?.play };
    },
  };
}

/** 照 ActiwavePlayer 驱动引擎：自动连播（视频播完才推进）、记进度、结局页「去关键选择处」从回放点接着玩 */
function session(bundle: PlayBundle, network: Network = {}) {
  let progress: PlayProgress = emptyProgress();
  let layer = videoLayer(network);
  let state: EngineState;
  let cmd: EngineCommand | undefined;
  const take = (next: { state: EngineState; commands: EngineCommand[] }) => {
    state = next.state;
    cmd = next.commands.at(-1);
    layer.show(cmd);
  };
  const send = (event: EngineEvent) => {
    const next = transition(state, event, bundle);
    progress = recordProgress(progress, state, event, next.state, bundle);
    take(next);
  };
  const first = newGame(bundle);
  progress = recordProgress(progress, null, { type: "START" }, first.state, bundle);
  take(first);
  return {
    get cmd() {
      return cmd;
    },
    get layer() {
      return layer;
    },
    /** 当前拍的视频播完、自动推进；返回播过的拍。卡住（视频不重播、ended 不来）就抛错 */
    watch(): string {
      if (cmd?.type !== "RENDER_BEAT") throw new Error(`应在播一拍，实际 ${cmd?.type}`);
      const at = `${cmd.shot}#${cmd.beatIndex}`;
      const play = cmd.videoUrl ? playIdOf(cmd) : undefined;
      const result = layer.playToEnd();
      if (!result.done) throw new Error(`卡在 ${at}（${cmd.videoUrl}）`);
      if (play !== undefined && result.play !== play) throw new Error(`${at} 没有从头重播（画面是第 ${result.play} 次进入时的元素）`);
      send({ type: "ADVANCE" });
      return at;
    },
    /** 当前拍的视频加载失败：这一拍照样放行、画面留在上一拍，然后自动推进；没放行或换了画面就抛错 */
    fails(): string {
      if (cmd?.type !== "RENDER_BEAT") throw new Error(`应在播一拍，实际 ${cmd?.type}`);
      const at = `${cmd.shot}#${cmd.beatIndex}`;
      const before = layer.picture();
      if (!layer.playToEnd().done) throw new Error(`卡在 ${at}（${cmd.videoUrl}）`);
      if (layer.picture() !== before) throw new Error(`${at} 的视频加载失败，画面却换了`);
      send({ type: "ADVANCE" });
      return at;
    },
    /** 玩家点击推进（只在放行点击时才点得动，这里由用例先确认 waiting） */
    tap() {
      send({ type: "ADVANCE" });
    },
    pick(optionId: string) {
      if (cmd?.type !== "SHOW_CHOICES") throw new Error(`应停在选择卡，实际 ${cmd?.type}`);
      send({ type: "SELECT_OPTION", optionId });
    },
    /** 结局页「去关键选择处」。remount：结局页是单独的画面，游戏画面回来时重新挂载、两个槽清空（播放器现在就是这样） */
    keyChoice({ remount }: { remount: boolean }) {
      if (cmd?.type !== "END") throw new Error(`应在结局页，实际 ${cmd?.type}`);
      const hint = bundle.shots[cmd.endingShot]?.ending?.hintShot;
      const cp = hint ? checkpointFor(progress, bundle, hint) : null;
      const restored = cp ? deserialize(serialize(cp), bundle) : null;
      if (!restored) throw new Error("没有关键选择的回放点");
      if (remount) layer = videoLayer(network);
      take(restored);
    },
  };
}

describe("同一条视频再次成为当前拍：从头播，播完照常往下走", () => {
  it("问询：两个问询分镜共用两条视频，问完一个回到卡上再问另一个（隔一拍又撞上同一条）", () => {
    const s = session(caravan());
    expect(s.watch()).toBe("hub#0");
    s.pick("star");
    expect([s.watch(), s.watch()]).toEqual(["star#0", "star#1"]);
    s.pick("camp");
    expect([s.watch(), s.watch()]).toEqual(["camp#0", "camp#1"]);
    expect(s.cmd?.type).toBe("SHOW_CHOICES");
  });

  it("回到卡上选的选项，第一拍就是卡前刚播完的那条（同一槽、同一地址）", () => {
    const s = session(caravan());
    expect(s.watch()).toBe("hub#0");
    s.pick("again");
    expect(s.watch()).toBe("again#0");
    expect(s.cmd?.type).toBe("SHOW_CHOICES");
  });

  for (const remount of [true, false]) {
    const how = remount ? "" : "（游戏画面没有重新挂载也一样）";
    it(`坏结局后去关键选择处、换一个选项：接的第一拍和坏结局第一拍是同一条视频${how}`, () => {
      const s = session(caravan());
      expect(s.watch()).toBe("hub#0");
      s.pick("draw");
      expect(s.watch()).toBe("cut#0");
      s.keyChoice({ remount });
      expect(s.watch()).toBe("hub#0");
      s.pick("go");
      expect([s.watch(), s.watch()]).toEqual(["dock#0", "dock#1"]);
      expect(s.cmd?.type).toBe("RENDER_BEAT");
    });

    it(`坏结局后去关键选择处、再选同一个坏结局：同一拍同一条视频重播${how}`, () => {
      const s = session(caravan());
      expect(s.watch()).toBe("hub#0");
      s.pick("draw");
      expect(s.watch()).toBe("cut#0");
      s.keyChoice({ remount });
      expect(s.watch()).toBe("hub#0");
      s.pick("draw");
      expect(s.watch()).toBe("cut#0");
      expect(s.cmd?.type).toBe("END");
    });
  }

  it("同一镜里相邻两拍共用一条视频：第二拍换新元素从头播，新元素载好之前画面停在上一拍的末帧（不落黑）", () => {
    const s = session(caravan());
    s.watch();
    s.pick("go");
    expect(s.watch()).toBe("dock#0");
    // 刚进 dock#1：上一拍的元素仍在画面上（已载入、停在末帧），新元素在另一个槽里加载
    const before = s.layer.picture();
    expect(before).toMatchObject({ loaded: true, ended: true });
    expect(s.watch()).toBe("dock#1");
    expect(s.layer.picture()).not.toBe(before);
  });
});

describe("这一拍的视频载不出来：不把玩家困住（P-117）", () => {
  it("待翻转的新元素加载失败：这一拍照样放行，画面留在上一拍；下一拍照常换新元素播", () => {
    const s = session(caravan(), { broken: [ASK] });
    expect(s.watch()).toBe("hub#0");
    s.pick("star");
    expect(s.fails()).toBe("star#0");
    expect(s.watch()).toBe("star#1");
    s.pick("camp");
    expect(s.fails()).toBe("camp#0");
    expect(s.watch()).toBe("camp#1");
    expect(s.cmd?.type).toBe("SHOW_CHOICES");
  });

  it("开局第一拍就加载失败（两个槽都空着）：同样放行", () => {
    const s = session(caravan(), { broken: [OPEN] });
    expect(s.fails()).toBe("hub#0");
    expect(s.cmd?.type).toBe("SHOW_CHOICES");
    s.pick("star");
    expect([s.watch(), s.watch()]).toEqual(["star#0", "star#1"]);
  });

  it("新元素久载不出、也不报错：自动连播不跳过，但放行点击；点过去后下一拍照常播", () => {
    const s = session(caravan(), { hung: [ASK] });
    expect(s.watch()).toBe("hub#0");
    s.pick("star");
    expect(() => s.watch()).toThrow("卡在 star#0");
    expect(s.layer.waiting()).toBe(true);
    s.tap();
    expect(s.layer.waiting()).toBe(false);
    expect(s.watch()).toBe("star#1");
  });

  it("久载不出的视频后来载好了：照常翻转、从头播，不再放行点击", () => {
    const s = session(caravan(), { hung: [ASK] });
    expect(s.watch()).toBe("hub#0");
    s.pick("star");
    expect(s.layer.waiting()).toBe(true);
    s.layer.arrive(ASK);
    expect(s.layer.waiting()).toBe(false);
    expect([s.watch(), s.watch()]).toEqual(["star#0", "star#1"]);
  });

  it("holdsPlay 认活跃槽和待翻转的槽，不认上一拍的元素；awaitsPlay 在这次播放显示出来之前都为真", () => {
    const X = (play: number): BeatPlay => ({ play, url: "/v/x.mp4" });
    expect(awaitsPlay(EMPTY_STAGE, X(1))).toBe(true); // 还没安排进槽
    const shown = stageReady(stageBeat(EMPTY_STAGE, X(1)), 1, 1);
    expect(holdsPlay(shown, 1, X(1))).toBe(true);
    expect(awaitsPlay(shown, X(1))).toBe(false);
    const next = stageBeat(shown, X(2)); // 第 2 次播放在槽 0 里加载，槽 1 还显示着第 1 次
    expect(servesPlay(next, 0, X(2))).toBe(false);
    expect(holdsPlay(next, 0, X(2))).toBe(true);
    expect(holdsPlay(next, 1, X(2))).toBe(false); // 上一拍的元素迟到的 error 不放行这一拍
    expect(awaitsPlay(next, X(2))).toBe(true);
    expect(awaitsPlay(stageReady(next, 0, 2), X(2))).toBe(false);
    expect(holdsPlay(next, 0, null)).toBe(false);
    expect(awaitsPlay(next, null)).toBe(false);
  });
});

describe("stageBeat / stageReady", () => {
  const X = (play: number): BeatPlay => ({ play, url: "/v/x.mp4" });

  it("同一次播放重复安排（StrictMode 下 effect 跑两遍）不换槽、不换元素", () => {
    const once = stageBeat(EMPTY_STAGE, X(1));
    expect(stageBeat(once, X(1))).toBe(once);
    const shown = stageReady(once, once.pending!, 1);
    expect(stageBeat(shown, X(1))).toBe(shown);
  });

  it("就绪事件只认这次播放的元素：槽已被下一次播放占用时，迟到的 canplay 不翻转", () => {
    const first = stageBeat(EMPTY_STAGE, X(1));
    const again = stageBeat(first, X(2));
    expect(stageReady(again, again.pending!, 1)).toBe(again);
  });
});

describe("playIdOf", () => {
  it("同一条指令多次渲染是同一个编号；引擎每次进入一拍（包括回到同一拍、读档重发）都是新编号", () => {
    const b = caravan();
    const start = newGame(b);
    const h0 = start.commands.at(-1)!;
    expect(playIdOf(h0)).toBe(playIdOf(h0));
    const card = transition(start.state, { type: "ADVANCE" }, b);
    const again = transition(card.state, { type: "SELECT_OPTION", optionId: "again" }, b).commands.at(-1)!;
    const reload = deserialize(serialize(start.state), b)!.commands.at(-1)!;
    expect(new Set([playIdOf(h0), playIdOf(again), playIdOf(reload)]).size).toBe(3);
  });
});
