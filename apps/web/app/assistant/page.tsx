"use client";

/** 小秘书区 · 概览:当前人设、本月数字、待确认的改动、近期对话与改动、能力范围 */
import { TRAITS } from "@actiwave/api";
import { useAssistantChanges, useAssistantStatus, useAssistantThreadList, useAssistantUsage, useCreatorCredits } from "@actiwave/api/react";
import Link from "next/link";
import { PersonaAvatar } from "@/components/assistant/assistant-parts";
import { points } from "@/lib/usage-format";
import { Chip, Cover, Head, NO_WORK, threadHref, when } from "./shared";

export default function AssistantOverview() {
  const status = useAssistantStatus();
  const usage = useAssistantUsage({ pageSize: 1 });
  const credits = useCreatorCredits();
  const pending = useAssistantChanges({ status: "pending", pageSize: 5 });
  const recent = useAssistantChanges({ pageSize: 8 });
  const threads = useAssistantThreadList({ limit: 4 });
  const persona = status.data?.persona;
  const traits = (status.data?.traits ?? []).map((t) => TRAITS[t].name);
  const pools = (credits.data?.pools ?? []).filter((p) => p.assistantRank !== null);
  const poolBalance = pools.reduce((n, p) => n + p.balanceMpt, 0);
  const poolGranted = pools.reduce((n, p) => n + p.grantedMpt, 0);
  const totals = usage.data?.totals;
  const done = (recent.data?.items ?? []).filter((c) => c.status !== "pending").slice(0, 3);

  return (
    <div className="ah-page">
      <Head title="概览" sub="小秘书在作品中协助审阅与修改，也解答平台怎么用。此处汇总近期的对话、改动与待确认事项。">
        <Link className="btn btn-primary" href="/create">
          打开作品
        </Link>
      </Head>

      {persona && (
        <section className="ah-hero">
          <PersonaAvatar persona={persona} size={64} />
          <div className="ah-hero-main">
            <div className="ah-hero-name">
              <strong>{persona.name}</strong>
              {persona.custom && <span className="ah-pp-badge">自定义人设</span>}
              <span className="ah-state ok">已开通</span>
            </div>
            <p className="ah-tagline">
              {persona.tagline}
              {traits.length > 0 && ` · 侧重：${traits.join("、")}`}
            </p>
            {persona.sample && <p className="ah-sample">「{persona.sample}」</p>}
          </div>
          <dl className="ah-stats">
            <div>
              <dt>本月对话</dt>
              <dd>
                {totals?.turns ?? "—"}
                <small> 轮</small>
              </dd>
            </div>
            <div>
              <dt>已应用改动</dt>
              <dd>
                {totals?.appliedChangesets ?? "—"}
                <small> 批 · {totals?.appliedItems ?? 0} 处</small>
              </dd>
            </div>
            <div>
              <dt>秘书池余额</dt>
              <dd>
                {pools.length ? points(poolBalance, false) : "—"}
                {pools.length > 0 && <small> / {points(poolGranted)}</small>}
              </dd>
            </div>
          </dl>
        </section>
      )}

      <div className="ah-grid">
        <div className="ah-col">
          {(pending.data?.items.length ?? 0) > 0 && (
            <section className="ah-card ah-attn">
              <h2>
                待确认
                <span className="ah-sub">改动已生成，尚未写入作品</span>
                {(pending.data?.counts.pending ?? 0) > 5 && (
                  <Link className="ah-link" href="/assistant/changes?status=pending">
                    全部 {pending.data!.counts.pending} 批 ›
                  </Link>
                )}
              </h2>
              {pending.data!.items.map((c) => (
                <div key={c.id} className="ah-thread">
                  <Cover project={c.project} />
                  <div className="ah-thread-text">
                    <div className="ah-thread-title">{c.summary || `${c.count} 处改动`}</div>
                    <div className="ah-thread-last">
                      {c.project.title} · 「{c.threadTitle}」 · {when(c.createdAt)}
                    </div>
                  </div>
                  <Link className="btn btn-primary btn-sm" href={threadHref(c.project, c.threadId)}>
                    处理
                  </Link>
                </div>
              ))}
            </section>
          )}

          <section className="ah-card">
            <h2>
              近期对话
              <Link className="ah-link" href="/assistant/threads">
                全部对话 ›
              </Link>
            </h2>
            {threads.data?.items.length ? (
              threads.data.items.map((t) => (
                <div key={t.id} className="ah-thread">
                  {t.project && <Cover project={t.project} />}
                  <div className="ah-thread-text">
                    <div className="ah-thread-title">
                      {t.title || "新对话"}
                      {t.pendingChanges > 0 && <span className="ah-dot" title="有待确认的改动" />}
                    </div>
                    <div className="ah-thread-last">
                      {t.project?.title ?? NO_WORK}
                      {t.lastReply && ` · ${t.lastReply}`}
                    </div>
                  </div>
                  <span className="ah-when">{when(t.lastRunAt ?? t.updatedAt)}</span>
                  <Link className="btn btn-secondary btn-sm" href={threadHref(t.project, t.id)}>
                    继续对话
                  </Link>
                </div>
              ))
            ) : (
              <p className="ah-empty">{threads.isLoading ? "读取中…" : "暂无对话。点击顶栏的「小秘书」即可开始。"}</p>
            )}
          </section>

          {done.length > 0 && (
            <section className="ah-card">
              <h2>
                近期改动
                <Link className="ah-link" href="/assistant/changes">
                  改动记录 ›
                </Link>
              </h2>
              <table className="ah-table">
                <tbody>
                  {done.map((c) => (
                    <tr key={c.id}>
                      <td className="ah-nowrap">{when(c.appliedAt ?? c.createdAt)}</td>
                      <td className="ah-nowrap">{c.project.title}</td>
                      <td>{c.summary || `${c.count} 处改动`}</td>
                      <td className="ah-nowrap">
                        <Chip row={c} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>

        <div className="ah-col ah-side">
          <section className="ah-card">
            <h2>能力范围</h2>
            <ul className="ah-can">
              <li className="yes">
                <b>查阅</b>作品全部内容，包括剧情、分支、人物、分镜与翻译
              </li>
              <li className="yes">
                <b>解答</b>
                <span>
                  平台怎么用，依据是<Link href="/wiki">凌波 Wiki</Link>
                </span>
              </li>
              <li className="yes">
                <b>修改</b>台词、简介、设定、结构与翻译，修改前先提交预览
              </li>
              <li className="ask">
                <b>需确认</b>出图、视频与配音，每次执行前须经你同意
              </li>
              <li className="no">
                <b>不执行</b>发布、下架或删除作品，不访问他人作品
              </li>
            </ul>
            <p className="ah-note">每次对话仅限一部作品：在哪部作品中打开小秘书，即只查阅和修改该作品。不在作品里打开时，只解答平台怎么用。</p>
          </section>

          <section className="ah-card">
            <h2>打开方式</h2>
            <ul className="ah-tips">
              <li>在创作端或 Wiki 的任意页面点击顶栏的「小秘书」</li>
              <li>使用快捷键 ⌘J / Ctrl+J</li>
              <li>将顶栏的小秘书向下拖出，可转为页面上的浮动图标</li>
            </ul>
          </section>

          <section className="ah-card">
            <h2>
              本月花费
              <Link className="ah-link" href="/assistant/usage">
                用量 ›
              </Link>
            </h2>
            <ul className="ah-spend ah-flat">
              <li>
                <span>对话消耗</span>
                <strong>{points(totals?.chatMpt)}</strong>
                <small>秘书池</small>
              </li>
              <li>
                <span>代为发起的生成</span>
                <strong>{points(totals?.creationMpt)}</strong>
                <small>创作池</small>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
