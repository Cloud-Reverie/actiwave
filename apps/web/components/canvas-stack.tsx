"use client";

/**
 * 画布栈导航(ADR-017 框架):作品 → 分支图 → 分镜 的层级画布,左上角悬浮球可视化。
 * 关键设计:**栈是 URL 的函数**——层级已编码在路由里(/graph/shot/x ⊃ /graph ⊃ /project/id),
 * 无需独立栈状态:当前 URL 推导栈,点球=导航,刷新/分享可无损重建。
 * 左→右:圆形后退(pop 到父画布)+ 每层一个悬浮球,当前层高亮。
 */
import { usePathname, useRouter } from "next/navigation";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { useCallback } from "react";
import { useTransitionRouter } from "next-view-transitions";

export type CanvasKind = "project" | "codex" | "graph" | "shot";

/** 画布四境(ADR-037 §6):创作过程即「凌波逐浪,梦起千章」的生长曲线。
 *  微澜=设定集(纯浪青)→ 波涛=剧情流(浪青→梦紫)→ 潮头=分镜(月金点睛);发布=千章在发布弹层。 */
const REALM: Record<CanvasKind, { name: string; sub: string } | null> = {
  project: null,
  codex: { name: "微澜", sub: "设定集" },
  graph: { name: "波涛", sub: "剧情流" },
  shot: { name: "潮头", sub: "分镜" },
};

export interface CanvasLayer {
  kind: CanvasKind;
  url: string; // 目标路由(点球/后退导航到这里)
  label: string; // 悬浮球 title
}

/** 从路径推导画布栈(仅在沉浸画布路由下非空;栈底是作品层) */
export function deriveCanvasStack(pathname: string): {
  layers: CanvasLayer[];
  depth: number;
} {
  // /create/projects/{id}[/graph[/shot/{shotId}] | /codex]
  const m = pathname.match(
    /^\/create\/projects\/([^/]+)(\/graph|\/codex)?(\/shot\/([^/]+))?\/?$/,
  );
  if (!m) return { layers: [], depth: -1 };
  const projectId = m[1]!;
  const branch = m[2]; // "/graph" | "/codex" | undefined
  const shotId = m[4];
  const layers: CanvasLayer[] = [
    { kind: "project", url: `/create/projects/${projectId}`, label: "作品" },
  ];
  if (branch === "/codex")
    layers.push({
      kind: "codex",
      url: `/create/projects/${projectId}/codex`,
      label: "设定集",
    });
  if (branch === "/graph")
    layers.push({
      kind: "graph",
      url: `/create/projects/${projectId}/graph`,
      label: "剧情流",
    });
  if (shotId)
    layers.push({
      kind: "shot",
      url: `/create/projects/${projectId}/graph/shot/${shotId}`,
      label: "分镜",
    });
  return { layers, depth: layers.length - 1 };
}

/** 写转场坐标对:expand 起点(--vt-x/y)与 collapse 终点(--vt-cx/cy),屏幕像素 */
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

/** 左上角悬浮球导航;画布栈每一层都渲染(含栈底作品画布)。
 *  转场方向感:离开的画布收进「后退球」,进入的画布从「目标层的球」扩散出来。 */
export function CanvasStackNav({
  titles,
}: {
  titles?: Partial<Record<CanvasKind, string>>;
}) {
  const pathname = usePathname() ?? "";
  const router = useTransitionRouter();
  const { layers, depth } = deriveCanvasStack(pathname);

  // 栈底(作品结构)的后退 = 离开画布栈,回上一级「作品概览」(作品列表 → 概览 → 结构)
  const parent =
    depth >= 1
      ? layers[depth - 1]!
      : { url: `${layers[0]?.url}/overview`, label: "作品概览" };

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
      const storyline = new URLSearchParams(window.location.search).get(
        "storyline",
      );
      if (target.pathname.endsWith("/graph") && storyline)
        target.searchParams.set("storyline", storyline);
      router.push(target.pathname + target.search);
    },
    [router],
  );

  if (depth < 0) return null;
  return (
    <div className="canvas-stack-nav">
      <button
        type="button"
        className="canvas-ball back"
        aria-label={`返回${parent.label}`}
        title={`返回${parent.label}`}
        onClick={(e) =>
          go(parent.url, {
            collapse: centerOf(e.currentTarget), // 当前画布收进后退球
            expand: document.querySelector(
              `.canvas-ball[data-layer="${depth - 1}"]`,
            )
              ? centerOf(
                  document.querySelector(
                    `.canvas-ball[data-layer="${depth - 1}"]`,
                  )!,
                )
              : centerOf(e.currentTarget), // 前一画布从它自己的球扩散
          })
        }
      >
        ←
      </button>
      {layers.map((layer, i) => (
        <button
          key={layer.url}
          type="button"
          data-layer={i}
          data-kind={layer.kind}
          className={`canvas-ball${i === depth ? " active" : ""}`}
          aria-label={titles?.[layer.kind] ?? layer.label}
          title={titles?.[layer.kind] ?? layer.label}
          onClick={(e) => {
            if (i === depth) return;
            go(layer.url, {
              expand: centerOf(e.currentTarget), // 进入的画布从被点球扩散
              collapse: centerOf(
                document.querySelector(
                  '.canvas-ball[data-layer="' + depth + '"]',
                ) ?? e.currentTarget,
              ), // 当前画布收进自己的球
            });
          }}
        >
          {layer.kind === "project"
            ? "作"
            : layer.kind === "codex"
              ? "设"
              : layer.kind === "graph"
                ? "剧"
                : "镜"}
        </button>
      ))}
      {REALM[layers[depth]!.kind] ? (
        <span
          className={`canvas-realm realm-${layers[depth]!.kind}`}
          aria-hidden
        >
          {REALM[layers[depth]!.kind]!.name}
          <em>{REALM[layers[depth]!.kind]!.sub}</em>
        </span>
      ) : null}
    </div>
  );
}
