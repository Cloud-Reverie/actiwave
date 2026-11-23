"use client";

/**
 * 画布共用的 React Flow 小部件。分支图的节点与轨道在 scroll-flow.tsx（剧情长卷，ADR-053）。
 */
import { useReactFlow } from "@xyflow/react";
import { useEffect } from "react";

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
