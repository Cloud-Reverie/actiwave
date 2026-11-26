"use client";
/**
 * 路径表(整改计划 3.1,D6):用试玩数据在浏览器里穷举全部选法,列出「选法 → 变量终值 → 去向」,
 * 并标出走不到的结局、一次都没走过的连线、条件从来不成立的选项。计算在 Web Worker 里跑,结果与试玩一致。
 */
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { useCreatorProject } from "@actiwave/api/react";
import { varKeyOf, type VarValue } from "@actiwave/dsl";
import type { PathOutcome, PathReport, PlayBundle } from "@actiwave/runtime-core";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";

const MAX_PATHS = 2000;

const OUTCOME_LABEL: Record<PathOutcome, string> = {
  ending: "结局",
  dead_end: "死胡同",
  stuck: "卡住",
  loop: "循环",
  too_long: "过长",
  error: "出错",
};

const OUTCOME_HINT: Record<PathOutcome, string> = {
  ending: "",
  dead_end: "停在一个不是结局、也没有出路的分镜",
  stuck: "选择卡上的选项全被条件锁住,玩家无法继续",
  loop: "回到了完全相同的位置和变量,玩家可以无限重复",
  too_long: "推进步数超过上限",
  error: "内容有误,引擎无法推进",
};

type Run = { state: "idle" | "running" } | { state: "done"; report: PathReport; ms: number } | { state: "failed"; error: string };

const fmt = (v: VarValue | undefined) => (v === undefined ? "—" : typeof v === "boolean" ? (v ? "是" : "否") : String(v));

