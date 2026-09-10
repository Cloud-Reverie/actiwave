import Link from "next/link";
import type { WorksListItem } from "@actiwave/api";
import { WorkDownloadButton } from "../components/work-download-button";
import { WorkRemixButton } from "../components/work-remix-button";

/**
 * 消费端首页(公开 SSR,ADR-008):已发布公开作品卡片目录。
 * SSR 直连 server 内部地址(dev=本机 3001,生产=compose 服务名,env API_INTERNAL_URL);
 * 空态引导创作。卡片动作:在线体验(直达播放页)+ 下载 App(平台弹层,ADR-034)
 * + 我要改编(仅 remixable 作品,client 组件按登录态分路)。改编品封面叠「改编自」角标。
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
      <h1>凌波 ActiWave</h1>
      <p className="hint">凌波逐浪,梦起千章 —— AI 原生互动影游创作平台</p>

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
            <article key={w.id} className="work-card">
              <div className="work-card-media">
                <Link href={`/works/${w.id}/play`} className="work-card-media-link" aria-label={`在线体验《${w.title}》`}>
                  {w.coverUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img className="work-card-cover" src={w.coverUrl} alt={w.title} />
                  ) : (
                    <div className="work-card-cover fallback">
                      <span>{w.title.slice(0, 2)}</span>
                    </div>
                  )}
                </Link>
                {w.remixSource ? (
                  <span className="work-remix-badge" title={`改编自《${w.remixSource.title}》—— @${w.remixSource.authorNickname}`}>
                    改编自
                    <Link href={`/works/${w.remixSource.projectId}/play`}>《{w.remixSource.title}》</Link>
                    <Link href={`/creator/${w.remixSource.authorId ?? w.remixSource.projectId}?name=${encodeURIComponent(w.remixSource.authorNickname)}`}>
                      @{w.remixSource.authorNickname}
                    </Link>
                  </span>
                ) : null}
              </div>
              <div className="work-card-body">
                <h3>
                  <Link href={`/works/${w.id}/play`}>{w.title}</Link>
                </h3>
                <p className="work-card-synopsis">{w.synopsis ?? "尚无简介"}</p>
                <p className="work-card-meta">
                  <Link
                    className="work-card-author"
                    href={`/creator/${w.author.id}?name=${encodeURIComponent(w.author.nickname)}`}
                  >
                    @{w.author.nickname}
                  </Link>
                  <span> · v{w.latestVersion}</span>
                </p>
                {w.latestVersion > 0 ? (
                  <p className="work-card-time">
                    发布于 {new Date(w.publishedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}
                  </p>
                ) : null}
                <div className="work-card-actions">
                  <Link className="work-card-btn primary" href={`/works/${w.id}/play`}>
                    在线体验
                  </Link>
                  <WorkDownloadButton title={w.title} downloads={w.downloads} />
                  <WorkRemixButton workId={w.id} disabled={!w.remixable} />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </main>
  );
}
