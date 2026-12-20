"use client";

/**
 * 小秘书的浮动图标:从顶栏把入口往下拖就变成浮在页面上的图标,吸附屏幕边缘(贴在左边或右边)或自由摆放(停在松手处),位置记在本机;
 * 点它在旁边展开浮层面板(手机仍是底部抽屉);拖回顶栏就放回去。设置菜单里也能切换,不会拖也能用。
 */
import type { PersonaView } from "@actiwave/api";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { assistantDock, useAssistantDock } from "@/lib/assistant-dock";
import { BUBBLE, belowHeader, bubbleRect, dropPos, inHeader, type Viewport } from "@/lib/assistant-float";
import { PersonaAvatar } from "./assistant-parts";

/** 拖动超过这么多像素才算拖,不然是点 */
const DRAG_SLOP = 6;

function measure(): Viewport {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const nav = document.querySelector<HTMLElement>(".site-nav");
  const top = nav ? Math.max(0, Math.round(nav.getBoundingClientRect().bottom)) : 64;
  const bar = document.querySelector<HTMLElement>(".project-tabbar");
  const bottom = bar && getComputedStyle(bar).display !== "none" ? Math.max(0, Math.round(h - bar.getBoundingClientRect().top)) : 0;
  return { w, h, top, bottom };
}

/** 窗口大小、顶栏高度、底部标签栏变了都重新量 */
export function useFloatViewport(): Viewport | null {
  const [vp, setVp] = useState<Viewport | null>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setVp((old) => {
          const next = measure();
          return old && old.w === next.w && old.h === next.h && old.top === next.top && old.bottom === next.bottom ? old : next;
        }),
      );
    };
    update();
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
    };
  }, []);
  return vp;
}

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 760px)");
    const update = () => setPhone(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return phone;
}

interface DragState {
  id: number;
  startX: number;
  startY: number;
  moved: boolean;
}

/**
 * 按住拖动:没拖过 DRAG_SLOP 像素算点(交给 onClick),拖过了跟着指针走,松手时回调指针位置。
 * 拖动过的这一下吞掉随后的 click。
 * 指针被浏览器收走(lostpointercapture 而没有 pointerup,比如拖到一半切了窗口)按取消算,不留半截拖动。
 */
function usePointerDrag(opts: { onMove: (p: { x: number; y: number }) => void; onDrop: (p: { x: number; y: number }) => void; onStart?: () => void; onCancel?: () => void }) {
  const drag = useRef<DragState | null>(null);
  const swallowClick = useRef(false);
  const handlers = {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      // 上一次拖完没等来 click(松手处不在按钮上时浏览器可能不发):别把这一次的点击吞掉
      swallowClick.current = false;
      drag.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, moved: false };
      // 一按下就接住指针(P-140):拖得快时指针一下就离开了按钮,不接住就收不到后面的移动。
      // 不让浏览器起原生拖放和选字:不然从侧边栏链接上方拖过去时浏览器会去拖那条链接,把这次拖动取消掉(点击照样触发)
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_SLOP) return;
        d.moved = true;
        opts.onStart?.();
      }
      e.preventDefault();
      opts.onMove({ x: e.clientX, y: e.clientY });
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      drag.current = null;
      if (!d || d.id !== e.pointerId || !d.moved) return;
      swallowClick.current = true;
      opts.onDrop({ x: e.clientX, y: e.clientY });
    },
    onPointerCancel: () => {
      const moved = drag.current?.moved;
      drag.current = null;
      if (moved) opts.onCancel?.();
    },
    // pointerup 之后也会来一次(那时 drag 已经清掉);没有 pointerup 就被收走时按取消算
    onLostPointerCapture: (e: ReactPointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId) return;
      drag.current = null;
      if (d.moved) opts.onCancel?.();
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (!swallowClick.current) return;
      swallowClick.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    // 触屏上按住拖动时别让页面跟着滚
    style: { touchAction: "none" as const },
  };
  return handlers;
}

