"use client";

/**
 * 剧情的三种看法(ADR-093):大纲、画布、路径表。放在标题那一行。
 * 大纲和画布在同一页里切换(onView);路径表是另一页,过去之前先问没保存的改动。
 */
import { useRouter } from "next/navigation";
import { confirmNavigation } from "@/lib/unsaved-changes";
import { Tabs } from "./tabs";

export type StoryView = "outline" | "canvas" | "paths";

export function StoryTabs({ projectId, value, onView }: { projectId: string; value: StoryView; onView?: (view: "outline" | "canvas") => void }) {
  const router = useRouter();
  const go = async (view: StoryView) => {
    if (view === value) return;
    if (view !== "paths" && onView) return onView(view);
    if (!(await confirmNavigation())) return;
    router.push(`/create/projects/${projectId}/${view === "paths" ? "paths" : `graph?view=${view}`}`);
  };
  return (
    <Tabs<StoryView>
      className="canvas-view-switch"
      label="剧情的看法"
      value={value}
      onChange={(v) => void go(v)}
      items={[
        { value: "outline", label: "大纲" },
        { value: "canvas", label: "画布" },
        { value: "paths", label: "路径表", title: "列出玩家的全部选法，看每条路走到哪里" },
      ]}
    />
  );
}
