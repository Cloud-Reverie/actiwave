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
    saveUnreadable: "存档无法读取(内容已更新),请重新开始",
    rotate: "请将设备横过来",
    castHint: "选角",
    castPrompt: "选择你的角色",
    tapToContinue: "点击继续 ▸",
    autoPlaying: "自动播放中",
    videoPlaying: "▶ 视频播放中…",
    autoOn: "自动播放:开(点击关闭)",
    autoOff: "自动播放:关(视频连播,图文拍按节奏推进)",
    endingLabel: "— 结局 —",
    endingFallback: "旅程结束",
    restart: "重新开始",
    back: "返回",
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
    autoOn: "Auto-play: on (click to turn off)",
    autoOff: "Auto-play: off",
    endingLabel: "— Ending —",
    endingFallback: "The End",
    restart: "Play again",
    back: "Back",
  },
} as const;

export type PlayerStrings = { [K in keyof (typeof STRINGS)["zh"]]: string };

export function stringsFor(locale: PlayerLocale = "zh"): PlayerStrings {
  return STRINGS[locale] ?? STRINGS.zh;
}

export const LocaleContext = createContext<PlayerStrings>(STRINGS.zh);

export function useStrings(): PlayerStrings {
  return useContext(LocaleContext);
}
