"use client";
/**
 * 翻译页(ADR-074 第 3 期):一种语言的全部文字,左原文、右译文,按位置分组(作品信息、设定集、章节、剧情线、
 * 每一幕按拍序)。可按状态筛选、搜索,键盘逐条往下;AI 译的标「AI 未校对」,原文改过的标出改了哪里。
 * 末尾几节:原文删掉后留下的旧译文(一键清理),这种语言的配音(音色表与按句生成),玩家会看到的素材及其语言版本。
 * 译文表格(CSV)导出给外部译者、按条目位置导回来。
 */
import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useCreatorProject } from "@actiwave/api/react";
import type { LocalizationEntry, LocalizationSaveResult, LocalizationView, ProjectDetail } from "@actiwave/api";
import { CONTENT_LANGS } from "@actiwave/dsl";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import {
  aiTodoCount,
  downloadText,
  entityNames,
  groupUnits,
  langName,
  localizationKey,
  parseCsv,
  planCsvImport,
  rowState,
  toCsv,
  useAiTranslate,
  useLocalization,
  viewResolver,
  voiceBlock,
  voiceState,
  type RowState,
} from "@/lib/localization";
import { UnitRow, type MentionInfo } from "./unit-row";
import { MediaSection } from "./media-section";
import { VoiceSection } from "./voice-section";

type Filter = "all" | RowState | "issues" | "novoice";

const FILTERS: Array<[Filter, string]> = [
  ["all", "全部"],
  ["missing", "没译"],
  ["ai", "AI 未校对"],
  ["stale", "原文已改"],
  ["issues", "有问题"],
  ["novoice", "缺配音"],
  ["reviewed", "已校对"],
];

/** 已译的台词还没有能播的配音(没配、译文改过、失败) */
const needsVoice = (u: LocalizationView["units"][number]) => Boolean(u.speaker && u.value) && voiceState(u) !== "ready" && voiceState(u) !== "pending";

export default function TranslatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: project, isLoading, refetch } = useCreatorProject(id);
  const targets = project?.languages?.targets ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const lang = picked && targets.some((t) => t.lang === picked) ? picked : (targets[0]?.lang ?? null);

  const heading = (
    <div className="page-heading">
      <div>
        <div className="eyebrow">ONE STORY, EVERY LANGUAGE</div>
        <h1>翻译{project ? ` · ${project.title}` : ""}</h1>
        <p>左边原文,右边译文。AI 译的先标「AI 未校对」,看过没问题点「确认」;原文改过的会标出改了哪里。</p>
      </div>
      <Link className="btn btn-secondary" href={`/create/projects/${id}/play`}>
        ▷ 试玩(顶部可切语言)
      </Link>
    </div>
  );

  if (isLoading || !project) return <Loading />;
  return (
    <main className="page translate-page">
      {heading}
      <ProjectNavigation id={id} active="translate" />
      {lang ? (
        <>
          {targets.length > 1 ? (
            <div className="frame-wall-filters tr-langs" role="tablist" aria-label="语言">
              {targets.map((t) => (
                <button key={t.lang} type="button" role="tab" aria-selected={t.lang === lang} className={`frame-wall-filter ${t.lang === lang ? "active" : ""}`} onClick={() => setPicked(t.lang)}>
                  {langName(t.lang)}
                </button>
              ))}
            </div>
          ) : null}
          <LanguageBoard key={lang} id={id} project={project} lang={lang} />
        </>
      ) : (
        <NoLanguage project={project} onAdded={() => void refetch()} />
      )}
    </main>
  );
}

