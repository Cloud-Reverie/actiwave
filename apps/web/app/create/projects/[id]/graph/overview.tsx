"use client";

/**
 * 长卷概览条(ADR-065,平台层):整条长卷的缩略,节点按章节着色,框出当前视口;
 * 点击跳到该处,拖动视口框连续浏览,左右方向键翻屏。整图已在视口里时不出现。
 * 自绘 SVG 而不用 React Flow 的 MiniMap:MiniMap 是固定比例的方框,装不下 20:1 的横带,也画不了轨道。
 */
import type { ScrollModel } from "@actiwave/story-map";
import { useReactFlow, useStore } from "@xyflow/react";
import { useMemo, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { centerOn, containsBox, contentBox, overviewScale, visibleBox, type Box } from "./viewport";

/** 缩略图的最大高度;宽度见 overviewWidth */
const MAX_H = 40;
/** 概览条连同间距占的高度(默认视图的下边距要把它算进去) */
export const OVERVIEW_RESERVE = 60;

/**
 * 缩略图最大宽度:居中时两侧各给左下面板、右下圆按钮留 320;
 * 收进右下角(窄画布)时左边给未接入、走不到提示留 300,手机上几乎占满宽度。
 */
export function overviewWidth(stageWidth: number, docked: boolean): number {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (!docked) return clamp(stageWidth - 640, 220, 760);
  return stageWidth < 640 ? clamp(stageWidth - 48, 160, 600) : clamp(stageWidth - 340, 200, 520);
}

export function ScrollOverview({
  model,
  colorOf,
  docked,
}: {
  model: ScrollModel<unknown> | null;
  colorOf: (nodeId: string) => string | undefined;
  /** 收进右下角(窄画布) */
  docked: boolean;
}) {
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const { setViewport, getViewport } = useReactFlow();
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  const box = useMemo<Box | null>(() => {
    if (!model || model.nodes.length === 0) return null;
    return contentBox(model.bounds);
  }, [model]);
  const geo = useMemo(() => (box ? overviewScale(box, overviewWidth(width, docked), MAX_H) : null), [box, width, docked]);

  // 静态部分(轨道与节点)只随模型变,拖动视口时不重算
  const thumb = useMemo(() => {
    if (!model || !box || !geo) return null;
    const { scale } = geo;
    const px = (x: number) => (x - box.x) * scale;
    const py = (y: number) => (y - box.y) * scale;
    return (
      <g>
        {model.tracks
          .filter((t) => t.kind !== "trunk")
          .map((t) => (
            <polyline key={t.id} className="scroll-overview-track" points={t.points.map((p) => `${px(p.x)},${py(p.y)}`).join(" ")} />
          ))}
        {model.nodes.map((n) => {
          const fill = colorOf(n.id);
          const style = fill ? { fill } : undefined;
          const dim = n.reachable ? "" : " orphan";
          if (n.kind === "shot") {
            const w = Math.max(3, n.rect.w * scale);
            const h = Math.max(2, n.rect.h * scale);
            return <rect key={n.id} className={`scroll-overview-node${dim}`} style={style} x={px(n.center.x) - w / 2} y={py(n.center.y) - h / 2} width={w} height={h} rx={1} />;
          }
          const r = Math.max(2, (n.rect.w / 2) * scale);
          return <circle key={n.id} className={`scroll-overview-node ${n.kind}${dim}`} style={style} cx={px(n.center.x)} cy={py(n.center.y)} r={r} />;
        })}
      </g>
    );
  }, [model, box, geo, colorOf]);

  if (!box || !geo || !thumb || width === 0 || height === 0) return null;
  const size = { w: width, h: height };
  const view = visibleBox({ x: tx, y: ty, zoom }, size);
  if (containsBox(view, box)) return null;

  const { scale } = geo;
  // 视口框夹在缩略图范围内(放大到很近时框太小,保底 6 像素宽)
  const vx0 = Math.max(0, (view.x - box.x) * scale);
  const vy0 = Math.max(0, (view.y - box.y) * scale);
  const vx1 = Math.min(geo.w, (view.x + view.w - box.x) * scale);
  const vy1 = Math.min(geo.h, (view.y + view.h - box.y) * scale);
  const vw = Math.max(6, vx1 - vx0);
  const vh = Math.max(4, vy1 - vy0);
  const progress = box.w > view.w ? Math.round((Math.min(Math.max(0, view.x - box.x), box.w - view.w) / (box.w - view.w)) * 100) : 0;

  const toGraph = (e: PointerEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    return { x: box.x + (e.clientX - r.left) / scale, y: box.y + (e.clientY - r.top) / scale };
  };
  const jump = (cx: number, cy: number, duration: number) => {
    const now = getViewport();
    const visible = visibleBox(now, size);
    // 图比视口矮时纵向不动,只横向浏览
    void setViewport(centerOn(now, size, cx, visible.h < box.h ? cy : undefined), { duration });
  };
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const g = toGraph(e);
    const c = { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const inside = g.x >= view.x && g.x <= view.x + view.w && g.y >= view.y && g.y <= view.y + view.h;
    // 按在视口框里:拖着框走;按在别处:先跳过去,再跟手
    drag.current = inside ? { dx: c.x - g.x, dy: c.y - g.y } : { dx: 0, dy: 0 };
    if (!inside) jump(g.x, g.y, 180);
  };
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    const g = toGraph(e);
    jump(g.x + drag.current.dx, g.y + drag.current.dy, 0);
  };
  const endDrag = () => {
    drag.current = null;
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const now = getViewport();
    const visible = visibleBox(now, size);
    const cx = visible.x + visible.w / 2;
    const step = visible.w * 0.8;
    const target =
      e.key === "ArrowRight" ? cx + step : e.key === "ArrowLeft" ? cx - step : e.key === "Home" ? box.x + visible.w / 2 : e.key === "End" ? box.x + box.w - visible.w / 2 : null;
    if (target === null) return;
    e.preventDefault();
    void setViewport(centerOn(now, size, target), { duration: 220 });
  };

  return (
    <div className="scroll-overview">
      <svg
        ref={svgRef}
        width={geo.w}
        height={geo.h}
        viewBox={`0 0 ${geo.w} ${geo.h}`}
        role="slider"
        tabIndex={0}
        aria-label="长卷概览：点击或拖动跳转，左右方向键翻屏"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
        aria-valuetext={`横向位置 ${progress}%`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
      >
        {thumb}
        <rect className="scroll-overview-view" x={Math.min(vx0, geo.w - vw)} y={Math.min(vy0, geo.h - vh)} width={vw} height={vh} rx={3} />
      </svg>
    </div>
  );
}
