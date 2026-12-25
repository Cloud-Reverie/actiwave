"use client";

/** 「出场」和「常同场」:从分镜里的引用自动列出来(只读) */
import { useMemo, useState } from "react";
import Link from "next/link";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexAppearances } from "@actiwave/api/react";
import { appearancesOf, coOccurring } from "@/lib/codex-relations";
import { faceOf } from "@/lib/entity-look";
import { shotPageHref } from "../graph/shot/[shotId]/canvas-url";

/** 先列这么多,多的点开再看 */
const SHOWN = 12;

export function useEntityLinks(projectId: string, slug: string, entities: readonly CodexEntityInfo[]) {
  const { data, isLoading, isError } = useCreatorCodexAppearances(projectId);
  const shots = useMemo(() => {
    const { groups } = appearancesOf(data, slug);
    const seen = new Map<string, { slug: string; title: string; href: string; line: string }>();
    for (const g of groups)
      for (const s of g.shots) {
        const line = g.line?.title ?? "未接入剧情线";
        const known = seen.get(s.slug);
        if (known) known.line += `、${line}`;
        else seen.set(s.slug, { slug: s.slug, title: s.title?.trim() || "没起名的分镜", href: shotPageHref(projectId, s.slug, g.line?.slug), line });
      }
    return [...seen.values()];
  }, [data, slug, projectId]);
  const together = useMemo(
    () => coOccurring(data, slug).flatMap((c) => entities.filter((e) => e.slug === c.slug).map((entity) => ({ entity, count: c.count }))),
    [data, slug, entities],
  );
  return { shots, together, isLoading, isError };
}

export function EntityLinks({ projectId, entity, entities, hrefOf }: { projectId: string; entity: CodexEntityInfo; entities: readonly CodexEntityInfo[]; hrefOf: (e: CodexEntityInfo) => string }) {
  const { shots, together, isLoading, isError } = useEntityLinks(projectId, entity.slug, entities);
  const [all, setAll] = useState(false);
  if (isError) return <p className="cast-links-note">出场信息暂时读不到，刷新后再试。</p>;
  if (isLoading) return null;
  const shown = all ? shots : shots.slice(0, SHOWN);
  return (
    <div className="cast-links">
      <section aria-label="出场">
        <h3>
          出场 {shots.length > 0 && <small>{shots.length} 个分镜</small>}
        </h3>
        {shots.length === 0 ? (
          <p className="cast-links-note">还没有分镜提到{entity.name}。在分镜里写 @{entity.name}，这里会自动列出来。</p>
        ) : (
          <ul className="cast-shots">
            {shown.map((s) => (
              <li key={s.slug}>
                <Link href={s.href} title={s.line}>
                  {s.title}
                </Link>
              </li>
            ))}
            {shots.length > shown.length && (
              <li>
                <button type="button" className="cast-link" onClick={() => setAll(true)}>
                  还有 {shots.length - shown.length} 个
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
      {together.length > 0 && (
        <section aria-label="常同场">
          <h3>常同场</h3>
          <ul className="cast-together">
            {together.map(({ entity: e, count }) => (
              <li key={e.slug}>
                <Link href={hrefOf(e)} title={`${e.name}：同场 ${count} 个分镜`}>
                  <Face entity={e} />
                  {e.name}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** 小头像;没有图时是名字的第一个字 */
export function Face({ entity, className = "cast-face" }: { entity: CodexEntityInfo; className?: string }) {
  const url = faceOf(entity);
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
    <img className={className} src={url} alt="" loading="lazy" />
  ) : (
    <span className={`${className} none`} aria-hidden>
      {entity.name.trim().slice(0, 1)}
    </span>
  );
}
