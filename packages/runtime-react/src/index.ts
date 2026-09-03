/**
 * 千幕运行时 React 封装 —— Studio 预览与公共站播放页共用的 <QianmuPlayer>。
 * 当前为 M0 占位。
 */
import { ENGINE_VERSION } from "@qianmu/runtime-core";

export const RUNTIME_REACT_VERSION = "0.0.1";

export interface QianmuPlayerProps {
  /** 发布 Bundle(正式类型随 dsl Bundle schema 落地)。 */
  bundle?: unknown;
}

export function useQianmuRuntime(bundle?: unknown) {
  return { engineVersion: ENGINE_VERSION, bundle };
}
