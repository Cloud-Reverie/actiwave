/**
 * 人物与场景详情的「出场 / 常同场」派生(纯函数,数据来自 GET codex/appearances)。
 * 出场:引用该实体的分镜,按剧情线分组(一镜挂在多条线上时每条线都列;没挂线的归「未接入剧情线」)。
 * 常同场:与该实体出现在同一分镜里的其它实体,按共同分镜数降序,取前 limit 个。
 */
import type { CodexAppearances } from "@actiwave/api";

export type AppearanceShot = { slug: string; title: string | null };
export type AppearanceGroup = { line: { slug: string; title: string } | null; shots: AppearanceShot[] };
export type CoOccurrence = { slug: string; count: number };

export function appearancesOf(data: CodexAppearances | undefined, entity: string): { total: number; groups: AppearanceGroup[] } {
  if (!data) return { total: 0, groups: [] };
  const hits = data.shots.filter((s) => s.entities.includes(entity));
  const groups: AppearanceGroup[] = [];
  for (const line of data.lines) {
    const shots = hits.filter((s) => s.lines.includes(line.slug)).map(({ slug, title }) => ({ slug, title }));
    if (shots.length > 0) groups.push({ line, shots });
  }
  const loose = hits.filter((s) => !s.lines.some((l) => data.lines.some((x) => x.slug === l)));
  if (loose.length > 0) groups.push({ line: null, shots: loose.map(({ slug, title }) => ({ slug, title })) });
  return { total: hits.length, groups };
}

export function coOccurring(data: CodexAppearances | undefined, entity: string, limit = 6): CoOccurrence[] {
  if (!data) return [];
  const counts = new Map<string, number>();
  for (const shot of data.shots) {
    if (!shot.entities.includes(entity)) continue;
    for (const other of shot.entities) if (other !== entity) counts.set(other, (counts.get(other) ?? 0) + 1);
  }
  // 同数按首次出现顺序(Map 插入序)稳定
  return [...counts.entries()]
    .map(([slug, count]) => ({ slug, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}
