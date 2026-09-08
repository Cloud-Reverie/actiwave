/**
 * 凌波运行时 Web 渲染器占位 —— runtime-core 的 DOM/音视频实现。
 * 规划:背景/立绘层(DOM/CSS)、媒体层(<video>/<audio> 相邻拍预加载)、字幕与选择 UI、转场。
 * MVP 播放器 DOM 渲染直接在 runtime-react 实现(React 层);本包留非 React 壳的渲染接口,
 * 红线:渲染归壳层,runtime-core 永不依赖 DOM。
 */
export const RENDERER_WEB_VERSION = "0.0.1";

/** 渲染器接口:壳层消费 runtime-core 指令流,渲染器只管画。 */
export interface Renderer {
  mount(el: HTMLElement): void;
  unmount(): void;
}

export class NoopRenderer implements Renderer {
  mount(el: HTMLElement): void {
    el.textContent = "actiwave renderer: not implemented yet";
  }
  unmount(): void {}
}
