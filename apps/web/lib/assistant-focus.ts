import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { AssistantCue, AssistantCueItem, AssistantCueKind } from "@actiwave/api";
import { langName } from "./localization";
import { pageCue } from "./assistant-view";

/**
 * 小秘书的「当前」(ADR-086):创作者停在哪里、选中了什么、在改哪种译文。
 * 各页面用 useAssistantFocus 报上此刻看得见的选中,输入框上的标签和发给小秘书的界面线索都从这一份来,两边不会对不上。
 * 规矩:只报界面上看得见的选中(画布上亮着的、网址上记着的);没选就不报,不替创作者猜。
 * 发出去的只有标识,名字和第几拍由服务端按最新的作品查(packages/assistant 的 cue.ts);这里的 label 只给标签用。
 */
export interface Named {
  id: string;
  label: string;
}
export interface FocusItem extends Named {
  kind: AssistantCueKind;
  /** 不在打开着的那一镜里时(画面与视频页挑的拍)带上是哪一镜 */
  shot?: string;
}
export interface AssistantFocus {
  storyline?: Named | null;
  /** 剧情画布「只看本章」 */
  chapter?: Named | null;
  /** 打开着的分镜画布 */
  shot?: Named | null;
  selected?: FocusItem[];
  /** 正在编辑的译文语言;原文为 null */
  language?: string | null;
}

export interface FocusView {
  /** 标签上的字,如「剧情 · 改译」 */
  label: string;
  /** 悬停标签看到的完整说明:发送时带上的每一项 */
  detail: string;
  /** 随消息发出去的线索 */
  cue: AssistantCue;
  /** 位置变没变(点了 × 之后,变了才重新显示) */
  key: string;
}

const COUNTED: Partial<Record<AssistantCueKind, string>> = { shot: "个分镜", ending: "个分镜", beat: "拍" };

/** 选中的合成一句:一个写名字,几个写数量 */
function selectedLabel(items: FocusItem[]): string | null {
  if (items.length <= 1) return items[0]?.label ?? null;
  const units = new Set(items.map((i) => COUNTED[i.kind] ?? "项"));
  return `${items.length} ${units.size === 1 ? [...units][0] : "项"}`;
}

/** 当前页面 + 这一页报上来的选中 → 标签和线索;认不出的页面为 null(什么都不带) */
export function focusView(pathname: string | null | undefined, focus: AssistantFocus | null): FocusView | null {
  const page = pageCue(pathname);
  if (!page) return null;
  const { storyline, chapter, shot, language } = focus ?? {};
  const selected = focus?.selected ?? [];
  const what = selectedLabel(selected);
  const lang = language ? `${langName(language)}译文` : null;
  const cue: AssistantCue = {
    page,
    ...(storyline ? { storyline: storyline.id } : {}),
    ...(chapter ? { chapter: chapter.id } : {}),
    ...(shot ? { shot: shot.id } : {}),
    ...(selected.length ? { selected: selected.map(({ kind, id, shot: at }): AssistantCueItem => ({ kind, id, ...(at ? { shot: at } : {}) })) } : {}),
    ...(language ? { language } : {}),
  };
  const detail = [
    `页面：${page}`,
    storyline && `剧情线：${storyline.label}`,
    chapter && `${page === "章节路线" ? "选中" : "只看"}：${chapter.label}`,
    shot && `分镜：${shot.label}`,
    selected.length > 0 && `选中：${selected.map((i) => i.label).join("、")}`,
    lang && `正在编辑：${lang}`,
  ].filter(Boolean);
  return {
    label: [page, shot?.label, what ?? chapter?.label, lang].filter(Boolean).join(" · "),
    detail: `发送时一起告诉小秘书\n${detail.join("\n")}`,
    cue,
    key: JSON.stringify(cue),
  };
}

// ---------- 页面报上来的那一份 ----------

interface Published {
  owner: symbol;
  path: string;
  focus: AssistantFocus;
}
let published: Published | null = null;
const listeners = new Set<() => void>();
const publish = (next: Published | null) => {
  published = next;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** 页面报上此刻的位置和选中;值没变不重报,离开这一页就收回。数据还没读到时传 null */
export function useAssistantFocus(focus: AssistantFocus | null) {
  const path = usePathname();
  const owner = useRef<symbol>(undefined);
  owner.current ??= Symbol("assistant-focus");
  const value = focus && path ? JSON.stringify(focus) : null;
  useEffect(() => {
    const me = owner.current!;
    if (value && path) publish({ owner: me, path, focus: JSON.parse(value) as AssistantFocus });
    else if (published?.owner === me) publish(null);
  }, [value, path]);
  useEffect(
    () => () => {
      if (published?.owner === owner.current) publish(null);
    },
    [],
  );
}

/** 面板用:这一页此刻的标签和线索(切页时上一页报的还没收回,按网址对不上就不用) */
export function useFocusView(pathname: string | null): FocusView | null {
  const now = useSyncExternalStore(subscribe, () => published, () => null);
  const focus = now && now.path === pathname ? now.focus : null;
  return useMemo(() => focusView(pathname, focus), [pathname, focus]);
}
