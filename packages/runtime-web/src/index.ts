/**
 * 凌波运行时 Web 渲染器 —— runtime-core 的 DOM/音视频实现。
 * 规划:背景/立绘层(DOM/CSS)、媒体层(<video>/<audio> 相邻拍预加载)、字幕与选择 UI、转场。
 * 当前为 M0 占位:Renderer 接口草案。
 */
import type { EngineLike } from "@actiwave/runtime-core";

export const RENDERER_WEB_VERSION = "0.0.1";

/** 渲染器接口:runtime-core 输出渲染指令流,渲染器只管画。 */
export interface Renderer {
  mount(el: HTMLElement): void;
  unmount(): void;
  /** 接入引擎事件流(正式接口随 runtime-core 状态机落地)。 */
  attach(engine: EngineLike): void;
}

export class NoopRenderer implements Renderer {
  mount(el: HTMLElement): void {
    el.textContent = "actiwave renderer: not implemented yet";
  }
  unmount(): void {}
  attach(_engine: EngineLike): void {}
}
