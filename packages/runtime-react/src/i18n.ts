/**
 * 播放器界面文案(ADR-049 中英双语)。只管播放器自身的按钮与提示;作品内容是创作时的语言,不翻译。
 * 缺省 zh(网站);App 按系统语言传入 locale。
 */
import { createContext, useContext } from "react";

export type PlayerLocale = "zh" | "en";

const STRINGS = {
  zh: {
    start: "开始游戏",
    load: "加载存档",
    exit: "结束游戏",
    saveUnreadable: "存档无法读取（内容已更新），请重新开始",
    rotate: "请将设备横过来",
    castHint: "选角",
    castPrompt: "选择你的角色",
    tapToContinue: "点击继续 ▸",
    autoPlaying: "自动播放中",
    videoPlaying: "▶ 视频播放中…",
    seenSkip: "看过这段,点击跳过 ›",
    autoShort: "自动",
    autoOn: "自动播放：开（点击关闭）",
    autoOff: "自动播放：关（视频连播，图文拍按节奏推进）",
    endingLabel: "— 结局 —",
    endingFallback: "旅程结束",
    restart: "重新开始",
    back: "返回",
    gallery: "剧情回廊",
    galleryOpen: "打开剧情回廊",
    galleryInPortrait: "竖着也能浏览剧情回廊",
    seenScenes: "已体验 {a} / {b} 幕",
    endingsCount: "结局 {a} / {b}",
    continueGame: "继续游戏 ▸",
    startGame: "开始游戏 ▸",
    youAreHere: "你在这里",
    unseen: "未体验",
    locked: "未解锁",
    sceneNo: "第 {n} 幕",
    choicesHere: "这一幕的选择",
    yourChoice: "你的选择",
    reachableEndings: "从这里还能走到",
    rewatch: "回看这一幕",
    replayFrom: "从这里重玩",
    replayUnavailable: "这一幕的回放点已失效（作品内容有更新）",
    notSeenYet: "还没有走到这一幕",
    needsCondition: "需满足条件",
    endingCollection: "结局收藏",
    hiddenEnding: "？？？ · 隐藏结局",
    reached: "已达成",
    notReached: "未达成",
    progressNote: "从任一走过的幕重玩，已体验记录与结局都会保留。",
    legendWalked: "走过的路",
    legendCurrent: "当前位置",
    legendUnseen: "未体验",
    legendLocked: "未解锁",
    close: "关闭",
    storyline: "剧情线",
    explored: "探索度",
    exploredScenes: "走过 {a} / {b} 幕",
    exploredLines: "{b} 条剧情线中已走 {a} 条",
    resumeAt: "上次停在",
    resume: "继续",
    newGame: "重新开始",
    newContent: "有新内容",
    menuMeta: "{lines} 条剧情线 · {scenes} 幕 · {endings} 种结局",
    menuMetaSingle: "{scenes} 幕 · {endings} 种结局",
  },
  en: {
    start: "Start",
    load: "Continue",
    exit: "Quit",
    saveUnreadable: "This save can't be loaded because the story was updated. Please start over.",
    rotate: "Please rotate your device",
    castHint: "Choose",
    castPrompt: "Choose your character",
    tapToContinue: "Tap to continue ▸",
    autoPlaying: "Auto-playing",
    videoPlaying: "▶ Playing…",
    seenSkip: "Seen before — tap to skip ›",
    autoShort: "Auto",
    autoOn: "Auto-play: on (click to turn off)",
    autoOff: "Auto-play: off",
    endingLabel: "— Ending —",
    endingFallback: "The End",
    restart: "Play again",
    back: "Back",
    gallery: "Story Gallery",
    galleryOpen: "Open story gallery",
    galleryInPortrait: "Browse the story gallery in portrait",
    seenScenes: "{a} / {b} scenes seen",
    endingsCount: "Endings {a} / {b}",
    continueGame: "Continue ▸",
    startGame: "Start ▸",
    youAreHere: "You are here",
    unseen: "Not seen",
    locked: "Locked",
    sceneNo: "Scene {n}",
    choicesHere: "Choices in this scene",
    yourChoice: "Your choice",
    reachableEndings: "Endings ahead",
    rewatch: "Rewatch scene",
    replayFrom: "Play from here",
    replayUnavailable: "This scene can't be replayed because the story was updated",
    notSeenYet: "You haven't reached this scene yet",
    needsCondition: "Requires a condition",
    endingCollection: "Endings",
    hiddenEnding: "??? · Hidden ending",
    reached: "Reached",
    notReached: "Not reached",
    progressNote: "Replaying from a scene keeps everything you've seen and every ending you've reached.",
    legendWalked: "Path taken",
    legendCurrent: "Current scene",
    legendUnseen: "Not seen",
    legendLocked: "Locked",
    close: "Close",
    storyline: "Storyline",
    explored: "Explored",
    exploredScenes: "{a} / {b} scenes",
    exploredLines: "{a} of {b} storylines",
    resumeAt: "Last stopped at",
    resume: "Continue",
    newGame: "New game",
    newContent: "New",
    menuMeta: "{lines} storylines · {scenes} scenes · {endings} endings",
    menuMetaSingle: "{scenes} scenes · {endings} endings",
  },
} as const;

export type PlayerStrings = { [K in keyof (typeof STRINGS)["zh"]]: string };

export function stringsFor(locale: PlayerLocale = "zh"): PlayerStrings {
  return STRINGS[locale] ?? STRINGS.zh;
}

/** 文案里的 {a}、{b}、{n} 占位 */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export const LocaleContext = createContext<PlayerStrings>(STRINGS.zh);

export function useStrings(): PlayerStrings {
  return useContext(LocaleContext);
}
