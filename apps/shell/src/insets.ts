/**
 * 安卓:把系统量出来的遮挡(摄像头挖孔、刘海、显示着的状态栏与导航条)写成 CSS 变量 --aw-inset-*,
 * 播放器和作品库拿它与 env(safe-area-inset-*) 取大的(ADR-103)。别的平台没有这个接口,什么都不做。
 */
interface ScreenBridge {
  /** "上,右,下,左",设备像素 */
  insets(): string;
}

const SIDES = ["top", "right", "bottom", "left"] as const;

/** 设备像素换成 CSS 像素;读不懂的当 0 */
export function parseInsets(raw: string, ratio: number): number[] {
  const px = raw.split(",").map(Number);
  return SIDES.map((_, i) => {
    const v = (px[i] ?? 0) / (ratio || 1);
    return Number.isFinite(v) && v > 0 ? Math.ceil(v) : 0;
  });
}

export function watchScreenInsets(): void {
  const bridge = (window as unknown as { ActiwaveScreen?: ScreenBridge }).ActiwaveScreen;
  if (!bridge) return;
  const apply = () => {
    const values = parseInsets(bridge.insets(), window.devicePixelRatio);
    SIDES.forEach((side, i) => document.documentElement.style.setProperty(`--aw-inset-${side}`, `${values[i]}px`));
  };
  apply();
  // 折叠、展开、转屏:原生量到新的值会通知;窗口大小变化再补一次,免得漏掉
  window.addEventListener("actiwave:insets", apply);
  window.addEventListener("resize", apply);
}
