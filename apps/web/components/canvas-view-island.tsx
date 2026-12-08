"use client";

/**
 * 视图岛（ADR-071，右下）：缩小 · 缩放读数 · 放大 | 适应画布 · 定位 · 图例 · 小地图。
 * 取代 React Flow 默认的 Controls 与 MiniMap。必须放在 <ReactFlow> 内部（读视口）。
 */
import { useReactFlow, useStore } from "@xyflow/react";
import type { ReactNode } from "react";
import { Island, IslandButton, IslandSep } from "./canvas-island";

export function ViewIsland({
  onFit,
  onLocate,
  legendOpen,
  onLegend,
  legendLabel = "图例",
  minimapOpen,
  onMinimap,
  children,
}: {
  onFit: () => void;
  onLocate?: () => void;
  legendOpen?: boolean;
  onLegend?: () => void;
  /** 图例按钮的名字(作品结构画布叫「使用说明」) */
  legendLabel?: string;
  minimapOpen?: boolean;
  onMinimap?: () => void;
  /** 岛尾部附加按钮 */
  children?: ReactNode;
}) {
  const { zoomIn, zoomOut } = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  const minZoom = useStore((s) => s.minZoom);
  const maxZoom = useStore((s) => s.maxZoom);
  return (
    <Island className="isl-view" role="toolbar" aria-label="视图">
      <IslandButton
        icon="minus"
        aria-label="缩小"
        disabled={zoom <= minZoom + 1e-3}
        onClick={() => void zoomOut({ duration: 160 })}
      />
      <span className="isl-zoom" aria-live="polite" aria-label={`缩放 ${Math.round(zoom * 100)}%`}>
        {Math.round(zoom * 100)}%
      </span>
      <IslandButton
        icon="plus"
        aria-label="放大"
        disabled={zoom >= maxZoom - 1e-3}
        onClick={() => void zoomIn({ duration: 160 })}
      />
      <IslandSep />
      <IslandButton icon="fit" aria-label="适应画布：整张图放进视口" onClick={onFit} />
      {onLocate && <IslandButton icon="locate" aria-label="定位：把当前分镜移到视口中央" onClick={onLocate} />}
      {onLegend && (
        <IslandButton icon="info" aria-label={legendLabel} aria-pressed={Boolean(legendOpen)} onClick={onLegend} />
      )}
      {onMinimap && (
        <IslandButton icon="minimap" aria-label="小地图" aria-pressed={Boolean(minimapOpen)} onClick={onMinimap} />
      )}
      {children}
    </Island>
  );
}
