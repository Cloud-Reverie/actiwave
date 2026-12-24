/**
 * 凌波运行时 React 封装 —— 站内播放页与创作端草稿试玩共用的 <ActiwavePlayer>。
 * 逻辑在 runtime-core(纯函数状态机);本包只做 React 渲染 + 存档 port + 输入转发。
 */
export { ActiwavePlayer, type ActiwavePlayerProps, type PlayerDebugApi } from "./player";
export {
  PlayerScreenPreview,
  PlayerTitlePreview,
  RoutePagePreview,
  type PlayerPreviewSample,
  type PlayerPreviewScreen,
  type PlayerScreenPreviewProps,
  type PlayerTitlePreviewProps,
  type PreviewDevice,
  type RoutePagePreviewProps,
} from "./preview";
export { makePlayerStyles } from "./player-styles";
export { createLocalStorageSaveStorage, createMemorySaveStorage, progressKeyOf, type SaveStorage } from "./save";
export { type PlayerLocale } from "./i18n";
export { type PlayTelemetryEvent, type PlayTelemetryType } from "./telemetry";

import { ENGINE_VERSION as CORE_ENGINE_VERSION } from "@actiwave/runtime-core";

export const RUNTIME_REACT_VERSION = "0.1.0";
export const ENGINE_VERSION = CORE_ENGINE_VERSION;
