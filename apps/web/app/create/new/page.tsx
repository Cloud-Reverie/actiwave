"use client";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api, useMe } from "@actiwave/api/react";
import {
  creatorProjectsQueryRoot,
  type WizardTemplate,
} from "@actiwave/api/react";
import { Modal } from "@/components/modal";
import { BrandLogo } from "@/components/brand-logo";
import { IconCheck, IconPlay } from "@/components/icons";
import type { WizardPolishResult } from "@actiwave/api";
import { useToken } from "@/lib/token";
import { loginHref } from "@/lib/login-redirect";
import { readableText } from "@/lib/media-wall";
import { IDEA_MAX, IDEA_MIN, wizardIdea } from "@/lib/wizard-idea";

/**
 * 新建项目 AI 引导向导(ADR-038):四步 + 预览确认 + 完成去向。
 * ①故事灵感(叙事根+画风,可 AI 润色)→ ②风格模板 → ③命名 → ④AI 生成(SSE 两段 skill,
 * 失败不自动重试,手动重试/跳过 AI 空白创建)→ ⑤落库成功,先玩一遍文字版,再由概览的「下一步」带着做完(ADR-094)。
 * AI 产物先进预览,确认才创建(agents.md §3.6)。
 */

const STYLE_TEMPLATES = [
  {
    key: "palace",
    name: "宫廷争斗",
    tagline: "步步惊心，凤仪天下",
    hint: "宫廷权谋氛围，等级森严，礼制与刀光并存",
  },
  {
    key: "storm",
    name: "云诡波谲",
    tagline: "风云激荡，棋局天下",
    hint: "政治悬疑与多方博弈，情报、站队与反转",
  },
  {
    key: "warm",
    name: "岁月静好",
    tagline: "情窦初开，细水长流",
    hint: "治愈日常质感，含蓄情感，生活细节",
  },
  {
    key: "mystery",
    name: "悬疑推理",
    tagline: "迷雾重重，真相渐显",
    hint: "本格推理气质，线索铺陈，层层剥茧",
  },
  {
    key: "wuxia",
    name: "江湖武侠",
    tagline: "刀光剑影，快意恩仇",
    hint: "武侠江湖，门派恩怨，侠义与逍遥",
  },
  {
    key: "wasteland",
    name: "末世废土",
    tagline: "残垣断壁，人性微光",
    hint: "末日生存，资源稀缺，道德抉择",
  },
  {
    key: "cyberpunk",
    name: "赛博朋克",
    tagline: "霓虹雨夜，机械与心",
    hint: "高科技低生活，义体与资本，雨夜霓虹",
  },
  {
    key: "urban",
    name: "都市情感",
    tagline: "灯火阑珊，聚散离合",
    hint: "现代都市，职场与情感，现实质感",
  },
  {
    key: "xianxia",
    name: "仙侠修真",
    tagline: "御剑乘风，问道长生",
    hint: "修真世界，境界体系，天劫与道心",
  },
  {
    key: "campus",
    name: "校园青春",
    tagline: "少年意气，不负韶华",
    hint: "校园日常，友情与成长，青涩情感",
  },
  {
    key: "horror",
    name: "恐怖惊悚",
    tagline: "寒意侵肌，步步紧逼",
    hint: "心理恐怖，未知威胁，压抑氛围",
  },
  {
    key: "history",
    name: "历史演义",
    tagline: "金戈铁马，王朝更迭",
    hint: "历史群像，战争权谋，家国情怀",
  },
  {
    key: "family",
    name: "家庭伦理",
    tagline: "柴米油盐，悲欢冷暖",
    hint: "家庭关系，代际冲突，现实温度",
  },
  {
    key: "scifi",
    name: "科幻探索",
    tagline: "星辰大海，文明抉择",
    hint: "硬核科幻，星际探索，文明命题",
  },
] as const;

const TYPE_LABEL = { character: "人物", scene: "场景", item: "道具" } as const;

const STEPS = ["故事灵感", "故事风格", "作品命名", "AI 生成", "完成"] as const;

/** 生成三段(与 server wizard.service 的 stage 事件一一对应) */
const GEN_STAGES = [
  { key: "design", label: "构思设定集" },
  { key: "shots", label: "编排故事前段" },
  { key: "endings", label: "写双结局" },
] as const;

/**
 * 生成进度轨道:三节点从左到右,完成一段点亮一段(连线渐变填充),
 * 当前段呼吸动画;失败时停在断点、当前段标红。
 */
