"use client";
/**
 * 发布页 · 语言(ADR-074 第 1 期):加上英文版、对玩家开放、翻译进度,以及英文版的封面与标题图。
 * 封面与标题图的英文版是「素材的语言版本」:挂在当前选的那张图上,换了中文封面要重新挑英文版。
 * AI 一键翻译(第 2 期):一批一批地译(先名字后正文),每批存下就算数,可以中途停下、下次接着译。
 * 逐条查看与修改在后续的翻译页。
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "@actiwave/api/react";
import type { LocalizationView, ProjectDetail } from "@actiwave/api";

type Languages = NonNullable<ProjectDetail["languages"]>;
const EN = "en";

export function LanguageSettings({
  id,
  project,
  images,
  disabled,
  onLanguages,
}: {
  id: string;
  project: ProjectDetail;
  images: Array<{ assetId: string; url: string | null; name: string; path?: string; variant?: string | null }>;
  disabled: boolean;
  onLanguages: (next: Languages) => Promise<void>;
}) {
  const langs: Languages = project.languages ?? { source: "zh", targets: [] };
  const en = langs.targets.find((t) => t.lang === EN);
  const queryClient = useQueryClient();
  const key = ["creator", "projects", id, "localizations", EN];
  const { data: view, error } = useQuery({
    queryKey: key,
    queryFn: () => api.creatorLocalizations(id, EN),
    enabled: Boolean(en),
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const setEn = (next: { lang: string; live: boolean } | null) =>
    onLanguages({ ...langs, targets: [...langs.targets.filter((t) => t.lang !== EN), ...(next ? [next] : [])] });

  const variantOf = (assetId: string | null | undefined) =>
    assetId ? (view?.media.find((m) => m.assetId === assetId)?.variantAssetId ?? null) : null;

  const pickVariant = async (assetId: string, variant: string | null) => {
    setBusy(true);
    setMsg(null);
    try {
      await api.creatorSaveLocalizations(id, EN, { entries: [{ key: `asset/${assetId}`, value: variant }] });
      await queryClient.invalidateQueries({ queryKey: key });
      setMsg("已保存");
    } catch (err) {
      setMsg((err as Error).message || "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const counts = view?.counts;
  const off = disabled || busy;
  const ai = useAiTranslate(id, EN, () => queryClient.invalidateQueries({ queryKey: key }));
  const todo = view ? aiTodoCount(view) : 0;
  return (
    <div className="publish-languages">
      <label className="graph-panel-hint" style={{ marginTop: 14 }}>
        语言(原文:中文)
      </label>
      <label className="publish-remix">
        <input type="checkbox" checked={Boolean(en)} disabled={off} onChange={(e) => void setEn(e.target.checked ? { lang: EN, live: false } : null)} />
        <span>
          英文版 English<small>加上后试玩时把播放器设置里的语言切到 English 就能看到英文版;去掉不会删掉已有译文。</small>
        </span>
      </label>
      {en && (
        <>
          <label className="publish-remix">
            <input type="checkbox" checked={en.live} disabled={off} onChange={(e) => void setEn({ lang: EN, live: e.target.checked })} />
            <span>
              对玩家开放英文版<small>界面语言是英文的玩家看到英文版。还有没译的文字时发布会被拦下。</small>
            </span>
          </label>
          {error ? (
            <p className="form-error">{(error as Error).message}</p>
          ) : counts ? (
            <p className="graph-panel-hint">
              翻译进度:{counts.done} / {counts.total} 条
              {counts.stale ? `,${counts.stale} 条原文改过(还显示旧译文)` : ""}
              {counts.missing ? `,${counts.missing} 条没译` : ",全部译完"}
            </p>
          ) : null}
          {view && (todo > 0 || ai.running) ? (
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              {ai.running ? (
                <button type="button" className="graph-btn" onClick={ai.stop}>
                  停下
                </button>
              ) : (
                <button type="button" className="graph-btn primary" disabled={disabled} onClick={() => void ai.start()}>
                  {counts && counts.done > 0 ? `AI 翻译剩下的 ${todo} 条` : `AI 一键翻译(${todo} 条)`}
                </button>
              )}
              {ai.running ? <span className="graph-panel-hint">{ai.status}</span> : null}
            </div>
          ) : null}
          {!ai.running && ai.status ? <p className="graph-panel-hint">{ai.status}</p> : null}
          <VariantPicker
            label="英文版封面(不选 = 和中文一样)"
            source={project.coverAssetId}
            missing="先在上面选好中文封面,再挑它的英文版。"
            images={images}
            selected={variantOf(project.coverAssetId)}
            disabled={off}
            onPick={(v) => project.coverAssetId && void pickVariant(project.coverAssetId, v)}
          />
          <VariantPicker
            label="英文版标题图(不选 = 和中文一样)"
            source={project.titleImageAssetId ?? null}
            missing="中文版用的是文字标题,英文版也写文字(作品标题的译文)。"
            images={images}
            selected={variantOf(project.titleImageAssetId)}
            disabled={off}
            titleCells
            onPick={(v) => project.titleImageAssetId && void pickVariant(project.titleImageAssetId, v)}
          />
          {msg ? <p className="graph-panel-hint">{msg}</p> : null}
        </>
      )}
    </div>
  );
}

/** 还要 AI 译的条数(同服务端 aiTodo):没译的,加上 AI 译的、原文改过、没人确认过的 */
function aiTodoCount(view: LocalizationView): number {
  return view.units.filter((u) => u.status === "missing" || (u.status === "stale" && u.origin === "ai" && !u.reviewed && !u.from)).length;
}

