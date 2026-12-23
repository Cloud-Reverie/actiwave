"use client";

/**
 * 概览的「下一步」(ADR-094):五步(定人物长相、出首帧、出视频、试玩、发布)里做到哪儿、接下来点哪里。
 * 做到哪一步由作品里真实有的东西决定(workSteps),不用创作者打勾;每一步都能点过去,可以跳过,也可以回头。
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { workSteps, type WorkProgress, type WorkStepKey } from "@actiwave/api";
import { useBatchEstimate, useCreatorCredits, useMarkProgress } from "@actiwave/api/react";
import { IconArrowRight, IconCheck } from "@/components/icons";
import { TermText } from "@/components/term-hint";
import { points } from "@/lib/usage-format";

const LABEL: Record<WorkStepKey, string> = { looks: "定人物长相", frames: "出首帧", videos: "出视频", playtest: "试玩", publish: "发布" };

/** 标题和说明里带小解释的词 */
const TERMS = ["分镜", "首帧", "点数"];

interface Next {
  title: string;
  text: string;
  action: { label: string; href: string };
  second?: { label: string; onClick: () => void } | { label: string; href: string };
  note?: string;
}

/** 概览上最多画这么多拍的小图,再多的写成「还有几拍」 */
const STRIP_MAX = 24;

export function NextStepCard({ projectId, progress }: { projectId: string; progress: WorkProgress }) {
  const base = `/create/projects/${projectId}`;
  const router = useRouter();
  const mark = useMarkProgress(projectId);
  const { counts: c, current, steps } = workSteps(progress);
  const beats = progress.shots.flatMap((s) => s.beats.map((b) => ({ ...b, shotId: s.shotId })));
  const missing = beats.filter((b) => !b.frameUrl && !b.video && !b.busy);
  const estimate = useBatchEstimate(projectId, "frame", current === "frames" ? missing.filter((b) => b.canFrame).map(({ shotId, beatId }) => ({ shotId, beatId })) : []);
  const credits = useCreatorCredits();

  const next = ((): Next => {
    switch (current) {
      case "story":
        return {
          title: "写第一个分镜",
          text: "先写故事从哪里开始，再一镜一镜往下接。写好一镜，后面几步就会动起来。",
          action: { label: "去写故事", href: `${base}/graph` },
        };
      case "looks": {
        const left = progress.characters.filter((p) => !p.ready);
        return {
          title: left.length === 1 ? `定下「${left[0]!.name}」的长相` : `定下 ${left.length} 个人物的长相`,
          text: "先定长相，后面每张图里的人才像同一个人。",
          action: { label: "去定长相", href: `${base}/codex?type=character&entity=${encodeURIComponent(left[0]!.slug)}` },
          second: { label: "先跳过", onClick: () => mark.mutate({ action: "skip", step: "looks" }) },
        };
      }
      case "frames": {
        if (missing.length === 0)
          return { title: `正在出首帧，还有 ${c.frameBusy} 拍`, text: "先出好的那张会自动用上，不用等在这里。", action: { label: "去看看", href: `${base}/frames` } };
        const cost = estimate.data?.totalMpt;
        return {
          title: c.framed === 0 && c.frameBusy === 0 ? `给 ${missing.length} 拍出首帧` : `给剩下的 ${missing.length} 拍出首帧`,
          text: "每一拍出两张，先出好的那张直接用上，不满意再换。首帧齐了，就能带着画面试玩。",
          action: { label: "去出首帧", href: `${base}/frames?do=frame` },
          note: cost ? `约 ${points(cost)}${credits.data ? `，现有 ${points(credits.data.generateMpt)}` : ""}` : undefined,
        };
      }
      case "videos":
        if (c.videoBusy > 0) return { title: `正在做视频，还有 ${c.videoBusy} 拍`, text: "做好会直接用上，不用等在这里。", action: { label: "去看看", href: `${base}/frames` }, second: { label: "先试玩", href: `${base}/play` } };
        return {
          title: "让画面动起来",
          text: "现在就能带着画面试玩。视频花的点数多，可以先挑最重要的几拍。",
          action: { label: "挑几拍做视频", href: `${base}/frames?do=video` },
          second: { label: "先试玩", onClick: () => mark.mutate({ action: "skip", step: "videos" }, { onSuccess: () => router.push(`${base}/play`) }) },
        };
      case "playtest": {
        const media = c.filmed === c.beats ? `${c.beats} 拍都有视频。` : c.filmed > 0 ? `${c.filmed} 拍有视频，其余 ${c.beats - c.filmed} 拍会显示首帧。` : `${c.beats} 拍都会显示首帧。`;
        return {
          title: progress.playtest === "stale" ? "再玩一遍" : "从头玩一遍",
          text: `${progress.playtest === "stale" ? "上次试玩以后，内容又改过。" : ""}${media}每个选项都走一走，看看故事通不通。`,
          action: { label: "开始试玩", href: `${base}/play` },
          second: progress.playtest === "stale" ? { label: "直接去发布", href: `${base}/publish` } : undefined,
        };
      }
      case "publish":
        return {
          title: progress.published ? "发布新版本" : "发布给别人玩",
          text: progress.published
            ? `第 ${progress.published.version} 版发布以后，草稿又改过。发布新版本，玩家才看得到。`
            : "发布时会存成一个独立版本，之后继续改草稿，玩家看到的不会变。",
          action: { label: "去发布", href: `${base}/publish` },
        };
      case null:
        return {
          title: `第 ${progress.published!.version} 版已经发布`,
          text: "玩家看到的和草稿一样。以后改了草稿，这里会提醒你再玩一遍、再发布。",
          action: { label: "看玩家看到的", href: `/works/${projectId}/play` },
        };
    }
  })();

  const at = steps.findIndex((s) => s.state === "current");
  const count: Record<WorkStepKey, string> = {
    looks: c.characters === 0 ? "" : c.looks === c.characters ? `${c.characters} 人` : `${c.looks}/${c.characters} 人`,
    frames: c.framed > 0 || at >= 1 ? `${c.framed}/${c.beats} 拍` : "",
    videos: c.filmed > 0 || at >= 2 ? `${c.filmed}/${c.beats} 拍` : "",
    playtest: "",
    publish: "",
  };
  const href: Record<WorkStepKey, string> = {
    looks: `${base}/codex?type=character`,
    frames: `${base}/frames`,
    videos: `${base}/frames`,
    playtest: `${base}/play`,
    publish: `${base}/publish`,
  };
  return (
    <section className="panel next-step" aria-label="下一步">
      <ol className="next-step-steps">
        {steps.map((s, i) => (
          <li key={s.key} className={s.state} aria-current={s.state === "current" ? "step" : undefined}>
            <Link className="next-step-link" href={href[s.key]}>
              <i>{s.state === "done" ? <IconCheck size={13} aria-label="已完成" /> : i + 1}</i>
              <b>{LABEL[s.key]}</b>
              {s.state === "skipped" ? <small>跳过了</small> : count[s.key] ? <small>{count[s.key]}</small> : null}
            </Link>
          </li>
        ))}
      </ol>
      <div className="next-step-body">
        <div>
          {at >= 0 && (
            <p className="next-step-where">
              第 {at + 1} 步，共 {steps.length} 步 · {LABEL[steps[at]!.key]}
              {count[steps[at]!.key] ? ` ${count[steps[at]!.key]}` : ""}
            </p>
          )}
          <h2>
            {current ? "下一步：" : ""}
            <TermText text={next.title} words={TERMS} />
          </h2>
          <p>
            <TermText text={next.text} words={TERMS.filter((w) => !next.title.includes(w))} />
          </p>
          {mark.error ? <p className="form-error">{mark.error.message}</p> : null}
        </div>
        <div className="next-step-do">
          <div>
            {next.second &&
              ("href" in next.second ? (
                <Link className="btn btn-secondary" href={next.second.href}>
                  {next.second.label}
                </Link>
              ) : (
                <button type="button" className="btn btn-secondary" disabled={mark.isPending} onClick={next.second.onClick}>
                  {next.second.label}
                </button>
              ))}
            <Link className="btn btn-primary" href={next.action.href}>
              {next.action.label} <IconArrowRight size={15} aria-hidden />
            </Link>
          </div>
          {next.note && <small>{next.note}</small>}
        </div>
      </div>
      {current === "frames" && <Strip shots={progress.shots} href={(shotId) => `${base}/frames#shot-${shotId}`} />}
    </section>
  );
}

