"use client";

/**
 * 新手第一次进「我的作品」(ADR-093):左边一句话开始写,右边一部做好的示例作品。
 * 示例作品由管理员在「运营工具」里选;没选就只有左边。点「打开看看」复制成自己的一份,打开过的直接打开那一份。
 */
import type { SampleWork } from "@actiwave/api";
import { api, creatorProjectsQueryRoot, useOpenSampleWork } from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { IconPlay } from "@/components/icons";
import { ImportScriptButton } from "@/components/script-io";
import { IDEA_MAX, wizardIdea } from "@/lib/wizard-idea";

const message = (err: unknown) => (err instanceof Error ? err.message : "没有成功，请重试");

/** 一句话开始写第一部作品 */
export function StartWork() {
  const router = useRouter();
  const qc = useQueryClient();
  const [idea, setIdea] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const start = (e: FormEvent) => {
    e.preventDefault();
    wizardIdea.set(idea);
    router.push("/create/new");
  };
  const blank = async () => {
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.creatorCreateProject({ title: "未命名作品" });
      await qc.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
      router.push(`/create/projects/${id}/overview`);
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };
  return (
    <form className="first-start" onSubmit={start}>
      <h2>用一句话，写你的第一部作品</h2>
      <p>写下灵感，AI 会配好人物、分镜和结局，大约两分钟就能玩。</p>
      <textarea
        value={idea}
        maxLength={IDEA_MAX}
        rows={3}
        aria-label="故事灵感"
        placeholder="例如：夜班快递员每晚零点都会收到一个寄给十年前自己的包裹"
        onChange={(e) => setIdea(e.target.value)}
      />
      <div className="first-start-actions">
        <button type="submit" className="btn btn-primary">
          开始写
        </button>
        <button type="button" className="link-btn" disabled={busy} onClick={() => void blank()}>
          {busy ? "创建中…" : "从空白开始"}
        </button>
        <ImportScriptButton mode="new" className="link-btn" />
      </div>
      {error && <p className="form-error">{error}</p>}
    </form>
  );
}

/** 示例作品的卡片 */
function SampleCard({ work }: { work: SampleWork }) {
  const router = useRouter();
  const open = useOpenSampleWork();
  return (
    <article className="first-sample">
      <div className="first-sample-cover">
        {/* eslint-disable-next-line @next/next/no-img-element -- 作品封面走 /api/files */}
        {work.coverUrl ? <img src={work.coverUrl} alt="" /> : <span aria-hidden>{work.title.slice(0, 2)}</span>}
        <b>示例</b>
      </div>
      <div className="first-sample-body">
        <h2>{work.title}</h2>
        <p>画面、视频、分支都做好了。打开就得到你自己的一份，随便改，改坏了可以删。</p>
        <div>
          <Link className="btn btn-secondary" href={`/works/${work.id}/play`}>
            <IconPlay size={14} />
            玩一遍
          </Link>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={open.isPending || open.isSuccess}
            onClick={() => open.mutate(undefined, { onSuccess: ({ projectId }) => router.push(`/create/projects/${projectId}/overview`) })}
          >
            {open.isPending || open.isSuccess ? "正在打开…" : "打开看看"}
          </button>
        </div>
        {open.error && <p className="form-error">{message(open.error)}</p>}
      </div>
    </article>
  );
}

export function FirstWork({ sample }: { sample: SampleWork | null }) {
  return (
    <div className="list-view">
      <div className="list-heading">
        <div className="admin-bar">
          <h1>我的作品</h1>
        </div>
      </div>
      <div className="admin-fill list-scroll">
        <div className={`first-work${sample ? "" : " alone"}`}>
          <StartWork />
          {sample && <SampleCard work={sample} />}
        </div>
      </div>
    </div>
  );
}