/**
 * AI 一键翻译:反复请求「译下一批」直到译完。每批在服务端已存下,停下或出错都不丢已译的;
 * 一批什么都没译回来(模型连着漏同几条)就停,免得空转计费。
 */
function useAiTranslate(id: string, lang: string, refresh: () => Promise<unknown>) {
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const stopped = useRef(false);
  // 离开发布页就不再接着请求下一批(已译的都存下了,回来再点接着译)
  useEffect(() => () => {
    stopped.current = true;
  }, []);

  const start = async () => {
    stopped.current = false;
    setRunning(true);
    setStatus("AI 正在翻译名字(先定下人名地名的译法)…");
    let total = 0;
    let issues = 0;
    try {
      for (;;) {
        const r = await api.creatorAiTranslate(id, lang);
        total += r.translated;
        issues += r.issues.length;
        await refresh();
        if (r.remaining === 0) {
          setStatus(
            total > 0
              ? `译完了,这次译了 ${total} 条${issues ? `,其中 ${issues} 条可能要看一眼(超长或 @ 引用对不上)` : ""}。点「发布前试玩」,把播放器设置里的语言切到 English 看看效果。`
              : "都译好了。",
          );
          break;
        }
        if (r.translated === 0) {
          setStatus(`还有 ${r.remaining} 条 AI 没译出来,再点一次试试。`);
          break;
        }
        if (stopped.current) {
          setStatus(`已停下:这次译了 ${total} 条,还剩 ${r.remaining} 条,下次接着译。`);
          break;
        }
        setStatus(`AI 正在翻译正文:这次已译 ${total} 条,还剩 ${r.remaining} 条…`);
      }
    } catch (err) {
      await refresh();
      setStatus(`${(err as Error).message || "AI 翻译失败"}${total ? `(这次已译的 ${total} 条已存下)` : ""}`);
    } finally {
      setRunning(false);
    }
  };

  const stop = () => {
    stopped.current = true;
    setStatus("这一批译完就停…");
  };

  return { running, status, start, stop };
}

function VariantPicker({
  label,
  source,
  missing,
  images,
  selected,
  disabled,
  titleCells,
  onPick,
}: {
  label: string;
  source: string | null;
  missing: string;
  images: Array<{ assetId: string; url: string | null; name: string; path?: string; variant?: string | null }>;
  selected: string | null;
  disabled: boolean;
  titleCells?: boolean;
  onPick: (variant: string | null) => void;
}) {
  const cell = `cover-cell${titleCells ? " title-image-cell" : ""}`;
  return (
    <>
      <label className="graph-panel-hint" style={{ marginTop: 10 }}>
        {label}
      </label>
      {!source ? (
        <p className="graph-panel-hint">{missing}</p>
      ) : (
        <div className="cover-grid">
          <button type="button" disabled={disabled} className={`${cell}${selected === null ? " selected" : ""}`} onClick={() => onPick(null)}>
            同中文
          </button>
          {images
            .filter((f) => f.assetId !== source)
            .map((f) => (
              <button
                type="button"
                key={`${label}:${f.assetId}`}
                disabled={disabled}
                className={`${cell}${selected === f.assetId ? " selected" : ""}`}
                title={f.path}
                onClick={() => onPick(f.assetId)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.url ?? ""} alt={f.name} />
              </button>
            ))}
        </div>
      )}
    </>
  );
}
