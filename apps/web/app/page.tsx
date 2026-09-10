import Link from "next/link";
import type { WorksListItem } from "@actiwave/api";
import { WorkCard } from "../components/work-card";

/**
 * 消费端首页(公开 SSR,ADR-008):已发布公开作品卡片目录。
 * SSR 直连 server 内部地址(dev=本机 3001,生产=compose 服务名,env API_INTERNAL_URL);
 * 空态引导创作。卡片为共享 WorkCard(在线体验 + 下载 App + 我要改编,改编品带左上角来源角标)。
 */
export const dynamic = "force-dynamic";

async function fetchWorks(): Promise<WorksListItem[]> {
  const base = process.env.API_INTERNAL_URL ?? "http://localhost:3001";
  try {
    const res = await fetch(`${base}/api/works?limit=24`, { cache: "no-store" });
    if (!res.ok) return [];
    const data = (await res.json()) as { items: WorksListItem[] };
    return data.items ?? [];
  } catch {
    return []; // server 未起/网络故障:首页降级空态,不 500
  }
}

export default async function HomePage() {
  const works = await fetchWorks();
  return (
    <main className="page works-page">
      <div className="works-hero">
        <div className="hero-kicker">Act on waves, where stories rise</div>
        <h1>凌波逐浪,梦起千章</h1>
        <p className="hint">AI原生互动影游创作平台</p>
        <svg className="hero-wave" width="640" height="28" viewBox="0 0 640 28" fill="none" aria-hidden>
          <path d="M0 14 Q 80 2 160 14 T 320 14 T 480 14 T 640 14" stroke="url(#heroWaveGrad)" strokeWidth="2" />
          <defs>
            <linearGradient id="heroWaveGrad" x1="0" x2="1">
              <stop offset="0" stopColor="#22d3ee" stopOpacity="0" />
              <stop offset=".5" stopColor="#22d3ee" />
              <stop offset="1" stopColor="#a78bfa" stopOpacity="0" />
            </linearGradient>
          </defs>
        </svg>
      </div>

      {works.length === 0 ? (
        <div className="works-empty">
          <p>还没有公开作品。</p>
          <p className="hint">用创作端写出你的第一部互动影游,发布后就会出现在这里。</p>
          <Link className="works-empty-cta" href="/create">
            前往创作端 →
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
