/**
 * 播放器样式（ADR-053 T5）：内容层由主题配色生成，系统层固定。按页面拆分（播放器皮肤执行计划 A1），
 * 每页一个文件：基础样式 `xxxStyles(kit)` + 紧凑模式覆盖 `xxxCompact`（手机横屏，只改尺寸不改颜色）。
 * - makePlayerStyles(tokens)：所有内容层页面的样式表（键名全局唯一）。
 * - compactOverrides：所有页面的紧凑模式覆盖。
 * - SYSTEM_STYLES：横屏提示、加载失败横幅、平台署名底托，任何主题下都是经典深色。
 */
import type { PlayerTokens } from "@actiwave/theme";
import { baseStyles } from "./base";
import { chartCompact, chartStyles } from "./chart";
import { choicesCompact, choicesStyles } from "./choices";
import { codexCompact, codexStyles } from "./codex";
import { endCompact, endStyles } from "./end";
import { galleryStyles } from "./gallery";
import { styleKit, type Styles } from "./kit";
import { menuCompact, menuStyles } from "./menu";
import { recapCompact, recapStyles } from "./recap";
import { routeCompact, routeStyles } from "./route";
import { selectCompact, selectStyles } from "./select";
import { settingsCompact, settingsStyles } from "./settings";
import { stageCompact, stageStyles } from "./stage";
import { subtitleCompact, subtitleStyles } from "./subtitle";
import { titleCompact, titleStyles } from "./title";
import { withLocaleTracking } from "./tracking";

export { mergeStyles, styleKit, type StyleKit, type Styles } from "./kit";
export { SYSTEM_STYLES } from "./system";
export { scriptLang, track, TrackingRules } from "./tracking";

const PAGES = [baseStyles, titleStyles, menuStyles, stageStyles, subtitleStyles, choicesStyles, selectStyles, endStyles, recapStyles, routeStyles, chartStyles, galleryStyles, settingsStyles, codexStyles];

export function makePlayerStyles(t: PlayerTokens): Styles {
  const kit = styleKit(t);
  return withLocaleTracking(Object.assign({}, ...PAGES.map((page) => page(kit))) as Styles);
}

export const compactOverrides: Styles = withLocaleTracking({
  ...titleCompact,
  ...menuCompact,
  ...stageCompact,
  ...subtitleCompact,
  ...choicesCompact,
  ...selectCompact,
  ...endCompact,
  ...recapCompact,
  ...routeCompact,
  ...chartCompact,
  ...settingsCompact,
  ...codexCompact,
});