function WizardProgress({
  activeKey,
  failed = false,
}: {
  activeKey: string | null;
  failed?: boolean;
}) {
  const activeIdx = GEN_STAGES.findIndex((g) => g.key === activeKey);
  return (
    <ol className="wz-progress" aria-label="生成进度">
      {GEN_STAGES.map((g, i) => {
        const state =
          activeIdx > i
            ? "done"
            : activeIdx === i
              ? failed
                ? "fail"
                : "active"
              : "todo";
        return (
          <li key={g.key} className={`wz-pr-${state}`}>
            <span className="wz-pr-dot">{state === "done" ? "✓" : i + 1}</span>
            <span className="wz-pr-label">{g.label}</span>
            {i < GEN_STAGES.length - 1 && (
              <span className="wz-pr-link" aria-hidden />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export default function WizardPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const token = useToken();
  const me = useMe(typeof token === "string");
  const isCreator = Boolean(me.data?.roles.includes("creator"));

  // 在「我的作品」里已经写好灵感的,直接从选风格开始;「上一步」能回去改
  const [step, setStep] = useState(() => (wizardIdea.get().length >= IDEA_MIN ? 2 : 1));
  const [narrativeRoot, setNarrativeRoot] = useState(wizardIdea.get);
  useEffect(() => wizardIdea.clear(), []);
  const [stylePrompt, setStylePrompt] = useState("");
  const [styleKey, setStyleKey] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [titleSuggestions, setTitleSuggestions] = useState<string[]>([]);

  const [polishPreview, setPolishPreview] = useState<WizardPolishResult | null>(
    null,
  );
  const [polishing, setPolishing] = useState(false);
  const [polishError, setPolishError] = useState<string | null>(null);

  // 生成:stage=进行中阶段;template=产物预览;genError=失败(不自动重试)
  const [stage, setStage] = useState<string | null>(null);
  const [failedStage, setFailedStage] = useState<string | null>(null);
  const [template, setTemplate] = useState<WizardTemplate | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useUnsavedChanges(
    !createdId && Boolean(narrativeRoot || stylePrompt || title),
  );

  // 身份分路:未登录→登录页;登录非创作者→账号页(自助开通)
  useEffect(() => {
    if (token === null) router.replace(loginHref("/create/new"));
    else if (me.data && !isCreator) router.replace("/account");
  }, [token, me.data, isCreator, router]);
  // 离开页面中断 SSE
  useEffect(() => () => abortRef.current?.abort(), []);

  const styleTemplate = useMemo(
    () => STYLE_TEMPLATES.find((t) => t.key === styleKey) ?? null,
    [styleKey],
  );

  const doPolish = async () => {
    setPolishing(true);
    setPolishError(null);
    try {
      const r = await api.wizardPolish({
        narrativeRoot,
        stylePrompt: stylePrompt || undefined,
      });
      setPolishPreview(r);
    } catch (err) {
      setPolishError(err instanceof Error ? err.message : "润色失败，请重试");
    } finally {
      setPolishing(false);
    }
  };

  const doGenerate = async () => {
    setStage("design");
    setFailedStage(null);
    setTemplate(null);
    setGenError(null);
    let cur = "design"; // 断点段记录(error 时 stage 即将清空,进度轨道需知道停在哪)
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      for await (const ev of api.wizardGenerateStream(
        {
          title,
          narrativeRoot,
          stylePrompt: stylePrompt || undefined,
          styleTemplate: styleTemplate
            ? `${styleTemplate.name}(${styleTemplate.tagline};${styleTemplate.hint})`
            : undefined,
        },
        abort.signal,
      )) {
        if (ev.type === "stage") {
          cur = ev.stage;
          setStage(ev.stage);
        } else if (ev.type === "done") setTemplate(ev.result);
        else if (ev.type === "error") {
          setFailedStage(cur);
          setGenError(ev.message);
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setFailedStage(cur);
        setGenError(err instanceof Error ? err.message : "生成失败，请重试");
      }
    } finally {
      setStage(null);
      abortRef.current = null;
    }
  };

  /** 跳过 AI 兜底:空白作品(复用既有创建 API),直接进画布 */
  const createBlank = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const created = await api.creatorCreateProject({ title });
      await qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot] });
      setCreatedId(created.id);
      router.push(`/create/projects/${created.id}/overview`);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : "创建失败，请重试");
    } finally {
      setCreating(false);
    }
  };

  const doCreate = async () => {
    if (!template) return;
    setCreating(true);
    setCreateError(null);
    try {
      const r = await api.wizardCreateProject({ title, template });
      await qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot] });
      setCreatedId(r.id);
      setStep(5);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "创建失败，请重试");
    } finally {
      setCreating(false);
    }
  };

  const canStep1 = narrativeRoot.trim().length >= IDEA_MIN;
  const canStep3 = title.trim().length >= 1;

  return (
    <main className="page wizard-page">
      <header className="wz-head">
        {step === 5 ? (
          <h1>新建作品</h1>
        ) : (
          <>
            <div className="eyebrow">A STORY STARTS WITH YOU</div>
            <h1>让你的故事，从这里开始。</h1>
            <p className="hint">把一个念头交给画布，让角色、场景与选择慢慢生长。</p>
          </>
        )}
      </header>

      <div className={`creation-workspace${step === 5 ? " finished" : ""}`}>
        <div className="creation-main">
          <ol className="wz-steps" aria-label="向导步骤">
            {STEPS.map((label, i) => (
              <li
                key={label}
                className={
                  step > i + 1 || step === 5 ? "done" : step === i + 1 ? "active" : undefined
                }
                aria-current={step === i + 1 ? "step" : undefined}
              >
                <span className="wz-step-dot">
                  {step > i + 1 || step === 5 ? <IconCheck size={13} aria-label="已完成" /> : i + 1}
                </span>
                <span className="wz-step-label">{label}</span>
              </li>
            ))}
          </ol>

          <div className="creation-step-body">
            {step === 1 && (
              <section className="wz-card">
                <label className="wz-field">
                  <span>
                    你的故事灵感 <small>{narrativeRoot.length} / {IDEA_MAX}</small>
                  </span>
                  <textarea
                    value={narrativeRoot}
                    onChange={(e) => setNarrativeRoot(e.target.value)}
                    rows={5}
                    maxLength={IDEA_MAX}
                    placeholder="用一段话写下你心中的故事：主角是谁、处境如何、核心冲突与悬念……（至少 10 字）"
                  />
                </label>
                <label className="wz-field">
                  <span>
                    画面气质 <small>选填 · {stylePrompt.length} / 1000</small>
                  </span>
                  <textarea
                    value={stylePrompt}
                    onChange={(e) => setStylePrompt(e.target.value)}
                    rows={2}
                    maxLength={1000}
                    placeholder="如：水彩手绘风，暖色调，柔软光影……（可留空，交给 AI 建议）"
                  />
                </label>
                {polishError && <p className="wz-error">{polishError}</p>}
                <div className="wz-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={doPolish}
                    disabled={!canStep1 || polishing}
                  >
                    {polishing ? "润色中…（约半分钟）" : "✨ 让 AI 润色"}
                  </button>
                  <span className="spacer" />
                  {!canStep1 && (
                    <span className="wz-need" aria-live="polite">
                      {narrativeRoot.trim()
                        ? `还差 ${IDEA_MIN - narrativeRoot.trim().length} 个字`
                        : "先写下故事灵感（至少 10 个字）"}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canStep1}
                    onClick={() => setStep(2)}
                  >
                    下一步
                  </button>
                </div>
                <div className="wz-blank">
                  <p>不想用 AI？起个名字，直接从空白作品开始自己编排。</p>
                  <div className="wz-blank-row">
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      maxLength={100}
                      aria-label="作品名称"
                      placeholder="作品名称"
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={!canStep3 || creating}
                      onClick={() => void createBlank()}
                    >
                      {creating ? "创建中…" : "创建空白作品"}
                    </button>
                  </div>
                  {genError && <p className="wz-error">{genError}</p>}
                </div>
              </section>
            )}

            {step === 2 && (
              <section className="wz-card">
                <p className="wz-sub">
                  选一个最贴近的故事气质（可不选）
                  {styleTemplate ? `，已选「${styleTemplate.name}」` : ""}
                </p>
                <div className="wz-style-grid">
                  {STYLE_TEMPLATES.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      className={`wz-style-card style-${t.key}${styleKey === t.key ? " selected" : ""}`}
                      aria-pressed={styleKey === t.key}
                      onClick={() =>
                        setStyleKey(styleKey === t.key ? null : t.key)
                      }
                    >
                      <span className="style-art" aria-hidden>
                        {t.name.slice(0, 1)}
                      </span>
                      <span className="wz-style-name">{t.name}</span>
                      <span className="wz-style-tag">{t.tagline}</span>
                    </button>
                  ))}
                </div>
                <div className="wz-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setStep(1)}
                  >
                    上一步
                  </button>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setStep(3)}
                  >
                    下一步
                  </button>
                </div>
              </section>
            )}

            {step === 3 && (
              <section className="wz-card">
                <label className="wz-field">
                  <span>
                    为故事起个名字 <small>{title.length} / 100</small>
                  </span>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={100}
                    placeholder="给你的互动影游起个名字"
                  />
                </label>
                {titleSuggestions.length > 0 && (
                  <div className="wz-chips">
                    {titleSuggestions.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className="wz-chip"
                        onClick={() => setTitle(s)}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                <div className="wz-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    onClick={() => setStep(2)}
                  >
                    上一步
                  </button>
                  <span className="spacer" />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!canStep3}
                    onClick={() => {
                      setStep(4);
                      void doGenerate();
                    }}
                  >
                    开始生成 →
                  </button>
                </div>
                <div className="wz-blank">
                  <p>也可以先创建草稿，自己编排故事。</p>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={!canStep3 || creating}
                    onClick={() => void createBlank()}
                  >
                    {creating ? "创建中…" : "从空白草稿开始 →"}
                  </button>
                  {genError && <p className="wz-error">{genError}</p>}
                </div>
              </section>
            )}

            {step === 4 && (
              <section className="wz-card">
                {stage && (
                  <div className="wz-gen">
                    <span className="ripple" aria-hidden />
                    <p className="wz-gen-stage">
                      {stage === "design"
                        ? "构思设定集（世界观/实体/变量）…"
                        : stage === "shots"
                          ? "编排故事前段（5 分镜+抉择）…"
                          : "写双结局（正向收束/负向落点）…"}
                    </p>
                    <WizardProgress activeKey={stage} />
                    <p className="wz-gen-sub">
                      三段生成各约 1 分钟，请稍候；失败可手动重试。
                    </p>
                  </div>
                )}
                {genError && (
                  <div className="wz-gen-error">
                    <p className="wz-error">{genError}</p>
                    <WizardProgress activeKey={stage ?? failedStage} failed />
                    <div className="wz-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void doGenerate()}
                      >
                        重试
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => void createBlank()}
                      >
                        跳过 AI，创建空白作品
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setStep(1)}
                      >
                        返回修改
                      </button>
                    </div>
                  </div>
                )}
                {template && !stage && (
                  <div className="wz-preview">
                    <h2>生成完毕，确认后创建</h2>
                    <div className="wz-pv-block">
                      <h3>《{title}》</h3>
                      <p className="wz-pv-synopsis">
                        {template.design.synopsis}
                      </p>
                    </div>
                    <div className="wz-pv-block">
                      <h4>设定集（{template.design.entities.length} 实体）</h4>
                      <ul className="wz-pv-entities">
                        {template.design.entities.map((e) => (
                          <li key={e.name}>
                            <span className={`wz-pv-type t-${e.type}`}>
                              {TYPE_LABEL[e.type]}
                            </span>
                            <strong>{e.name}</strong>
                            <span className="wz-pv-profile">{e.profile}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="wz-pv-block">
                      <h4>
                        故事线（5 分镜 → 双结局；变量{" "}
                        <em>{template.design.variable.name}</em>
                        {template.design.variable.min}~
                        {template.design.variable.max}，结局按其高低分流）
                      </h4>
                      <ol className="wz-pv-line">
                        {template.design &&
                          template.story.shots.map((s, i) => (
                            <li
                              key={s.title}
                              className={
                                i === template.story.choice.atShotIndex
                                  ? "has-choice"
                                  : undefined
                              }
                            >
                              <span className="wz-pv-shot-title">
                                {i + 1}. {s.title}
                              </span>
                              {i === template.story.choice.atShotIndex && (
                                <span className="wz-pv-choice">
                                  抉择：
                                  {template.story.choice.options
                                    .map((o) => o.label)
                                    .join(" / ")}
                                </span>
                              )}
                            </li>
                          ))}
                        {template.story.endings.map((e) => (
                          <li
                            key={e.tone}
                            className={
                              e.tone === "good" ? "end-good" : "end-bad"
                            }
                          >
                            <span className="wz-pv-shot-title">
                              {e.tone === "good" ? "✦" : "✧"} {e.title}
                            </span>
                            <span className="wz-pv-choice">
                              {e.tone === "good" ? "正向结局" : "负向结局"}
                            </span>
                          </li>
                        ))}
                      </ol>
                    </div>
                    {createError && <p className="wz-error">{createError}</p>}
                    <div className="wz-actions">
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => void doGenerate()}
                        disabled={creating}
                      >
                        重新生成
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost"
                        onClick={() => setStep(1)}
                        disabled={creating}
                      >
                        返回修改
                      </button>
                      <span className="spacer" />
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void doCreate()}
                        disabled={creating}
                      >
                        {creating ? "创建中…" : "确认创建作品"}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {step === 5 && createdId && template && (
              <section className="wz-card wz-done">
                <div className="wz-done-card" aria-hidden>
                  <small>{title}</small>
                  <p>{readableText(template.story.choice.narration)}</p>
                  {template.story.choice.options.map((o) => (
                    <span key={o.label}>{o.label}</span>
                  ))}
                </div>
                <div className="wz-done-text">
                  <h2>《{title}》已经能玩了</h2>
                  <p>
                    {template.design.entities.filter((e) => e.type === "character").length} 个人物、{template.story.shots.length + template.story.endings.length} 个分镜、
                    {template.story.endings.length} 个结局都写好了。先玩一遍文字版，看看故事顺不顺，画面可以晚点再做。
                  </p>
                  <div className="wz-done-actions">
                    <Link className="btn btn-primary" href={`/create/projects/${createdId}/play`}>
                      <IconPlay size={17} /> 先玩一遍文字版
                    </Link>
                    <Link className="btn btn-secondary" href={`/create/projects/${createdId}/overview`}>
                      进入作品
                    </Link>
                  </div>
                  <div className="wz-done-next">
                    <small>玩完以后，概览页会带你一步步做完</small>
                    <ol>
                      {["定人物长相", "出首帧", "出视频", "发布"].map((t) => (
                        <li key={t}>{t}</li>
                      ))}
                    </ol>
                  </div>
                </div>
              </section>
            )}
          </div>
        </div>
        {step < 5 && <aside className="creation-companion">
          <div className="creation-summary">
            <div className="eyebrow">YOUR STORY AT A GLANCE</div>
            <h2>灵感备忘</h2>
            <dl>
              <dt>作品名</dt>
              <dd>{title || "等待你来命名"}</dd>
              <dt>故事气质</dt>
              <dd>{styleTemplate?.name || "自由探索"}</dd>
              <dt>故事的起点</dt>
              <dd>
                {narrativeRoot ||
                  "写下主角、处境，或一个让你想知道答案的问题。"}
              </dd>
              <dt>画面气质</dt>
              <dd>{stylePrompt || "让画面成为故事的一部分。"}</dd>
            </dl>
          </div>
          <div className="creation-atmosphere">
            <BrandLogo size={72} />
            <h3>
              每一个选择，
              <br />
              都是故事的回响。
            </h3>
            <p>
              先写出你想表达的，
              <br />
              细节可以在创作中慢慢完善。
            </p>
            <span>ACT ON WAVES.</span>
          </div>
          <div className="creation-tip">
            生成结果会先展示供你确认。只有点击「确认创建作品」后，才会保存到作品库。
          </div>
        </aside>}
      </div>
      {polishPreview && (
        <Modal
          title="看看这个新的表达"
          onClose={() => setPolishPreview(null)}
          width={860}
        >
          <div className="polish-comparison">
            <section>
              <h3>你的原稿</h3>
              <p>{narrativeRoot}</p>
              <h4>画面气质</h4>
              <p>{stylePrompt || "未填写"}</p>
            </section>
            <section>
              <h3>AI 建议</h3>
              <p>{polishPreview.narrativeRoot}</p>
              <h4>画面气质</h4>
              <p>{polishPreview.stylePrompt}</p>
            </section>
          </div>
          <p className="hint">采纳后仍可自由修改。</p>
          <div className="dialog-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPolishPreview(null)}
            >
              保留原稿
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setNarrativeRoot(polishPreview.narrativeRoot);
                setStylePrompt(polishPreview.stylePrompt);
                setTitleSuggestions(polishPreview.titleSuggestions);
                setPolishPreview(null);
              }}
            >
              采纳建议
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
