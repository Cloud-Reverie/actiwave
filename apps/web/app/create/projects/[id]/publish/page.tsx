"use client";
import { use } from "react";
import Link from "next/link";
import { PublishPanel } from "../publish-modal";
import { ProjectNavigation } from "@/components/project-navigation";
export default function PublishPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return (
    <main className="page publish-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">FROM WAVES TO STORIES</div>
          <h1>让故事，与世界相遇。</h1>
          <p>每一次发布都留下一份独立版本，草稿可以继续生长。</p>
        </div>
        <Link
          className="btn btn-secondary"
          href={`/create/projects/${id}/play`}
        >
          ▷ 发布前试玩
        </Link>
      </div>
      <ProjectNavigation id={id} active="publish" />
      <PublishPanel key={id} id={id} open inline onClose={() => undefined} />
    </main>
  );
}