/** 各镜的拍排成一条:有画面的放小图,没有的留虚线框 */
function Strip({ shots, href }: { shots: WorkProgress["shots"]; href: (shotId: string) => string }): ReactNode {
  const total = shots.reduce((n, s) => n + s.beats.length, 0);
  let left = STRIP_MAX;
  // 手机上只放四拍:从第一处缺画面的前两拍开始
  const flat = shots.flatMap((s) => s.beats);
  const from = Math.max(0, Math.min(flat.findIndex((b) => !b.frameUrl) - 2, flat.length - 4));
  let n = 0;
  return (
    <div className="next-step-strip">
      {shots.map((s) => {
        const beats = s.beats.slice(0, left);
        left -= beats.length;
        if (beats.length === 0) return null;
        return (
          <Link key={s.shotId} className="next-step-shot" href={href(s.shotId)} style={{ flexGrow: beats.length }}>
            <span>
              {beats.map((b) => {
                const i = n++;
                const cls = i >= from && i < from + 4 ? "near" : undefined;
                return b.frameUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
                  <img key={b.beatId} className={cls} src={b.frameUrl} alt="" loading="lazy" />
                ) : (
                  <i key={b.beatId} className={cls} />
                );
              })}
            </span>
            <small>{s.title ?? s.shotId}</small>
          </Link>
        );
      })}
      {total > STRIP_MAX && <small className="next-step-more">还有 {total - STRIP_MAX} 拍</small>}
    </div>
  );
}