export default function PathTablePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const base = `/create/projects/${id}`;
  const { data: project } = useCreatorProject(id);
  const playdata = useQuery({
    queryKey: ["creator", "projects", id, "playdata"],
    queryFn: () => api.creatorPlaydata(id),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [run, setRun] = useState<Run>({ state: "idle" });
  const [filter, setFilter] = useState<PathOutcome | "all">("all");
  const worker = useRef<Worker | null>(null);

  const compute = useCallback((bundle: PlayBundle) => {
    worker.current?.terminate();
    const w = new Worker(new URL("./paths.worker.ts", import.meta.url));
    worker.current = w;
    const started = performance.now();
    setRun({ state: "running" });
    w.onmessage = (e: MessageEvent<{ ok: true; report: PathReport } | { ok: false; error: string }>) => {
      setRun(e.data.ok ? { state: "done", report: e.data.report, ms: Math.round(performance.now() - started) } : { state: "failed", error: e.data.error });
      w.terminate();
      if (worker.current === w) worker.current = null;
    };
    w.onerror = (e) => {
      setRun({ state: "failed", error: e.message || "计算失败" });
      w.terminate();
    };
    w.postMessage({ bundle, maxPaths: MAX_PATHS });
  }, []);

  useEffect(() => {
    if (playdata.data) compute(playdata.data);
  }, [playdata.data, compute]);
  useEffect(() => () => worker.current?.terminate(), []);

  const bundle = playdata.data;
  const names = useMemo(() => {
    const entity = new Map((bundle?.codex ?? []).map((e) => [e.id, e.name]));
    const vars = (bundle?.variables ?? []).map((v) => ({
      key: varKeyOf(v.entity, v.key),
      label: v.entity ? `${entity.get(v.entity) ?? v.entity}.${v.key}` : v.key,
      description: v.description,
    }));
    const lines = new Map((bundle?.storylines ?? []).map((l) => [l.id, l.title ?? l.id]));
    return { vars, lines, multiLine: (bundle?.storylines.length ?? 0) > 1 };
  }, [bundle]);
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
    <div className="page-heading">
      <div>
        <div className="eyebrow">EVERY ROUTE, BEFORE PLAYERS FIND THEM</div>
        <h1>路径表{project ? ` · ${project.title}` : ""}</h1>
        <p>按当前草稿穷举玩家的全部选法,看每条路最后的变量和结局,找出走不到的结局和永远不成立的条件。</p>
      </div>
    </div>
  );

  if (playdata.isLoading) return <Loading />;
  if (!bundle)
    return (
      <main className="page paths-page">
        {heading}
        <ProjectNavigation id={id} active="paths" />
        <div className="list-state" role="alert">
          <h2>草稿暂时不能试玩,路径表也无法计算</h2>
          <p className="form-error">{(playdata.error as Error | null)?.message ?? "内容校验未通过"}</p>
          <p>按提示在剧情分支里修好后再来。</p>
        </div>
      </main>
    );

  const report = run.state === "done" ? run.report : null;
  const counts = report
    ? report.paths.reduce<Record<string, number>>((m, p) => ((m[p.outcome] = (m[p.outcome] ?? 0) + 1), m), {})
    : {};
  const unreachedEndings = report?.endings.filter((e) => e.reached === 0) ?? [];
  const untakenEdges = report?.edges.filter((e) => e.taken === 0) ?? [];
  const neverOpen = report?.options.filter((o) => o.conditional && o.shown > 0 && o.open === 0) ?? [];
  const problemPaths = report?.paths.filter((p) => p.outcome !== "ending") ?? [];
  const issueCount = unreachedEndings.length + untakenEdges.length + neverOpen.length + problemPaths.length;
  const visible = report?.paths.filter((p) => filter === "all" || p.outcome === filter) ?? [];
  const lineTag = (lineId?: string) => (names.multiLine && lineId ? `${names.lines.get(lineId) ?? lineId} · ` : "");
  /** 选法的第一步若是选角,已经说明了是哪条线,不再重复线名 */
  const pathTag = (p: PathReport["paths"][number]) => (p.choices[0]?.kind === "storyline" ? "" : lineTag(p.storylineId));

  return (
    <main className="page paths-page">
      {heading}
      <ProjectNavigation id={id} active="paths" />

      <div className="paths-toolbar">
        <div className="paths-summary">
          {run.state === "running" && "正在穷举…"}
          {run.state === "failed" && <span className="form-error">计算失败:{run.error}</span>}
          {report && (
            <>
              共 <strong>{report.paths.length}</strong> 条路径
              {Object.entries(counts).map(([k, n]) => (
                <span key={k} className={`paths-chip ${k}`}>
                  {OUTCOME_LABEL[k as PathOutcome]} {n}
                </span>
              ))}
              <span className="dim">· {run.state === "done" ? `${run.ms} ms` : ""}</span>
            </>
          )}
        </div>
        <div className="paths-actions">
          <button type="button" className="btn btn-secondary btn-sm" disabled={run.state === "running" || playdata.isFetching} onClick={() => void playdata.refetch().then((r) => r.data && compute(r.data))}>
            按最新草稿重算
          </button>
          <Link className="btn btn-primary btn-sm" href={`${base}/play`}>
            ▷ 试玩草稿
          </Link>
        </div>
      </div>

      {report?.truncated && (
        <p className="paths-warning">
          选法超过 {report.maxPaths} 条,只展开了前 {report.maxPaths} 条。下面「没走到」的统计不完整,可能有实际走得到的被误报。
        </p>
      )}

      {report && (
        <section className="paths-issues">
          <h2>需要留意{issueCount === 0 ? "" : ` · ${issueCount}`}</h2>
          {issueCount === 0 && <p className="dim">没有发现问题:每个结局都走得到,每条连线都有人走,每个带条件的选项都有机会选。</p>}
          {unreachedEndings.length > 0 && (
            <div className="paths-issue">
              <h3>走不到的结局</h3>
              <ul>
                {unreachedEndings.map((e) => (
                  <li key={`${e.storylineId}/${e.shot}`}>
                    {lineTag(e.storylineId)}
                    {shotLink(e.shot)}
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
                    {shotLink(e.fromShot)} → {shotLink(e.toShot)}
                    {e.label ? `(${e.label})` : ""}
                    <span className="dim">
                      {" "}
                      · {e.guarded ? "守卫条件在任何选法下都不成立,或总被前面的连线抢先" : "总被前面的连线抢先,或出发的分镜走不到"}
                    </span>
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
                    {shotLink(o.shot)} · 「{o.label}」<span className="dim"> · 选择卡弹出 {o.shown} 次,一次都不能选</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {problemPaths.length > 0 && (
            <div className="paths-issue">
              <h3>没有走到结局的选法</h3>
              <ul>
                {problemPaths.slice(0, 20).map((p, i) => (
                  <li key={i}>
                    <span className={`paths-chip ${p.outcome}`}>{OUTCOME_LABEL[p.outcome]}</span>
                    {pathTag(p)}
                    {p.choices.map((c) => c.label).join(" → ") || "(没有选择)"} · 停在 {shotLink(p.shot)}
                    <span className="dim"> · {p.error ?? OUTCOME_HINT[p.outcome]}</span>
                  </li>
                ))}
                {problemPaths.length > 20 && <li className="dim">还有 {problemPaths.length - 20} 条,见下表</li>}
              </ul>
            </div>
          )}
        </section>
      )}

      {report && (
        <section className="paths-table-wrap">
          <div className="paths-table-head">
            <h2>全部选法</h2>
            <div className="frame-wall-filters" role="tablist" aria-label="按去向筛选">
              {(["all", "ending", "loop", "stuck", "dead_end", "too_long", "error"] as const)
                .filter((k) => k === "all" || counts[k])
                .map((k) => (
                  <button key={k} type="button" role="tab" aria-selected={filter === k} className={`frame-wall-filter ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
                    {k === "all" ? "全部" : OUTCOME_LABEL[k]}
                    <span className="frame-wall-count">{k === "all" ? report.paths.length : counts[k]}</span>
                  </button>
                ))}
            </div>
          </div>
          <div className="paths-table-scroll">
            <table className="paths-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>选法</th>
                  <th>去向</th>
                  {names.vars.map((v) => (
                    <th key={v.key} title={v.description}>
                      {v.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((p, i) => (
                  <tr key={i} className={p.outcome}>
                    <td className="dim">{report.paths.indexOf(p) + 1}</td>
                    <td>
                      {pathTag(p)}
                      {p.choices.length ? p.choices.map((c) => c.label).join(" → ") : <span className="dim">(没有选择)</span>}
                    </td>
                    <td>
                      {p.outcome === "ending" ? shotLink(p.shot) : (
                        <>
                          <span className={`paths-chip ${p.outcome}`}>{OUTCOME_LABEL[p.outcome]}</span> {shotLink(p.shot)}
                        </>
                      )}
                    </td>
                    {names.vars.map((v) => (
                      <td key={v.key} className="num">
                        {fmt(p.vars[v.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
