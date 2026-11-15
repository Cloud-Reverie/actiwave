import Link from "next/link";
import type { WorksListItem } from "@actiwave/api";
import { WorkDownloadButton } from "./work-download-button";
import { WorkRemixButton } from "./work-remix-button";
import { ContentCard } from "./content-card";

/**
 * 消费端公开作品卡(首页与创作者主页共用,ADR-028/2026-09-11)。
 * 纯 server 组件;下载/改编按钮是 client 边界(按登录态分路)。
 * 结构:封面(左上角改编角标)→ 标题 → 简介 → @作者·版本 → 发布于 → 按钮两行。
 */
export function WorkCard({ work }: { work: WorksListItem }) {
  return (
    <ContentCard className="work-card">
      <div className="work-card-media">
        <Link
          href={`/works/${work.id}/play`}
          className="work-card-media-link"
          aria-label={`在线体验《${work.title}》`}
        >
          {work.coverUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="work-card-cover"
              src={work.coverUrl}
              alt={work.title}
              loading="lazy"
            />
          ) : (
            <div className="work-card-cover fallback">
              <span>{work.title.slice(0, 2)}</span>
            </div>
          )}
        </Link>
        {work.remixSource ? (
          <span
            className="work-remix-badge"
            title={`改编自《${work.remixSource.title}》—— @${work.remixSource.authorNickname}`}
          >
            改编自
            <Link href={`/works/${work.remixSource.projectId}/play`}>
              《{work.remixSource.title}》
            </Link>
            <Link
              href={`/creator/${work.remixSource.authorId ?? work.remixSource.projectId}?name=${encodeURIComponent(work.remixSource.authorNickname)}`}
            >
              @{work.remixSource.authorNickname}
            </Link>
          </span>
        ) : null}
      </div>
      <div className="work-card-body">
        <h3>
          <Link href={`/works/${work.id}/play`}>{work.title}</Link>
        </h3>
        <p className="work-card-synopsis">{work.synopsis ?? "尚无简介"}</p>
        <p className="work-card-meta">
          <Link
            className="work-card-author"
            href={`/creator/${work.author.id}?name=${encodeURIComponent(work.author.nickname)}`}
          >
            @{work.author.nickname}
          </Link>
          <span> · v{work.latestVersion}</span>
        </p>
        {work.latestVersion > 0 ? (
          <p className="work-card-time">
            发布于{" "}
            {new Date(work.publishedAt).toLocaleString("zh-CN", {
              dateStyle: "short",
              timeStyle: "short",
            })}
          </p>
        ) : null}
        <div className="work-card-actions">
          <Link className="btn btn-primary" href={`/works/${work.id}/play`}>
            在线体验
          </Link>
          <WorkDownloadButton title={work.title} downloads={work.downloads} />
          <WorkRemixButton
            workId={work.id}
            sourceVersion={work.latestVersion}
            disabled={!work.remixable}
          />
        </div>
      </div>
    </ContentCard>
  );
}
