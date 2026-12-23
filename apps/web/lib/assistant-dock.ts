import { useEffect, useState, useSyncExternalStore } from "react";
import { DEFAULT_FLOAT, readFloatPlacement, type FloatMode, type FloatPos, type Placement } from "./assistant-float";

/**
 * 小秘书面板的开关(ADR-086,界面见设计稿):顶栏入口、⌘J / Ctrl+J、面板里的收起按钮共用一份状态,记在本机。
 * hosted = 这一页挂着小秘书(作品里、创作端其他页和 Wiki;小秘书没开放时为假),顶栏据此显示入口。
 * shown = 面板此刻真的显示着;侧边栏据此在窄桌面自动收成图标栏,资产栏据此让位。
 * busy / waiting 给顶栏入口用:收起时她还在干活显示转圈,有结果等你看显示小圆点。
 * placement:图标固定在顶栏(面板在右侧一列)、吸附屏幕边缘或自由摆放(后两种浮在页面上,点图标在旁边展开浮层面板,不挤开页面);
 * 从顶栏把图标往下拖就变成浮动的(用 floatMode:最近一次选的浮法),拖回顶栏就放回去,位置记在本机。
 * dragging = 浮动图标正在被拖(顶栏显示放回去的位置)。
 * shown 只在顶栏形态下为真:浮层面板盖在页面上,侧边栏和资产栏不用让位。
 */
export type AssistantPlacement = Placement;

/** 图标位置的三种选择(面板设置菜单和小秘书区设置页共用) */
export const PLACEMENTS: { id: AssistantPlacement; title: string; text: string }[] = [
  { id: "header", title: "固定在顶栏", text: "入口位于顶栏「开始创作」左侧，打开后面板停靠在页面右侧。" },
  { id: "edge", title: "吸附屏幕边缘", text: "浮动图标松手后自动贴靠屏幕左侧或右侧边缘，上下位置保持不变。" },
  { id: "free", title: "自由摆放", text: "浮动图标停留在松手的位置，可放在页面任意处，不会自动贴边。" },
];
export interface AssistantDockState {
  open: boolean;
  hosted: boolean;
  shown: boolean;
  busy: boolean;
  waiting: boolean;
  placement: AssistantPlacement;
  /** 浮起来时用哪种浮法(在顶栏时记着上次的) */
  floatMode: FloatMode;
  float: FloatPos;
  dragging: boolean;
}

const KEY = "actiwave.assistant.open";
const PLACE_KEY = "actiwave.assistant.placement";
export const DOCK_EVENT = "actiwave:assistant-dock";

let state: AssistantDockState = { open: false, hosted: false, shown: false, busy: false, waiting: false, placement: "header", floatMode: "edge", float: DEFAULT_FLOAT, dragging: false };
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const placed = readFloatPlacement(localStorage.getItem(PLACE_KEY));
    state = { ...state, open: localStorage.getItem(KEY) === "1", placement: placed.placement, floatMode: placed.mode, float: placed.pos };
  } catch {
    // 无痕模式等读不到本机存储:按收起
  }
  // 别的标签页挪了图标(拖出来、放回顶栏、换了位置):这里跟着变,不然两边各记一份,对不上。
  // 只跟图标位置;面板开没开各标签页自己管。这一页正拖着时不打断。
  window.addEventListener("storage", (e) => {
    if (e.key !== PLACE_KEY || state.dragging) return;
    const placed = readFloatPlacement(e.newValue);
    set({ placement: placed.placement, floatMode: placed.mode, float: placed.pos }, false);
  });
}

const sameFloat = (a: FloatPos, b: FloatPos) => a.side === b.side && a.y === b.y && a.x === b.x;

/** persist = false:变化来自别的标签页写的本机存储,不再写回去 */
function set(patch: Partial<AssistantDockState>, persist = true) {
  load();
  const next = { ...state, ...patch };
  if (patch.float && sameFloat(patch.float, state.float)) next.float = state.float;
  if ((Object.keys(next) as Array<keyof AssistantDockState>).every((k) => next[k] === state[k])) return;
  if (persist && (patch.placement !== undefined || patch.float !== undefined || patch.floatMode !== undefined)) {
    try {
      localStorage.setItem(PLACE_KEY, JSON.stringify({ placement: next.placement, mode: next.floatMode, ...next.float }));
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
  setHosted: (hosted: boolean) => set({ hosted }),
  setShown: (shown: boolean) => set({ shown }),
  setActivity: (activity: { busy?: boolean; waiting?: boolean }) => set(activity),
  /** 图标放到顶栏,或按某种浮法浮到页面上的某个位置(不给位置就用上次的) */
  place: (placement: AssistantPlacement, float?: FloatPos) =>
    set({ placement, ...(placement !== "header" ? { floatMode: placement } : {}), ...(float ? { float } : {}), dragging: false }),
  setDragging: (dragging: boolean) => set({ dragging }),
};

const SERVER: AssistantDockState = { open: false, hosted: false, shown: false, busy: false, waiting: false, placement: "header", floatMode: "edge", float: DEFAULT_FLOAT, dragging: false };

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
