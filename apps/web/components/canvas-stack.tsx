"use client";

/**
 * 画布栈导航（ADR-017，ADR-071 改为「航标岛」）：作品结构 → 剧情（画布或章节路线） → 分镜 的层级画布。
 * 关键设计：**栈是 URL 的函数**——层级已编码在路由里（/graph/shot/x ⊃ /graph ⊃ /project/id），
 * 无需独立栈状态：当前 URL 推导栈，点球=导航，刷新/分享可无损重建。
 * 航标岛从左到右：后退 | 祖先球 - - 当前层胶囊（▾ 切换同级） | 航线图（整棵画布树 + 最近）。
 * 「最近」只是快捷入口，不参与栈推导。
 */
import { useCreatorStorylines } from "@actiwave/api/react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTransitionRouter } from "next-view-transitions";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { IslandButton, IslandSep, useDismiss } from "./canvas-island";
import { IslandIcon, type IslandIconName } from "./icons";

import {
  LAYER,
  deriveCanvasStack,
  pushRecent,
  recentKey,
  recentOthers,
  type CanvasKind,
  type RecentEntry,
} from "@/lib/canvas-stack-path";

export { deriveCanvasStack, type CanvasKind, type CanvasLayer } from "@/lib/canvas-stack-path";

function readRecent(projectId: string): RecentEntry[] {
  try {
    const raw = window.sessionStorage.getItem(recentKey(projectId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((e): e is RecentEntry => typeof e?.href === "string" && typeof e?.label === "string")
      : [];
  } catch {
    return [];
  }
}

/** 跟着剧情线走的两层：章节路线与剧情画布，换线时留在同一种看法里 */
const onLine = (kind: CanvasKind) => kind === "graph" || kind === "route";

// ---------- 转场坐标 ----------

/** 写转场坐标对：expand 起点（--vt-x/y）与 collapse 终点（--vt-cx/cy），屏幕像素 */
function setTransitionPoints(
  expand?: { x: number; y: number } | null,
  collapse?: { x: number; y: number } | null,
) {
  const root = document.documentElement;
  if (expand) {
    root.style.setProperty("--vt-x", `${expand.x}px`);
    root.style.setProperty("--vt-y", `${expand.y}px`);
  }
  if (collapse) {
    root.style.setProperty("--vt-cx", `${collapse.x}px`);
    root.style.setProperty("--vt-cy", `${collapse.y}px`);
  }
}

const centerOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/** 当前层胶囊的屏幕中心：下钻时旧画布收进这里 */
export function currentLayerCenter(): { x: number; y: number } | null {
  const el = document.querySelector(".isl-nav .nav-current");
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 ? centerOf(el) : null;
}

export interface NavAction {
  key: string;
  label: string;
  icon?: IslandIconName;
  onSelect: () => void;
}

/**
 * 航标岛。每个画布栈页面渲染一次。
 * - actions：当前层胶囊 ▾ 菜单里的操作（如剧情的「改名」「画卷背景」）
 * - editor：给了就替换当前层胶囊（如改名输入框）
 * - trailing：岛尾部的附加控件（如「样式」按钮）
 * - variant="inline"：非画布页面放进页头
 * - compact：手机竖屏的收起形态，只留后退、当前层胶囊（只写副标题）与航线图，放进页头工作栏
 */
export function CanvasStackNav({
  titles,
  actions,
  editor,
  trailing,
  variant = "float",
  compact = false,
}: {
  titles?: Partial<Record<CanvasKind, string>>;
  actions?: NavAction[];
  editor?: ReactNode;
  trailing?: ReactNode;
  variant?: "float" | "inline";
  compact?: boolean;
}) {
  const pathname = usePathname() ?? "";
  const search = useSearchParams();
  const router = useTransitionRouter();
  const { layers, depth } = deriveCanvasStack(pathname);
  const base = layers[0]?.url ?? "";
  const projectId = base.split("/").pop() ?? "";
  const { data: storylinesView } = useCreatorStorylines(projectId);
  const lines = storylinesView?.storylines ?? [];
  const lineSlug = search?.get("storyline") ?? lines[0]?.slug ?? null;
  const lineTitle = lines.find((l) => l.slug === lineSlug)?.title ?? null;

  /** 每层胶囊/球上的副标题：剧情=当前线，分镜=分镜名 */
  const subOf = (kind: CanvasKind) =>
    onLine(kind) ? lineTitle ?? undefined : kind === "shot" ? titles?.shot : undefined;
  const fullName = (kind: CanvasKind) => {
    const sub = subOf(kind);
    return sub ? `${LAYER[kind].name} · ${sub}` : LAYER[kind].name;
  };

  // 栈底（作品结构）的后退 = 离开画布栈，回上一级「概览」（作品列表 → 概览 → 结构）
  const parent =
    depth >= 1
      ? { url: layers[depth - 1]!.url, label: fullName(layers[depth - 1]!.kind) }
      : { url: `${base}/overview`, label: "概览" };

  const go = useCallback(
    async (
      url: string,
      points: {
        expand?: { x: number; y: number } | null;
        collapse?: { x: number; y: number } | null;
      },
    ) => {
      if (!(await confirmNavigation())) return;
      setTransitionPoints(points.expand, points.collapse);
      const target = new URL(url, window.location.origin);
      const storyline = new URLSearchParams(window.location.search).get("storyline");
      if (/\/(graph|route)$/.test(target.pathname) && storyline && !target.searchParams.has("storyline"))
        target.searchParams.set("storyline", storyline);
      router.push(target.pathname + target.search);
    },
    [router],
  );

  // 记最近
  const current = layers[depth];
  const currentHref = current
    ? onLine(current.kind) && lineSlug
      ? `${current.url}?storyline=${encodeURIComponent(lineSlug)}`
      : current.url
    : "";
  const currentLabel = current ? fullName(current.kind) : "";
  const [recent, setRecent] = useState<RecentEntry[]>([]);
  useEffect(() => {
    if (!projectId || !currentHref) return;
    const next = pushRecent(readRecent(projectId), { href: currentHref, label: currentLabel });
    try {
      window.sessionStorage.setItem(recentKey(projectId), JSON.stringify(next));
    } catch {
      /* 隐私模式写不进去就不记 */
    }
    setRecent(next);
  }, [projectId, currentHref, currentLabel]);

  // 当前层胶囊菜单（同级切换 + 本层操作）与航线图
  const [menu, setMenu] = useState<"pill" | "tree" | null>(null);
  const anchor = useRef<HTMLElement>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const treeRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setMenu(null), []);
  useDismiss(menu !== null, close, anchor, menu === "tree" ? treeRef : pillRef);
  useEffect(() => {
    if (menu) anchor.current?.querySelector<HTMLButtonElement>(".isl-menu [role=menuitem]:not(:disabled)")?.focus();
  }, [menu]);

  if (depth < 0 || !current) return null;

  const siblings = onLine(current.kind) && lines.length > 1 ? lines : [];
  const hasMenu = siblings.length > 0 || (actions?.length ?? 0) > 0;
  const pillCenter = () => currentLayerCenter();
  const jump = (href: string) => {
    setMenu(null);
    void go(href, { collapse: pillCenter() });
  };

  const pillInner = (
    <>
      <IslandIcon name={LAYER[current.kind].icon} size={15} />
      {compact && subOf(current.kind) ? (
        <span title={currentLabel}>{subOf(current.kind)}</span>
      ) : (
        <span>
          <span className="isl-pill-layer">{LAYER[current.kind].name}</span>
          {subOf(current.kind) && <em>{subOf(current.kind)}</em>}
        </span>
      )}
    </>
  );

  return (
    <nav
      ref={anchor}
      className={`isl isl-nav${variant === "inline" ? " inline" : ""}${compact ? " compact" : ""}`}
      aria-label="画布层级"
    >
      <IslandButton
        icon="back"
        aria-label={`返回${parent.label}`}
        onClick={(e) => {
          const prevBall = document.querySelector(`.isl-ball[data-layer="${depth - 1}"]`);
          void go(parent.url, {
            collapse: centerOf(e.currentTarget), // 当前画布收进后退键
            expand: centerOf(prevBall ?? e.currentTarget), // 前一画布从它自己的球扩散
          });
        }}
      />
      <IslandSep />
      {!compact && layers.slice(0, depth).map((layer, i) => (
        <span key={layer.url} style={{ display: "contents" }}>
          <button
            type="button"
            className="isl-ball"
            data-layer={i}
            data-kind={layer.kind}
            aria-label={fullName(layer.kind)}
            title={fullName(layer.kind)}
            onClick={(e) =>
              void go(layer.url, {
                expand: centerOf(e.currentTarget), // 进入的画布从被点球扩散
                collapse: pillCenter(), // 当前画布收进自己的胶囊
              })
            }
          >
            <IslandIcon name={LAYER[layer.kind].icon} size={15} />
          </button>
          <span className="isl-route" aria-hidden />
        </span>
      ))}
      {editor ??
        (hasMenu ? (
          <span className="isl-anchor">
            <button
              ref={pillRef}
              type="button"
              className="isl-pill nav-current"
              data-layer={depth}
              data-kind={current.kind}
              aria-current="page"
              aria-haspopup="menu"
              aria-expanded={menu === "pill"}
              title={onLine(current.kind) ? "切换剧情线" : undefined}
              onClick={() => setMenu((m) => (m === "pill" ? null : "pill"))}
            >
              {pillInner}
              <IslandIcon name="chevron" size={14} className="isl-chev" />
            </button>
            {menu === "pill" && (
              <div className="isl-menu align-start dir-down" role="menu" aria-label={`${LAYER[current.kind].name}菜单`}>
                {siblings.length > 0 && <div className="isl-menu-heading">切换剧情线</div>}
                {siblings.map((l) => (
                  <button
                    key={l.slug}
                    type="button"
                    role="menuitem"
                    className={l.slug === lineSlug ? "current" : undefined}
                    aria-current={l.slug === lineSlug ? "true" : undefined}
                    onClick={() => {
                      if (l.slug === lineSlug) return setMenu(null);
                      jump(`${current.url}?storyline=${encodeURIComponent(l.slug)}`);
                    }}
                  >
                    <IslandIcon name={LAYER[current.kind].icon} />
                    <span>
                      <strong>{l.title}</strong>
                    </span>
                    {l.slug === lineSlug && <IslandIcon name="check" className="isl-menu-check" />}
                  </button>
                ))}
                {siblings.length > 0 && (actions?.length ?? 0) > 0 && <div className="isl-menu-sep" />}
                {actions?.map((a) => (
                  <button
                    key={a.key}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenu(null);
                      a.onSelect();
                    }}
                  >
                    {a.icon && <IslandIcon name={a.icon} />}
                    <span>
                      <strong>{a.label}</strong>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </span>
        ) : (
          <span
            className="isl-pill nav-current"
            data-layer={depth}
            data-kind={current.kind}
            aria-current="page"
            title={currentLabel}
          >
            {pillInner}
          </span>
        ))}
      <span className="isl-anchor">
        <IslandButton
          ref={treeRef}
          icon="tree"
          className="small"
          aria-label="航线图：整部作品的画布"
          aria-haspopup="menu"
          aria-expanded={menu === "tree"}
          on={menu === "tree"}
          onClick={() => setMenu((m) => (m === "tree" ? null : "tree"))}
        />
        {menu === "tree" && (
          <CanvasTree
            base={base}
            lines={lines}
            current={{ kind: current.kind, line: lineSlug }}
            recent={recentOthers(recent, currentHref)}
            onJump={jump}
          />
        )}
      </span>
      {trailing && !compact && (
        <>
          <IslandSep />
          {trailing}
        </>
      )}
    </nav>
  );
}

/** 航线图：整部作品的画布树，顶部一行「最近」 */
function CanvasTree({
  base,
  lines,
  current,
  recent,
  onJump,
}: {
  base: string;
  lines: { slug: string; title: string }[];
  current: { kind: CanvasKind; line: string | null };
  recent: RecentEntry[];
  onJump: (href: string) => void;
}) {
  const item = (key: string, href: string, icon: IslandIconName, label: string, isCurrent: boolean, depth: number) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      className={`depth-${depth}${isCurrent ? " current" : ""}`}
      aria-current={isCurrent ? "page" : undefined}
      onClick={() => (isCurrent ? undefined : onJump(href))}
    >
      <IslandIcon name={icon} />
      <span>
        <strong>{label}</strong>
      </span>
      {isCurrent && <IslandIcon name="check" className="isl-menu-check" />}
    </button>
  );
  const inGraph = current.kind === "graph";
  return (
    <div className="isl-menu isl-tree align-start dir-down" role="menu" aria-label="航线图">
      {recent.length > 0 && (
        <>
          <div className="isl-menu-heading">最近</div>
          <div className="isl-tree-recent">
            {recent.map((r) => (
              <button key={r.href} type="button" role="menuitem" title={r.label} onClick={() => onJump(r.href)}>
                {r.label}
              </button>
            ))}
          </div>
        </>
      )}
      <div className="isl-menu-heading">航线图</div>
      <ul>
        <li>
          {item("hub", base, LAYER.project.icon, LAYER.project.name, current.kind === "project", 0)}
          <ul>
            <li>{item("codex", `${base}/codex`, LAYER.codex.icon, LAYER.codex.name, current.kind === "codex", 1)}</li>
            <li>{item("route", `${base}/route`, LAYER.route.icon, LAYER.route.name, current.kind === "route", 1)}</li>
            <li>
              {item(
                "graph",
                `${base}/graph`,
                LAYER.graph.icon,
                LAYER.graph.name,
                inGraph && lines.length <= 1,
                1,
              )}
              {lines.length > 1 && (
                <ul>
                  {lines.map((l) => (
                    <li key={l.slug}>
                      {item(
                        `line-${l.slug}`,
                        `${base}/graph?storyline=${encodeURIComponent(l.slug)}`,
                        "graph",
                        l.title,
                        inGraph && current.line === l.slug,
                        2,
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          </ul>
        </li>
      </ul>
    </div>
  );
}
