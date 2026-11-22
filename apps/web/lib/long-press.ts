import { useEffect, type RefObject } from "react";

const HOLD_MS = 500;
const SLOP_PX = 10;

/**
 * 触屏长按 = 右键(ADR-052):画布上的右键菜单(添加 / 编辑 / 连线守卫)原本只有鼠标能触发。
 * 手指按住不动 500ms,就在按下的元素上派发一次 contextmenu,复用页面已有的右键处理。
 * iOS Safari 不会为长按派发 contextmenu;Android Chrome 会——先到的那一次生效,另一次吞掉。
 */
export function useLongPressContextMenu(ref: RefObject<HTMLElement | null>, enabled = true) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let timer = 0;
    let press: { x: number; y: number; target: Element } | null = null;
    let fired = 0;
    const cancel = () => {
      window.clearTimeout(timer);
      press = null;
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      // 输入区保留系统的选字与粘贴菜单
      if ((e.target as Element).closest?.("input, textarea, select, [contenteditable='true']")) return;
      cancel();
      press = { x: e.clientX, y: e.clientY, target: e.target as Element };
      timer = window.setTimeout(() => {
        if (!press) return;
        const { x, y, target } = press;
        press = null;
        fired = Date.now();
        target.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y,
            button: 2,
          }),
        );
        navigator.vibrate?.(10);
      }, HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP_PX) cancel();
    };
    const native = (e: MouseEvent) => {
      if (!e.isTrusted) return;
      if (Date.now() - fired < 800) {
        // 我们已经派发过一次,吞掉系统随后的这一次
        e.preventDefault();
        e.stopPropagation();
      } else if (press) {
        // 系统先到(Android),取消我们的计时,交给它
        cancel();
      }
    };
    el.addEventListener("pointerdown", down, { passive: true });
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerup", cancel, { passive: true });
    el.addEventListener("pointercancel", cancel, { passive: true });
    el.addEventListener("contextmenu", native, true);
    return () => {
      cancel();
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", cancel);
      el.removeEventListener("pointercancel", cancel);
      el.removeEventListener("contextmenu", native, true);
    };
  }, [ref, enabled]);
}
