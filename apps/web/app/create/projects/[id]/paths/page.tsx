"use client";
/**
 * 路径表(整改计划 3.1;ADR-097):把草稿的每种选法都走一遍,画面顺序一样的合成一行,点开看里面的具体选法。
 * 上面列出要看一看的地方:章节路线走不通的、走不到的分镜和结局、没人走过的连线、从来不成立的选项。计算在 Web Worker 里跑,结果与试玩一致。
 */
import { Fragment, use, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { varKeyOf } from "@actiwave/dsl";
import { routePlayProblems, spanText, variableTitle, type PathEnd, type PathOutcome, type PathRow } from "@actiwave/runtime-core";
import { IconPlay, IslandIcon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import { StoryTabs } from "@/components/story-tabs";
import { WorkPageHead } from "@/components/work-page-head";
import { usePathReport } from "@/lib/path-report";
import { problemHref } from "@/lib/play-problems";
import { Tabs } from "@/components/tabs";
import { changingVars, rowFilters, rowSteps, sampleText } from "./path-rows";

const OUTCOME_LABEL: Record<PathOutcome, string> = {
  ending: "结局",
  dead_end: "死胡同",
  stuck: "卡住",
  loop: "循环",
  error: "出错",
};

const OUTCOME_HINT: Record<PathOutcome, string> = {
  ending: "",
  dead_end: "停在一个不是结局、也没有出路的分镜",
  stuck: "选择卡上的选项全被条件锁住，玩家无法继续",
  loop: "回到了完全相同的位置和变量，玩家可以无限重复",
  error: "内容有误，引擎无法推进",
};

const count = (n: number) => n.toLocaleString("zh-CN");
const rowKey = (r: PathRow) => `${r.storylineId ?? ""}|${r.steps.join(">")}`;

export default function PathTablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const base = `/create/projects/${id}`;
  const { playdata, run, refresh } = usePathReport(id);
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());

  const bundle = playdata.data;
  const report = run.state === "done" ? run.report : null;
  const names = useMemo(() => {
    const entity = new Map((bundle?.codex ?? []).map((e) => [e.id, e.name]));
    const vars = (bundle?.variables ?? []).map((v) => ({
      key: varKeyOf(v.entity, v.key),
      label: variableTitle(v, (e) => entity.get(e)),
      description: [v.entity ? `${entity.get(v.entity) ?? v.entity}.${v.key}` : v.key, v.description].filter(Boolean).join(" · "),
    }));
    const chapters = new Map((bundle?.chapters ?? []).map((c) => [c.id, c.title]));
    return { vars, chapters, lines: new Map((bundle?.storylines ?? []).map((l) => [l.id, l.title ?? l.id])), multiLine: (bundle?.storylines.length ?? 0) > 1 };
  }, [bundle]);
  const chapterTitle = (chapter: string) => names.chapters.get(chapter) ?? "这一章";
  const filters = useMemo(() => (report ? rowFilters(report, (c) => names.chapters.get(c) ?? "这一章") : []), [report, names]);
  const routeIssues = useMemo(() => (bundle && report ? routePlayProblems(bundle, report) : []), [bundle, report]);
  const vars = useMemo(() => {
    const keys = new Set(report ? changingVars(report.rows, names.vars.map((v) => v.key)) : []);
    return names.vars.filter((v) => keys.has(v.key));
  }, [report, names]);

  const shotName = (shot?: string) => (shot ? (bundle?.shots[shot]?.title ?? shot) : "开始");
  const shotLink = (shot?: string) =>
    shot ? (
      <Link href={`${base}/graph/shot/${shot}`} className="paths-shot">
        {shotName(shot)}
      </Link>
    ) : (
      "开始"
    );

  const heading = (
    <WorkPageHead
      projectId={id}
      title="剧情"
      tabs={<StoryTabs projectId={id} value="paths" />}
      actions={
        <>
          {bundle && (
            <button type="button" className="btn btn-secondary" disabled={run.state === "running" || playdata.isFetching} onClick={() => void refresh()}>
              按最新草稿重算
            </button>
          )}
          <Link className="btn btn-secondary" href={`${base}/play`}>
            <IconPlay size={16} /> 试玩
          </Link>
        </>
      }
    />
  );

  if (playdata.isLoading) return <Loading />;
  if (!bundle)
    return (
      <main className="page paths-page">
        {heading}
        <ProjectNavigation id={id} active="graph" />
        <div className="list-state" role="alert">
          <h2>草稿还不能试玩，路径表也算不出来</h2>
          <p className="form-error">{(playdata.error as Error | null)?.message ?? "内容还没接完整"}</p>
          <p>先把提示的地方在剧情里改好，再回来看。</p>
        </div>
      </main>
    );

  // 路线上已经说过进不去的章,里面的分镜、连线就不再一条条重复
  const shutChapters = new Set(routeIssues.flatMap((p) => (p.target.kind === "route" && p.target.chapter ? [p.target.chapter] : [])));
  const inShut = (shot?: string) => shutChapters.has((shot && bundle.shots[shot]?.chapter) || "");
  const unreachedNodes = report?.nodes.filter((n) => n.visits === 0 && !inShut(n.shot)) ?? [];
  const untakenEdges = report?.edges.filter((e) => e.taken === 0 && !e.byRoute && !inShut(e.fromShot)) ?? [];
  const neverOpen = report?.options.filter((o) => o.conditional && o.shown > 0 && o.open === 0) ?? [];
  const lostRows = (report?.rows ?? []).flatMap((row) => row.ends.filter((e) => e.outcome !== "ending").map((end) => ({ row, end })));
  const issueCount = routeIssues.length + unreachedNodes.length + untakenEdges.length + neverOpen.length + lostRows.length;
  const picked = filters.find((f) => f.id === filter) ?? filters[0];
  const visible = report?.rows.filter((r) => picked?.match(r) ?? true) ?? [];
  const byRoute = report?.rows.some((r) => r.by === "chapter") ?? false;
  const lostWays = report ? report.ways - report.outcomes.ending : 0;

  /** 跳到剧情画布并定位节点 */
  const canvasLink = (lineId: string, nodeId: string, label: ReactNode) => (
    <Link href={`${base}/graph?storyline=${encodeURIComponent(lineId)}&focus=${encodeURIComponent(nodeId)}`} className="paths-shot">
      {label}
    </Link>
  );
  const lineTag = (lineId?: string) => (names.multiLine && lineId ? `${names.lines.get(lineId) ?? lineId} · ` : "");
  const stepName = (row: PathRow, step: string) => (row.by === "chapter" && names.chapters.has(step) ? chapterTitle(step) : shotName(step));
  const steps = (row: PathRow, full = false) => (
    <span className="paths-steps">
      {lineTag(row.storylineId)}
      {(full ? row.steps : rowSteps(row, report!.rows)).map((s, i) => (
        <Fragment key={i}>
          {i > 0 && <i aria-hidden>→</i>}
          {s === null ? <span className="dim">…</span> : stepName(row, s)}
        </Fragment>
      ))}
    </span>
  );
  const ends = (list: readonly PathEnd[]) =>
    list.map((e, i) => (
      <Fragment key={i}>
        {i > 0 && "、"}
        {e.outcome !== "ending" && (
          <span className={`paths-chip ${e.outcome}`} title={e.error ?? OUTCOME_HINT[e.outcome]}>
            {OUTCOME_LABEL[e.outcome]}
          </span>
        )}
        {shotLink(e.shot)}
      </Fragment>
    ));
  const toggle = (key: string) =>
    setOpen((now) => {
      const next = new Set(now);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <main className="page paths-page">
      {heading}
      <ProjectNavigation id={id} active="graph" />

      {!report && (
        <p className={run.state === "failed" ? "form-error" : "page-empty"} role="status">
          {run.state === "failed" ? `没有算出来：${run.error}` : "正在把每种选法都走一遍…"}
        </p>
      )}

      {report?.truncated && <p className="paths-warning">选法太多，没有全部算完。下面写着「走不到」的，可能其实走得到。</p>}

      {report && (
        <section className="paths-issues">
          <header>
            <h2>{issueCount === 0 ? "没有发现问题" : `有 ${issueCount} 处要看一看`}</h2>
            <dl>
              <div>
                <dt>{byRoute ? "先后顺序" : "画面顺序"}</dt>
                <dd>
                  {count(report.rows.length)}
                  {report.moreRows && "+"}
                </dd>
              </div>
              <div>
                <dt>选法</dt>
                <dd>{count(report.ways)}</dd>
              </div>
              <div>
                <dt>走到结局</dt>
                <dd>{count(report.outcomes.ending)}</dd>
              </div>
              <div className={lostWays > 0 ? "bad" : undefined}>
                <dt>没走到结局</dt>
                <dd>{count(lostWays)}</dd>
              </div>
            </dl>
          </header>
          {issueCount === 0 && <p className="dim">{byRoute ? "每一章、每个分镜和结局都走得到，带条件的章和选项也都有机会打开。" : "每个分镜和结局都走得到，每条连线都有人走，带条件的选项也都有机会选。"}</p>}
          {routeIssues.length > 0 && (
            <ul className="paths-route-issues">
              {routeIssues.map((p) => (
                <li key={p.title}>
                  <IslandIcon name="warning" size={16} aria-hidden />
                  <span>
                    <b>{p.title}。</b>
                    {p.detail}{" "}
                    <Link className="paths-shot" href={problemHref(id, p.target)}>
                      {p.action}
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {unreachedNodes.length > 0 && (
            <div className="paths-issue">
              <h3>走不到的分镜和结局</h3>
              <ul>
                {unreachedNodes.map((n) => (
                  <li key={`${n.storylineId}/${n.nodeId}`}>
                    {lineTag(n.storylineId)}
                    {canvasLink(n.storylineId, n.nodeId, shotName(n.shot))}
                    <span className="dim"> · {n.kind === "ending" ? "结局" : "分镜"}，任何选法都到不了；在画布上已淡化标出</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {untakenEdges.length > 0 && (
            <div className="paths-issue">
              <h3>没有人走过的连线</h3>
              <ul>
                {untakenEdges.map((e) => (
                  <li key={`${e.storylineId}#${e.index}`}>
                    {lineTag(e.storylineId)}
                    {canvasLink(e.storylineId, e.from, `${shotName(e.fromShot)} → ${shotName(e.toShot)}`)}
                    {e.label ? `（${e.label}）` : ""}
                    <span className="dim"> · {e.guarded ? "守卫条件在任何选法下都不成立，或总被前面的连线抢先" : "总被前面的连线抢先，或出发的分镜走不到"}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {neverOpen.length > 0 && (
            <div className="paths-issue">
              <h3>条件从来不成立的选项</h3>
              <ul>
                {neverOpen.map((o) => (
                  <li key={`${o.shot}/${o.cardId}/${o.optionId}`}>
                    {shotLink(o.shot)} · 「{o.label}」<span className="dim"> · 选择卡弹出 {count(o.shown)} 次，一次都不能选</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {lostRows.length > 0 && (
            <div className="paths-issue">
              <h3>没有走到结局的走法</h3>
              <ul>
                {lostRows.slice(0, 20).map(({ row, end }, i) => (
                  <li key={i}>
                    <span className={`paths-chip ${end.outcome}`}>{OUTCOME_LABEL[end.outcome]}</span>
                    {steps(row)} · {count(end.ways)} 种选法停在 {shotLink(end.shot)}
                    <span className="dim"> · {end.error ?? OUTCOME_HINT[end.outcome]}</span>
                  </li>
                ))}
                {lostRows.length > 20 && <li className="dim">还有 {lostRows.length - 20} 种，见下表</li>}
              </ul>
            </div>
          )}
        </section>
      )}

      {report && (
        <section className="paths-table-wrap">
          <div className="paths-table-head">
            <h2>全部走法</h2>
            {filters.length > 0 && <Tabs label="筛选走法" size="sm" value={picked!.id} onChange={setFilter} items={filters.map((f) => ({ value: f.id, label: f.label, count: f.count }))} />}
            <p>画面顺序一样的合成一行，点开看里面的选法</p>
          </div>
          <div className="paths-table-scroll">
            <table className="paths-table">
              <thead>
                <tr>
                  <th>{byRoute ? "先后顺序" : "走法"}</th>
                  <th>选法</th>
                  {vars.map((v) => (
                    <th key={v.key} title={v.description}>
                      {v.label}
                    </th>
                  ))}
                  <th>走到哪个结局</th>
                  {byRoute && <th>错过的章</th>}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => {
                  const key = rowKey(row);
                  const expanded = open.has(key);
                  const full = rowSteps(row, report.rows).includes(null);
                  return (
                    <Fragment key={key}>
                      <tr className={expanded ? "open" : undefined}>
                        <td>
                          <button type="button" className="paths-row" aria-expanded={expanded} onClick={() => toggle(key)}>
                            <IslandIcon name="chevron" size={14} aria-hidden />
                            {steps(row)}
                          </button>
                        </td>
                        <td className="num">{count(row.ways)}</td>
                        {vars.map((v) => (
                          <td key={v.key} className="num">
                            {spanText(row.vars[v.key])}
                          </td>
                        ))}
                        <td>{ends(row.ends)}</td>
                        {byRoute && <td>{row.missed.length ? row.missed.map(chapterTitle).join("、") : <span className="dim">没有</span>}</td>}
                      </tr>
                      {expanded && full && (
                        <tr className="sample">
                          <td colSpan={3 + vars.length + (byRoute ? 1 : 0)}>{steps(row, true)}</td>
                        </tr>
                      )}
                      {expanded &&
                        row.samples.map((x, i) => (
                          <tr key={i} className="sample">
                            <td>{sampleText(x, row, (shot) => names.chapters.get(bundle.shots[shot]?.chapter ?? ""))}</td>
                            <td className="num">1</td>
                            {vars.map((v) => (
                              <td key={v.key} className="num">
                                {spanText(x.vars[v.key] === undefined ? undefined : { values: [x.vars[v.key]!] })}
                              </td>
                            ))}
                            <td>{ends([{ outcome: x.outcome, shot: x.shot, ways: 1 }])}</td>
                            {byRoute && <td className="dim">同上</td>}
                          </tr>
                        ))}
                      {expanded && row.ways > row.samples.length && (
                        <tr className="sample">
                          <td colSpan={3 + vars.length + (byRoute ? 1 : 0)} className="dim">
                            还有 {count(row.ways - row.samples.length)} 种选法，画面和上面一样
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {report.moreRows && <p className="paths-more">走法太多，只列出前 {report.rows.length} 种。</p>}
        </section>
      )}
    </main>
  );
}
