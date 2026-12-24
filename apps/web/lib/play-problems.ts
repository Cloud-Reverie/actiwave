/** 试玩、发布前要改的地方(ADR-094):点过去的网址,和「两处」这样的数法 */
import type { PlayProblem } from "@actiwave/dsl";

export function problemHref(projectId: string, target: PlayProblem["target"]): string {
  const base = `/create/projects/${projectId}`;
  const query = (values: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(values)) if (v) q.set(k, v);
    const s = q.toString().replace(/%3A/g, ":");
    return s ? `?${s}` : "";
  };
  switch (target.kind) {
    case "graph":
      return `${base}/graph${query({ storyline: target.storyline, focus: target.node })}`;
    case "shot":
      return `${base}/graph/shot/${encodeURIComponent(target.shot)}${query({ storyline: target.storyline, node: target.ref, edit: target.ref })}`;
    case "entity":
      return `${base}/codex${query({ type: target.type, entity: target.entity })}`;
    case "structure":
      return base;
    case "chapters":
      return `${base}/graph?panel=chapters`;
    case "route":
      return `${base}/route${query({ storyline: target.storyline, chapter: target.chapter })}`;
  }
}

const DIGITS = ["零", "一", "两", "三", "四", "五", "六", "七", "八", "九", "十"];

/** 10 以内写汉字(「两处」),再多写数字(「12 处」) */
export function countOf(n: number, unit: string): string {
  return n <= 10 ? `${DIGITS[n]}${unit}` : `${n} ${unit}`;
}