/** 拖动中跟着指针的图标,带一句松手会怎样 */
function DragGhost({ persona, point, hint }: { persona: PersonaView; point: { x: number; y: number }; hint: string }) {
  return createPortal(
    <div className="asst-drag-ghost" style={{ left: point.x - BUBBLE / 2, top: point.y - BUBBLE / 2 }} aria-hidden>
      <span className="asst-float-face">
        <PersonaAvatar persona={persona} size={36} />
      </span>
      <span className="asst-drag-hint">{hint}</span>
    </div>,
    document.body,
  );
}

/**
 * 顶栏入口的拖动:往下拖出顶栏松手就变成浮动图标,落在松手的那一边;没拖出顶栏松手就当什么都没发生。
 * 返回给入口按钮用的事件处理,和拖动中要画的影子。
 */
export function useEntryDrag(persona: PersonaView | undefined) {
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  const handlers = usePointerDrag({
    onMove: setPoint,
    onDrop: (p) => {
      setPoint(null);
      const vp = measure();
      if (!belowHeader(p, vp)) return;
      const mode = assistantDock.get().floatMode;
      assistantDock.place(mode, dropPos(p, vp, mode));
    },
    onCancel: () => setPoint(null),
  });
  const ghost =
    point && persona ? <DragGhost persona={persona} point={point} hint={belowHeader(point, measure()) ? "松开后转为浮动图标" : "向下拖到页面中"} /> : null;
  return { handlers, ghost, dragging: point !== null };
}

/** 浮动图标:点开 / 收起面板,按住拖到别处,拖回顶栏放回去 */
export function AssistantBubble({ persona, hidden }: { persona: PersonaView; hidden?: boolean }) {
  const dock = useAssistantDock();
  const vp = useFloatViewport();
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);
  // 拖到一半图标没了(离开作品、小秘书被关掉):别让顶栏一直留着「放回顶栏」的空位
  useEffect(() => () => assistantDock.setDragging(false), []);
  const handlers = usePointerDrag({
    onStart: () => assistantDock.setDragging(true),
    onMove: setPoint,
    onDrop: (p) => {
      setPoint(null);
      const now = measure();
      const mode = assistantDock.get().floatMode;
      if (inHeader(p, now)) assistantDock.place("header");
      else assistantDock.place(mode, dropPos(p, now, mode));
    },
    onCancel: () => {
      setPoint(null);
      assistantDock.setDragging(false);
    },
  });
  if (!vp) return null;
  const key = mac ? "⌘J" : "Ctrl+J";
  const rect = bubbleRect(dock.float, vp, dock.floatMode);
  const backToHeader = point !== null && inHeader(point, vp);
  const style = point ? { left: point.x - BUBBLE / 2, top: point.y - BUBBLE / 2 } : { left: rect.x, top: rect.y };
  return (
    <button
      type="button"
      className={`asst-float-btn${dock.open ? " open" : ""}${dock.busy && !dock.open ? " busy" : ""}${point ? " dragging" : ""}${backToHeader ? " to-header" : ""}`}
      style={{ ...style, ...handlers.style }}
      hidden={hidden}
      aria-pressed={dock.open}
      aria-label={`小秘书（${key}）${dock.busy && !dock.open ? "，正在回答" : ""}${dock.waiting && !dock.open ? "，有新回答" : ""}`}
      title={`${dock.open ? "收起" : "打开"}小秘书（${key}）· 按住可拖动，拖回顶栏即恢复`}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.onPointerUp}
      onPointerCancel={handlers.onPointerCancel}
      onLostPointerCapture={handlers.onLostPointerCapture}
      onClickCapture={handlers.onClickCapture}
      onClick={() => assistantDock.toggle()}
    >
      <span className="asst-float-face">
        <PersonaAvatar persona={persona} size={40} />
        {dock.waiting && !dock.open && <span className="asst-entry-dot" aria-hidden />}
      </span>
      {backToHeader && <span className="asst-drag-hint">松开后放回顶栏</span>}
    </button>
  );
}
