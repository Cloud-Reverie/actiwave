/**
 * 作品生成默认(c_projects.gen_defaults,分镜改版第 2B 期)的保存:作品概览的设置和分镜页里选写提示词的模型共用。
 * 传的是「在现在的值上怎么改」:作品刚在别处改过(版本号对不上)时取最新的作品,在它的值上再改一次,
 * 不会把别处刚改的另一项盖回去。
 */
import { api } from "@actiwave/api/client";
import type { ProjectDetail, ProjectGenDefaults } from "@actiwave/api";

export async function saveGenDefaults(
  projectId: string,
  current: { revision: number; genDefaults?: ProjectGenDefaults | null },
  update: (now: ProjectGenDefaults) => ProjectGenDefaults,
): Promise<ProjectDetail> {
  try {
    return await api.creatorUpdateProject(projectId, { baseRevision: current.revision, genDefaults: update(current.genDefaults ?? {}) });
  } catch (err) {
    if ((err as { status?: number }).status !== 409) throw err;
    const fresh = await api.creatorProject(projectId);
    return api.creatorUpdateProject(projectId, { baseRevision: fresh.revision, genDefaults: update(fresh.genDefaults ?? {}) });
  }
}

/** 改一项:值为 undefined 时去掉这一项(跟后台默认) */
export function withGenDefault<K extends keyof ProjectGenDefaults>(now: ProjectGenDefaults, key: K, value: ProjectGenDefaults[K] | undefined): ProjectGenDefaults {
  const next = { ...now };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}
