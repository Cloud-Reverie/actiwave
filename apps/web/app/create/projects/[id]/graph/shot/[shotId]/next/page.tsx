"use client";

/**
 * 新分镜页的路由(和旧分镜页并存到第 2B 期的切换,地址多一段 /next)。
 * 换一镜时整页重建(会话、撤销栈都是这一镜的)。
 */
import { Suspense } from "react";
import { useParams } from "next/navigation";
import { Loading } from "@/components/loading";
import { ShotCanvasPage } from "./shot-canvas";

export default function NextShotPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ShotRoute />
    </Suspense>
  );
}

function ShotRoute() {
  const p = useParams<{ id: string; shotId: string }>();
  const id = typeof p?.id === "string" ? p.id : "";
  const shotId = typeof p?.shotId === "string" ? decodeURIComponent(p.shotId) : "";
  return <ShotCanvasPage key={`${id}:${shotId}`} projectId={id} shotId={shotId} />;
}