/** 还没加别的语言:在这里直接加(同发布页「语言」) */
function NoLanguage({ project, onAdded }: { project: ProjectDetail; onAdded: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = project.languages?.source ?? "zh";
  const options = CONTENT_LANGS.filter((l) => l !== source);
  const add = async (lang: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.creatorUpdateProject(project.id, { languages: { source, targets: [{ lang, live: false }] }, baseRevision: project.revision });
      onAdded();
    } catch (err) {
      setError((err as Error).message || "没加上,刷新后再试");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="list-state">
      <h2>这部作品还只有{langName(source)}</h2>
      <p>加上一种语言后,这里会列出全部要翻译的文字和素材。加上不会马上给玩家看,发布页里「对玩家开放」打开后才会。</p>
      {options.map((l) => (
        <button key={l} type="button" className="btn btn-primary" disabled={busy} onClick={() => void add(l)}>
          加上{langName(l)}版
        </button>
      ))}
      {error ? <p className="form-error">{error}</p> : null}
    </div>
  );
}

function LanguageBoard({ id, project, lang }: { id: string; project: ProjectDetail; lang: string }) {
  const qc = useQueryClient();
  const key = localizationKey(id, lang);
  const { data: view, error, isLoading } = useLocalization(id, lang);
  const label = `${langName(lang)}版`;
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiKeys, setAiKeys] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);

  // 存完先在本地改好这几行(整页重取要重算全部条目和素材,慢),停手几秒后再整页对一遍
  const settle = useRef<number | undefined>(undefined);
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: key }), [qc, key]);
  const refreshSoon = useCallback(() => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => void refresh(), 4000);
  }, [refresh]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  const patchLocal = useCallback(
    (entries: LocalizationEntry[], result: LocalizationSaveResult) => {
      qc.setQueryData<LocalizationView>(key, (old) => {
        if (!old) return old;
        const byKey = new Map(entries.map((e) => [e.key, e]));
        return {
          ...old,
          counts: result.counts,
          units: old.units.map((u) => {
            const e = byKey.get(u.key);
            if (!e) return u;
            const issues = result.issues.filter((i) => i.key === u.key).map(({ code, message }) => ({ code, message }));
            if (!e.value) return { ...u, value: null, status: "missing" as const, origin: undefined, reviewed: undefined, was: undefined, from: undefined, issues: undefined };
            const source = e.source ?? u.source;
            const origin = e.origin ?? "human";
            return {
              ...u,
              value: e.value,
              status: source === u.source ? ("done" as const) : ("stale" as const),
              was: source === u.source ? undefined : source,
              origin,
              reviewed: e.reviewed ?? origin === "human",
              from: undefined,
              issues: issues.length ? issues : undefined,
            };
          }),
          orphans: old.orphans.filter((o) => !byKey.has(o.key) || byKey.get(o.key)!.value),
        };
      });
    },
    [qc, key],
  );

  const save = useCallback(
    async (entries: LocalizationEntry[]): Promise<boolean> => {
      setBusy(true);
      try {
        for (let i = 0; i < entries.length; i += 2000) {
          const chunk = entries.slice(i, i + 2000);
          const r = await api.creatorSaveLocalizations(id, lang, { entries: chunk });
          patchLocal(chunk, r);
        }
        refreshSoon();
        return true;
      } catch (err) {
        setNotice({ text: (err as Error).message || "没存上,刷新后再试", error: true });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [id, lang, patchLocal, refreshSoon],
  );

  const retranslate = useCallback(
    async (unitKey: string) => {
      setAiKeys((s) => new Set(s).add(unitKey));
      try {
        const r = await api.creatorAiTranslate(id, lang, { keys: [unitKey] });
        if (r.translated === 0) setNotice({ text: "AI 这次没译出这一条,再试一次", error: true });
        await refresh();
      } catch (err) {
        setNotice({ text: (err as Error).message || "AI 翻译失败", error: true });
      } finally {
        setAiKeys((s) => {
          const next = new Set(s);
          next.delete(unitKey);
          return next;
        });
      }
    },
    [id, lang, refresh],
  );

  const ai = useAiTranslate(id, lang, refresh, "从「AI 未校对」开始逐条看一遍吧。");

  // ---------- 配音(第 4 期) ----------
  const [voiceKeys, setVoiceKeys] = useState<Set<string>>(new Set());
  const [voicing, setVoicing] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const play = useCallback((url: string) => {
    player.current ??= new Audio();
    player.current.src = url;
    void player.current.play().catch(() => setNotice({ text: "播放不了这句配音", error: true }));
  }, []);
  const generateVoices = useCallback(
    async (keys: string[]) => {
      if (!keys.length) return;
      setVoicing(true);
      setVoiceKeys((s) => new Set([...s, ...keys]));
      let accepted = 0;
      try {
        for (let i = 0; i < keys.length; i += 100) {
          const r = await api.creatorGenerateTranslationVoices(id, lang, keys.slice(i, i + 100));
          accepted += r.accepted.length;
          const byKey = new Map(r.accepted.map((a) => [a.key, a.assetId]));
          qc.setQueryData<LocalizationView>(key, (old) =>
            old && {
              ...old,
              units: old.units.map((u) => (byKey.has(u.key) ? { ...u, voice: { assetId: byKey.get(u.key)!, status: "pending" as const, matches: true, url: null } } : u)),
            },
          );
        }
        if (keys.length > 1) setNotice({ text: `已开始生成 ${accepted} 句配音,好了会自动出现在每句旁边。` });
      } catch (err) {
        setNotice({ text: `${accepted ? `${accepted} 句已开始生成;` : ""}${(err as Error).message || "配音任务没受理"}`, error: true });
      } finally {
        setVoicing(false);
        setVoiceKeys((s) => {
          const next = new Set(s);
          for (const k of keys) next.delete(k);
          return next;
        });
        void refresh();
      }
    },
    [id, lang, qc, key, refresh],
  );
  const voiceOne = useCallback((unitKey: string) => void generateVoices([unitKey]), [generateVoices]);
  const pickVoice = useCallback(
    async (who: string, voice: string | null) => {
      if (await save([{ key: `voice/${who}`, value: voice }])) await refresh();
    },
    [save, refresh],
  );
  // 生成好的配音收进作品(离开页面再回来也能补上);收完重取一遍
  const settling = useRef(false);
  const unsettled = view?.unsettled ?? 0;
  useEffect(() => {
    if (!unsettled || settling.current) return;
    settling.current = true;
    void api
      .creatorSettleTranslationVoices(id, lang)
      .then(() => refresh())
      .catch(() => undefined)
      .finally(() => {
        settling.current = false;
      });
  }, [unsettled, id, lang, refresh]);

  const mentions = useMemo<MentionInfo>(() => (view ? { resolve: viewResolver(view), names: entityNames(view) } : { resolve: () => undefined, names: new Map() }), [view]);

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: 0, missing: 0, ai: 0, stale: 0, issues: 0, novoice: 0, reviewed: 0, inherited: 0 };
    for (const u of view?.units ?? []) {
      out.all++;
      out[rowState(u)]++;
      if (u.issues?.length) out.issues++;
      if (needsVoice(u)) out.novoice++;
    }
    return out;
  }, [view]);

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (view?.units ?? []).filter((u) => {
      if (filter === "issues" ? !u.issues?.length : filter === "novoice" ? !needsVoice(u) : filter !== "all" && rowState(u) !== filter) return false;
      if (!needle) return true;
      return u.source.toLowerCase().includes(needle) || (u.value ?? "").toLowerCase().includes(needle) || u.label.toLowerCase().includes(needle);
    });
  }, [view, filter, q]);
  // 筛选看的是打开时的状态:确认一行后它还留在「AI 未校对」里,免得列表在手底下跳;换筛选或重取后才重排
  const sig = `${filter}\u0000${q}\u0000${view ? 1 : 0}`;
  const [frozen, setFrozen] = useState<{ sig: string; keys: string[] } | null>(null);
  const shownKeys = frozen?.sig === sig ? frozen.keys : visible.map((u) => u.key);
  useEffect(() => {
    if (frozen?.sig !== sig) setFrozen({ sig, keys: visible.map((u) => u.key) });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在换筛选、搜索、首次取到数据时重排
  }, [sig]);
  const unitOf = useMemo(() => new Map((view?.units ?? []).map((u) => [u.key, u])), [view]);
  const shown = shownKeys.flatMap((k) => (unitOf.has(k) ? [unitOf.get(k)!] : []));
  const groups = useMemo(() => groupUnits(shown, view?.units), [shown, view]);

  const order = useRef<string[]>([]);
  order.current = shownKeys;
  const focusNext = useCallback((from: string) => {
    const next = order.current[order.current.indexOf(from) + 1];
    if (!next) return;
    const el = list.current?.querySelector<HTMLTextAreaElement>(`[data-key="${CSS.escape(next)}"] textarea`);
    el?.focus();
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, []);

  // 变体资产的预览地址:本作图片、视频、音频各取一次(与挑选弹窗共用缓存)
  const kinds = ["image", "video", "audio"] as const;
  const files = useQuery({
    queryKey: ["creator", "projects", id, "variant-urls"],
    queryFn: async () => (await Promise.all(kinds.map((k) => api.creatorAssetFiles(id, k)))).flatMap((r) => r.files),
    enabled: Boolean(view?.media.length),
  });
  const urlOf = useMemo(() => new Map((files.data ?? []).map((f) => [f.assetId, f.url])), [files.data]);

  const pickVariant = async (assetId: string, variant: string | null, speech: boolean) => {
    await api.creatorSaveLocalizations(id, lang, { entries: [{ key: `asset/${assetId}`, value: variant, speech }] });
    await qc.invalidateQueries({ queryKey: ["creator", "projects", id, "variant-urls"] });
    await refresh();
  };

  const exportCsv = () => {
    if (!view) return;
    downloadText(`${project.title}-${langName(lang)}译文.csv`, toCsv(view));
  };

  const importCsv = async (file: File) => {
    if (!view) return;
    const plan = planCsvImport(view, parseCsv(await file.text()));
    if ("error" in plan) {
      setNotice({ text: plan.error, error: true });
      return;
    }
    if (!plan.entries.length) {
      setNotice({ text: `表格里没有新的译文${plan.unknown ? `(${plan.unknown} 条位置在这部作品里找不到)` : ""}。` });
      return;
    }
    if (!(await save(plan.entries))) return;
    await refresh();
    setNotice({
      text: `导入了 ${plan.entries.length} 条${plan.changed ? `,其中 ${plan.changed} 条翻译时的原文和现在不一样,标成了「原文已改」` : ""}${plan.unknown ? `;${plan.unknown} 条位置找不到(原文可能已删),跳过了` : ""}。`,
    });
  };

  const confirmAll = async () => {
    const entries = shown.filter((u) => rowState(u) === "ai" && u.value).map((u) => ({ key: u.key, value: u.value, origin: "ai" as const, reviewed: true }));
    if (entries.length && (await save(entries))) setNotice({ text: `确认了 ${entries.length} 条 AI 译文。` });
  };

  const cleanOrphans = async () => {
    if (!view?.orphans.length) return;
    if (await save(view.orphans.map((o) => ({ key: o.key, value: null })))) {
      await refresh();
      setNotice({ text: `清掉了 ${view.orphans.length} 条旧译文。` });
    }
  };

  if (isLoading) return <Loading />;
  if (error || !view) return <p className="form-error">{(error as Error | null)?.message ?? "读不到译文"}</p>;
  const todo = aiTodoCount(view);
  const live = view.languages.targets.find((t) => t.lang === lang)?.live;
  const aiInView = filter === "ai" ? shown.filter((u) => rowState(u) === "ai").length : 0;

  return (
    <>
      <div className="paths-toolbar tr-toolbar">
        <div className="paths-summary">
          已译 <strong>{view.counts.done + view.counts.stale}</strong> / {view.counts.total} 条
          {view.counts.missing ? <span className="paths-chip stuck">没译 {view.counts.missing}</span> : <span className="paths-chip ending">全部译完</span>}
          {counts.ai ? <span className="paths-chip loop">AI 未校对 {counts.ai}</span> : null}
          {view.counts.stale ? <span className="paths-chip loop">原文已改 {view.counts.stale}</span> : null}
          {view.speakers.length ? (
            <a className="paths-chip" href="#tr-voices" title="去「配音」一节选音色、生成配音">
              配音 {view.units.filter((u) => voiceState(u) === "ready").length} / {view.units.filter((u) => u.speaker).length}
            </a>
          ) : null}
          <span className="dim">· {live ? `${label}已对玩家开放` : `${label}还没对玩家开放(在发布页打开)`}</span>
        </div>
        <div className="paths-actions">
          {ai.running ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={ai.stop}>
              停下
            </button>
          ) : todo > 0 ? (
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => void ai.start()}>
              {view.counts.done > 0 ? `AI 翻译剩下的 ${todo} 条` : `AI 一键翻译(${todo} 条)`}
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary btn-sm" onClick={exportCsv}>
            导出表格
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy || ai.running} onClick={() => fileInput.current?.click()}>
            导入表格
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".csv,text/csv"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void importCsv(f);
            }}
          />
        </div>
      </div>
      {ai.status ? <p className="graph-panel-hint tr-status">{ai.status}</p> : null}
      {notice ? (
        <p className={notice.error ? "form-error tr-status" : "frame-wall-notice tr-status"} role="status">
          {notice.text}
        </p>
      ) : null}

      <div className="tr-filters">
        <div className="frame-wall-filters" role="tablist" aria-label="按状态筛选">
          {FILTERS.filter(([k]) => k === "all" || counts[k]).map(([k, text]) => (
            <button key={k} type="button" role="tab" aria-selected={filter === k} className={`frame-wall-filter ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>
              {text}
              <span className="frame-wall-count">{counts[k]}</span>
            </button>
          ))}
        </div>
        <input className="tr-search" type="search" placeholder="搜原文或译文" value={q} onChange={(e) => setQ(e.target.value)} aria-label="搜索" />
        {aiInView > 0 ? (
          <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void confirmAll()}>
            这 {aiInView} 条都确认
          </button>
        ) : null}
      </div>
      <p className="tr-keys dim">⌘/Ctrl + Enter 保存(或确认)并跳到下一条;Esc 撤销没存的改动。</p>

      <div className="tr-list" ref={list}>
        {groups.length === 0 ? <p className="frame-wall-empty">{view.units.length ? "这个筛选下没有条目" : "作品里还没有要翻译的文字"}</p> : null}
        {groups.map((g) => (
          <section key={g.key} className="tr-group">
            <header className="tr-group-head">
              <h2>{g.title}</h2>
              <span className="tr-group-count">{g.units.length} 条</span>
              {groupLink(id, g.kind, g.id)}
            </header>
            {g.units.map((u) => (
              <UnitRow
                key={u.key}
                unit={u}
                lang={lang}
                mentions={mentions}
                busy={busy}
                aiBusy={aiKeys.has(u.key)}
                onSave={save}
                onAi={retranslate}
                onNext={focusNext}
                voiceBlock={u.speaker ? voiceBlock(u, view) : null}
                voiceBusy={voiceKeys.has(u.key)}
                onVoice={voiceOne}
                onPlay={play}
              />
            ))}
          </section>
        ))}
      </div>

      {view.orphans.length ? (
        <section className="tr-group tr-orphans">
          <header className="tr-group-head">
            <h2>原文已删的旧译文</h2>
            <span className="tr-group-count">{view.orphans.length} 条</span>
            <button type="button" className="graph-btn" disabled={busy} onClick={() => void cleanOrphans()}>
              全部清掉
            </button>
          </header>
          <p className="graph-panel-hint">原文删掉或改写后挪了位置,这些译文没有对应的句子了,玩家看不到。留着不碍事,清掉更清爽。</p>
          <ul>
            {view.orphans.slice(0, 30).map((o) => (
              <li key={o.key}>
                {o.source ? <span className="dim">{o.source} → </span> : null}
                {o.value}
              </li>
            ))}
            {view.orphans.length > 30 ? <li className="dim">还有 {view.orphans.length - 30} 条</li> : null}
          </ul>
        </section>
      ) : null}

      <VoiceSection projectId={id} view={view} busy={busy} generating={voicing} onPickVoice={(who, v) => void pickVoice(who, v)} onGenerate={generateVoices} />

      <MediaSection projectId={id} view={view} langLabel={label} variantUrl={(a) => urlOf.get(a) ?? null} onPick={pickVariant} />
    </>
  );
}

/** 分组标题旁的「去改原文」 */
function groupLink(id: string, kind: string, entity?: string) {
  const base = `/create/projects/${id}`;
  const href =
    kind === "shot" && entity
      ? `${base}/graph/shot/${entity}`
      : kind === "storyline" && entity
        ? `${base}/graph?storyline=${encodeURIComponent(entity)}`
        : kind === "codex"
          ? `${base}/codex`
          : kind === "work"
            ? `${base}/overview`
            : base;
  return (
    <Link className="tr-group-link" href={href}>
      去改原文 →
    </Link>
  );
}
