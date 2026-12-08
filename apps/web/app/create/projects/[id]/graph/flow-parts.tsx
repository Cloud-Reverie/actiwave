"use client";

/**
 * 画布共用的 React Flow 小部件。分支图的节点与轨道在 scroll-flow.tsx（剧情长卷，ADR-053）。
 */
import { useReactFlow, useStore } from "@xyflow/react";
import { useEffect } from "react";
import type { Insets, Size, Viewport } from "./viewport";

/** 把 fitView 动作递给 Provider 外的页面层(整图入屏/单节点定位共用;
 *  nodes 指定节点子集时仅框选这些节点,如变量卡点主角头像定位剧情线卡) */
export type FitViewAction = (opts?: {
  padding?: number;
  duration?: number;
  nodes?: Array<{ id: string }>;
  maxZoom?: number;
}) => void;

export function FitViewBridge({ fitViewRef }: { fitViewRef: React.RefObject<FitViewAction | null> }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    fitViewRef.current = (opts) => {
      fitView(opts);
    };
  }, [fitView, fitViewRef]);
  return null;
}

/** 视口动作(剧情分支画布,ADR-065):默认视图、整图入屏都按算好的视口直接设,不走 fitView 的比例边距 */
export interface ViewportActions {
  set: (viewport: Viewport, opts?: { duration?: number }) => void;
  /** 画布容器(量控件占位用) */
  root: () => HTMLElement | null;
}

export function ViewportBridge({
  actionsRef,
  onSize,
}: {
  actionsRef: React.RefObject<ViewportActions | null>;
  onSize: (size: Size) => void;
}) {
  const { setViewport } = useReactFlow();
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const domNode = useStore((s) => s.domNode);
  useEffect(() => {
    actionsRef.current = {
      set: (viewport, opts) => void setViewport(viewport, opts),
      root: () => domNode,
    };
  }, [setViewport, domNode, actionsRef]);
  useEffect(() => {
    if (width > 0 && height > 0) onSize({ w: width, h: height });
  }, [width, height, onSize]);
  return null;
}

/**
 * 平台控件在画布上下占去的像素,按实际 DOM 量:上沿取航标岛、编辑岛与章节筛选的下边,
 * 下沿取进度岛与视图岛的上边(浮岛见 ADR-071)。检查器、图例、未接入面板这类可开合的浮层不算,概览条由调用方另加。
 */
export function stageInsets(root: HTMLElement | null): Insets {
  const fallback = { top: 150, right: 0, bottom: 72, left: 0 };
  if (!root) return fallback;
  const box = root.getBoundingClientRect();
  if (box.height === 0) return fallback;
  const bottomOf = (sel: string) => [...root.querySelectorAll<HTMLElement>(sel)].map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0);
  const nav = [...document.querySelectorAll<HTMLElement>(".isl-nav")].map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0);
  const tops = [...bottomOf(".react-flow__panel.top.left, .isl-edit"), ...nav];
  const bottoms = bottomOf(".isl-progress, .isl-view");
  return {
    top: tops.length ? Math.max(...tops.map((r) => r.bottom)) - box.top : fallback.top,
    right: 0,
    bottom: bottoms.length ? box.bottom - Math.min(...bottoms.map((r) => r.top)) : fallback.bottom,
    left: 0,
  };
}
