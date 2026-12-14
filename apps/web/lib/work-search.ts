/**
 * 作品内搜索(顶栏,在作品页里时):按名字 / 别称 / 头衔搜人物、场景、物品,按标题 / 编号搜分镜。
 * 纯函数,数据来自 GET codex 与 GET codex/appearances(都在作品页预取里)。
 */
import type { CodexAppearances, CodexEntityInfo } from "@actiwave/api";

export type WorkSearchKind = "character" | "scene" | "item" | "custom" | "shot";

export interface WorkSearchHit {
  key: string;
  kind: WorkSearchKind;
  label: string;
  /** 次要信息:命中的别称、头衔或剧情线名 */
  hint?: string;
  href: string;
}

const KIND_ORDER: WorkSearchKind[] = ["character", "scene", "item", "custom", "shot"];
export const WORK_SEARCH_KIND_LABEL: Record<WorkSearchKind, string> = {
  character: "人物",
  scene: "场景",
  item: "物品",
  custom: "其他",
  shot: "分镜",
};

const norm = (s: string) => s.normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, "");

/** 匹配分:完全相同 3、开头相同 2、包含 1、不中 0 */
function score(text: string | null | undefined, q: string): number {
  if (!text) return 0;
  const t = norm(text);
  if (!t) return 0;
  if (t === q) return 3;
  if (t.startsWith(q)) return 2;
  return t.includes(q) ? 1 : 0;
}

export function searchWork(
  projectId: string,
  query: string,
  entities: readonly Pick<CodexEntityInfo, "slug" | "type" | "name" | "player">[] | undefined,
  appearances: CodexAppearances | undefined,
  limitPerKind = 5,
): WorkSearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const base = `/create/projects/${projectId}`;
  const scored: Array<WorkSearchHit & { score: number; order: number }> = [];
  (entities ?? []).forEach((e, order) => {
    const byName = score(e.name, q);
    const alias = (e.player?.aliases ?? []).map((a) => ({ a, s: score(a, q) })).sort((x, y) => y.s - x.s)[0];
    const byTitle = score(e.player?.title, q);
    const best = Math.max(byName, alias?.s ?? 0, byTitle);
    if (best === 0) return;
    const hint = byName === best ? e.player?.title : (alias?.s ?? 0) === best ? `别称 ${alias!.a}` : e.player?.title;
    scored.push({
      key: `e:${e.slug}`,
      kind: e.type,
      label: e.name,
      ...(hint ? { hint } : {}),
      href: `${base}/codex?${new URLSearchParams({ type: e.type, entity: e.slug })}`,
      score: best + (byName === best ? 0.5 : 0),
      order,
    });
  });
  const lineTitle = new Map((appearances?.lines ?? []).map((l) => [l.slug, l.title]));
  (appearances?.shots ?? []).forEach((s, order) => {
    const best = Math.max(score(s.title, q), score(s.slug, q) > 0 ? 0.5 : 0);
    if (best === 0) return;
    const line = s.lines.find((l) => lineTitle.has(l));
    scored.push({
      key: `s:${s.slug}`,
      kind: "shot",
      label: s.title || s.slug,
      ...(line ? { hint: lineTitle.get(line) } : {}),
      href: `${base}/graph/shot/${encodeURIComponent(s.slug)}${line ? `?storyline=${encodeURIComponent(line)}` : ""}`,
      score: best,
      order,
    });
  });
  return KIND_ORDER.flatMap((kind) =>
    scored
      .filter((h) => h.kind === kind)
      .sort((a, b) => b.score - a.score || a.order - b.order)
      .slice(0, limitPerKind)
      .map(({ score: _s, order: _o, ...hit }) => hit),
  );
}
