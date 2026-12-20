import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_FLOAT, readFloatPlacement, type FloatPos } from "./assistant-float";

/**
 * 小秘书面板的开关(ADR-086,界面见设计稿):顶栏入口、⌘J / Ctrl+J、面板里的收起按钮共用一份状态,记在本机。
 * shown = 面板此刻真的显示着(只在作品里显示);侧边栏据此在窄桌面自动收成图标栏,资产栏据此让位。
 * busy / waiting 给顶栏入口用:收起时她还在干活显示转圈,有结果等你看显示小圆点。
 * placement:图标放在顶栏(面板在右侧一列)还是浮在页面上(点图标在旁边展开浮层面板,不挤开页面);
 * 从顶栏把图标往下拖就变成浮动的,拖回顶栏就放回去,位置记在本机。dragging = 浮动图标正在被拖(顶栏显示放回去的位置)。
 * shown 只在顶栏形态下为真:浮层面板盖在页面上,侧边栏和资产栏不用让位。
 */
export type AssistantPlacement = "header" | "float";
export interface AssistantDockState {
  open: boolean;
  shown: boolean;
  busy: boolean;
  waiting: boolean;
  placement: AssistantPlacement;
  float: FloatPos;
  dragging: boolean;
}

const KEY = "actiwave.assistant.open";
const PLACE_KEY = "actiwave.assistant.placement";
export const DOCK_EVENT = "actiwave:assistant-dock";

let state: AssistantDockState = { open: false, shown: false, busy: false, waiting: false, placement: "header", float: DEFAULT_FLOAT, dragging: false };
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const placed = readFloatPlacement(localStorage.getItem(PLACE_KEY));
    state = { ...state, open: localStorage.getItem(KEY) === "1", placement: placed.placement, float: placed.pos };
  } catch {
    // 无痕模式等读不到本机存储:按收起
  }
}

function set(patch: Partial<AssistantDockState>) {
  load();
  const next = { ...state, ...patch };
  if ((Object.keys(next) as Array<keyof AssistantDockState>).every((k) => next[k] === state[k])) return;
  if (patch.placement !== undefined || patch.float !== undefined) {
    try {
      localStorage.setItem(PLACE_KEY, JSON.stringify({ placement: next.placement, ...next.float }));
    } catch {
      // 记不住也不影响这一次
    }
  }
  const layoutChanged = next.shown !== state.shown;
  state = next;
  if (patch.open !== undefined) {
    try {
      localStorage.setItem(KEY, patch.open ? "1" : "0");
    } catch {
      // 记不住也不影响这一次
    }
  }
  for (const l of [...listeners]) l();
  if (layoutChanged) window.dispatchEvent(new Event(DOCK_EVENT));
}

export const assistantDock = {
  get: (): AssistantDockState => {
    load();
    return state;
  },
  setOpen: (open: boolean) => set(open ? { open, waiting: false } : { open }),
  toggle: () => assistantDock.setOpen(!assistantDock.get().open),
  setShown: (shown: boolean) => set({ shown }),
  setActivity: (activity: { busy?: boolean; waiting?: boolean }) => set(activity),
  /** 图标放到顶栏,或浮到页面上的某个位置(不给位置就用上次的) */
  place: (placement: AssistantPlacement, float?: FloatPos) => set({ placement, ...(float ? { float } : {}), dragging: false }),
  setDragging: (dragging: boolean) => set({ dragging }),
};

const SERVER: AssistantDockState = { open: false, shown: false, busy: false, waiting: false, placement: "header", float: DEFAULT_FLOAT, dragging: false };

export function useAssistantDock(): AssistantDockState {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    assistantDock.get,
    () => SERVER,
  );
}

/** ⌘J(Mac)/ Ctrl+J(其他):输入法组字时不算 */
export function isDockShortcut(e: KeyboardEvent): boolean {
  return (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !e.isComposing && e.key.toLowerCase() === "j";
}

/** 桌面上小秘书面板占的一列有多宽;收起、或在折叠屏和手机上盖在内容上时为 0(资产栏据此让位) */
export function useAssistantDockWidth(): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(".assistant-dock:not([hidden])");
        setWidth(el && getComputedStyle(el).position !== "fixed" ? Math.round(el.getBoundingClientRect().width) : 0);
      });
    };
    measure();
    window.addEventListener(DOCK_EVENT, measure);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener(DOCK_EVENT, measure);
      window.removeEventListener("resize", measure);
    };
  }, []);
  return width;
}
