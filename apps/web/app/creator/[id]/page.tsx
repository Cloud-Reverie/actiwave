import Link from "next/link";
import type { WorksListItem } from "@actiwave/api";
import { WorkCard } from "@/components/work-card";

/**
 * 创作者主页(公开 SSR,2026-09-11):展示该作者的已发布公开作品,卡片与首页共用 WorkCard。
 * 入口:作品卡 @作者 链接(改编角标/meta 行)。昵称优先取作品数据;无公开作品时用 name 参数兜底。
 */
export const dynamic = "force-dynamic";

async function fetchCreatorWorks(id: string): Promise<WorksListItem[]> {
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:3001";
  try {
    const res = await fetch(`${base}/api/works?authorId=${encodeURIComponent(id)}&limit=50`, { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json()) as { items: WorksListItem[] };
    return data.items ?? [];
  } catch {
    return []; // server 未起/网络故障/非法 id(400):降级空态,不 500
  }
}

export default async function CreatorHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ name?: string }>;
}) {
  const { id } = await params;
  const { name } = await searchParams;
  const works = await fetchCreatorWorks(id);
  const displayName = works[0]?.author.nickname ?? name ?? "创作者";

  return (
    <main className="page works-page">
      <h1>@{displayName}</h1>
      <p className="hint">创作者主页 · 公开作品 {works.length > 0 ? `(${works.length})` : ""}</p>

      {works.length === 0 ? (
        <div className="works-empty">
          <p>还没有公开作品。</p>
          <Link className="works-empty-cta" href="/">
            ← 返回作品列表
          </Link>
        </div>
      ) : (
        <div className="works-grid">
          {works.map((w) => (
            <WorkCard key={w.id} work={w} />
          ))}
        </div>
      )}
    </main>
  );
}
