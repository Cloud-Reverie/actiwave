/**
 * 播放器界面文案的 React 接线:文案本身在 strings.ts(不依赖 React,服务端也能用)。
 */
import { createContext, useContext } from "react";
import { STRINGS, type PlayerStrings } from "./strings";

export { fill, playerUiText, stringsFor, withCodexLabels, type PlayerLocale, type PlayerStrings } from "./strings";

export const LocaleContext = createContext<PlayerStrings>(STRINGS.zh);

export function useStrings(): PlayerStrings {
  return useContext(LocaleContext);
}
