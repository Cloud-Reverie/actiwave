"use client";

/**
 * 看 Wiki 的人正在做哪部作品(ADR-094):取最近改过的那一部,文章里的按钮直接打开它的对应页面,
 * 首页按它做到哪一步推荐几篇。没登录、还不是创作者、一部作品都没有时为 null,页面照常显示。
 */
import { workSteps, type ProjectSummary, type WorkProgress } from "@actiwave/api";
import { useCan, useCreatorProjects, useWorkProgress } from "@actiwave/api/react";
import type { WorkPage } from "@actiwave/wiki";
import { useToken } from "@/lib/token";

export function useSignedIn(): boolean {
  return typeof useToken() === "string";
}

/** 最近改过的作品;total 是一共有几部 */
export function useCurrentWork(): { work: ProjectSummary; total: number } | null {
  const signedIn = useSignedIn();
  const creator = useCan("/create", signedIn).data?.allowed === true;
  const { data } = useCreatorProjects(1, 1, {}, { enabled: creator });
  const work = data?.items[0];
  return creator && work ? { work, total: data!.total } : null;
}

const TITLE_MAX = 14;
export const shortTitle = (title: string): string => (title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX)}…` : title);

/** 正文里「打开作品某一页」的按钮:地址和写法 */
export function workLink(page: WorkPage, work: Pick<ProjectSummary, "id" | "title">): { href: string; label: string } {
  const base = `/create/projects/${work.id}`;
  const name = `《${shortTitle(work.title)}》`;
  switch (page) {
    case "overview":
      return { href: `${base}/overview`, label: `打开${name}的概览` };
    case "codex":
      return { href: `${base}/codex?type=character`, label: `打开${name}的人物` };
    case "graph":
      return { href: `${base}/graph`, label: `打开${name}的剧情` };
    case "route":
      return { href: `${base}/route`, label: `打开${name}的章节路线` };
    case "frames":
      return { href: `${base}/frames`, label: `打开${name}的画面与视频` };
    case "paths":
      return { href: `${base}/paths`, label: `打开${name}的路径表` };
    case "publish":
      return { href: `${base}/publish`, label: `打开${name}的发布页` };
    case "play":
      return { href: `${base}/play`, label: `试玩${name}` };
  }
}

interface Doing {
  /** 接在《作品名》前后的话 */
  before: string;
  after: string;
  slugs: [string, string, string];
}

const DOING: Record<NonNullable<ReturnType<typeof workSteps>["current"]> | "done", Doing> = {
  story: { before: "你正在写", after: "的故事", slugs: ["first-work", "shot-and-beat", "storyline-and-ending"] },
  looks: { before: "你正在给", after: "的人物定长相", slugs: ["character-looks", "character-anchor", "character-looks-different"] },
  frames: { before: "你正在做", after: "的首帧", slugs: ["first-frames", "character-looks", "character-looks-different"] },
  videos: { before: "你正在做", after: "的视频", slugs: ["make-videos", "model-costs", "short-of-points"] },
  playtest: { before: "你正在试玩", after: "", slugs: ["playtest-and-edit", "no-picture-in-playtest", "story-not-connected"] },
  publish: { before: "你准备发布", after: "", slugs: ["publish-work", "publish-and-offline", "english-version"] },
  done: { before: "你已经发布了", after: "", slugs: ["publish-and-offline", "english-version", "remix-rules"] },
};

export function doingOf(progress: WorkProgress): Doing {
  return DOING[workSteps(progress).current ?? "done"];
}

export function useDoing(workId: string | undefined): Doing | null {
  const { data } = useWorkProgress(workId ?? "");
  return data ? doingOf(data) : null;
}
