"use client";

/**
 * 剧情的三种看法(ADR-095):章节路线(玩家怎么选下一章)、画布(一章里的分镜怎么接)、路径表(全部走法)。放在标题那一行。
 * 三个各是一页,过去之前先问没保存的改动;storyline 带上现在看的那条线,换一种看法还是同一条。
 */
import { useRouter } from "next/navigation";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { Tabs } from "./tabs";

export type StoryView = "route" | "canvas" | "paths";
const PAGE: Record<StoryView, string> = { route: "route", canvas: "graph", paths: "paths" };

export function StoryTabs({ projectId, value, storyline }: { projectId: string; value: StoryView; storyline?: string }) {
  const router = useRouter();
  const go = async (view: StoryView) => {
    if (view === value || !(await confirmNavigation())) return;
    router.push(`/create/projects/${projectId}/${PAGE[view]}${storyline ? `?storyline=${encodeURIComponent(storyline)}` : ""}`);
  };
  return (
    <Tabs<StoryView>
      className="canvas-view-switch"
      label="剧情的看法"
      value={value}
      onChange={(v) => void go(v)}
      items={[
        { value: "route", label: "章节路线", title: "玩家走完一章，接下来能去哪几章" },
        { value: "canvas", label: "画布", title: "一章里的分镜和选项怎么接" },
        { value: "paths", label: "路径表", title: "列出玩家的全部走法，看每条路走到哪里" },
      ]}
    />
  );
}
