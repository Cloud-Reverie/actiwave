"use client";

/**
 * 分镜画布(画布栈第三层,ADR-017 框架占位):
 * 双击分支图上的分镜卡下钻至此;左上角悬浮球返回/切换画布。
 * 拍级时间轴(bg/立绘/台词/镜头 beats)编辑器是下一阶段,这里先落
 * 分镜标题/意图与 beats 只读展示,验证栈导航与下钻/返回动效。
 */
import { useCreatorProjectGraph } from "@actiwave/api/react";
import { useParams } from "next/navigation";
import { Loading } from "@/components/loading";
import { CanvasStackNav } from "@/components/canvas-stack";

export default function ShotCanvasPage() {
  const params = useParams<{ id: string; shotId: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const shotId = typeof params?.shotId === "string" ? params.shotId : "";
  const { data, isLoading, isError } = useCreatorProjectGraph(id);

  const shot = data?.shots.find((s) => s.id === shotId) ?? null;

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError || !data)
    return (
      <main className="admin-content">
        <p className="form-error">分镜加载失败,请返回重试</p>
      </main>
    );

  return (
    <div className="graph-page">
      {/* 球在画布容器之外:转场组独立于 canvas-stage,不随画布收放 */}
      <CanvasStackNav titles={{ shot: shot?.title ?? "分镜" }} />
      <div className="graph-canvas">
        <div className="graph-empty">
          <h3>{shot ? shot.title : shotId}</h3>
          {shot?.intent && <p className="hint">{shot.intent}</p>}
          <p className="graph-panel-hint">拍级时间轴编辑器(背景/立绘/台词/镜头)即将上线。</p>
        </div>
      </div>
    </div>
  );
}
