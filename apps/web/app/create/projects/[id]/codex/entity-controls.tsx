"use client";
import { useMemo, useRef, useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCreatorCodex,
  useCreatorCodexSetAnchor,
  useCreatorCodexSetSlot,
  useCreatorImageset,
  creatorProjectsQueryRoot,
} from "@actiwave/api/react";
import {
  PROFILE_EXPAND_SKILL_OF_TYPE,
  type AssetFile,
  type CodexEntityInfo,
} from "@actiwave/api";
import { api } from "@actiwave/api/client";
import { ENTITY_FACT_FIELDS, VISUAL_SLOT_TEMPLATES, entityFactsLine, type EntityPlayer } from "@actiwave/dsl";
import Link from "next/link";
import { ConflictReview } from "@/components/conflict-review";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import { slotLabel } from "@/lib/slot-label";
import { useUnsavedChanges } from "@/lib/unsaved-changes";
import { AssetPickerOverlay } from "./asset-picker";
import { ANCHOR_SLOT, AnchorSection } from "./anchor-section";
import { VoicePicker } from "@/components/voice-picker";
import { useAssetDrop } from "@/lib/asset-drag";
import type { ReactNode } from "react";
import { TERMS } from "@/lib/terms";
import {
  CodexPlayerFields,
  playerDraftError,
  playerDraftOf,
  playerOfDraft,
  samePlayer,
  type PlayerDraft,
} from "./codex-player";
/** 实体卡表单:新建可选类型;编辑态带 AI 触点(简介扩写 SSE / 槽位级生成与换图,ADR-025)。
 *  AI 产出一律先进表单草稿(可改再存),不直接落库——AI 是副驾不是自动驾驶。
 *  生图 prompt 由 server 端 imageset skill 渲染(ADR-020 配置,admin 可改);前端只选槽位。
 *  换图:点槽位 → 选图浮层(全项目文件卡)→ 确认框(带预览)→ 立即落库;AI 图组文件经 variant 引用。 */
export function EntityControls({
  projectId,
  initial,
  focusSlot,
  allowType,
  busy,
  error,
  onSubmit,
  onDirtyChange,
}: {
  projectId: string;
  onDirtyChange?: (dirty: boolean) => void;
  initial?: CodexEntityInfo;
  /** 从画布卡槽位条进入时定位/高亮的目标槽位 */
  focusSlot?: string | null;
  allowType?: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (input: {
    type: "character" | "scene" | "item" | "custom";
    name: string;
    profile: string;
    /** 外观描述(visual.prompt);只在编辑已有实体时提交 */
    visualPrompt?: string;
    /** 图鉴资料(ADR-063);只在编辑已有实体时提交,null=清除 */
    player?: EntityPlayer | null;
    /** 结构化设定字段;只在编辑已有实体、且改过时提交 */
    text?: Record<string, string> | null;
    baseRevision?: number;
  }) => void;
}) {
  const formRevision = useRef(initial?.revision ?? 1);
  const [type, setType] = useState<CodexEntityInfo["type"]>(
    initial?.type ?? "character",
  );
  const [name, setName] = useState(initial?.name ?? "");
  const [profile, setProfile] = useState(initial?.profile ?? "");
  const [visualPrompt, setVisualPrompt] = useState(initial?.visualPrompt ?? "");
  const [player, setPlayer] = useState<PlayerDraft>(() => playerDraftOf(initial?.player));
  const [facts, setFacts] = useState<Record<string, string>>(() => factsOf(initial));
  const baseline = useRef({
    name: initial?.name ?? "",
    profile: initial?.profile ?? "",
    visualPrompt: initial?.visualPrompt ?? "",
    player: playerDraftOf(initial?.player),
    facts: factsOf(initial),
  });
  const playerError = playerDraftError(player);
  // 相关条目的候选:同项目的其他实体(与页面同一份查询缓存)
  const codexList = useCreatorCodex(projectId).data?.entities ?? [];
  const dirty =
    name !== baseline.current.name ||
    profile !== baseline.current.profile ||
    visualPrompt !== baseline.current.visualPrompt ||
    !samePlayer(player, baseline.current.player) ||
    !sameFacts(facts, baseline.current.facts);
  useUnsavedChanges(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const slotTemplates =
    VISUAL_SLOT_TEMPLATES[
      (type as keyof typeof VISUAL_SLOT_TEMPLATES) ?? "custom"
    ] ?? VISUAL_SLOT_TEMPLATES.custom;
  // AI 简介扩写:SSE 增量进 textarea(可改再存)
  const [expanding, setExpanding] = useState(false);
  const [confirmingExpand, setConfirmingExpand] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  // AI 立绘:generate → 轮询 → ready 预览 → adopt(slot 记录发起槽位,便于文案)
  const [image, setImage] = useState<{
    assetId: string;
    status: string;
    url: string | null;
    slot?: string;
    /** 失败原因(槽位产物的 error,旧单张任务取 meta.error) */
    error?: string | null;
  } | null>(null);
  const queryClient = useQueryClient();
  // 设定集图组(imageset skill):单槽位重生成 + 全套生成(任务队列页查看/采纳)
  const imageset = useCreatorImageset();
  const [imagesetBusy, setImagesetBusy] = useState(false);
  const [imagesetNotice, setImagesetNotice] = useState<string | null>(null);
  // 换图(ADR-025):选图浮层 + 确认框
  const setSlotImage = useCreatorCodexSetSlot();
  const [picker, setPicker] = useState<{ slot: string; label: string } | null>(
    null,
  );
  const [confirming, setConfirming] = useState<{
    slot: string;
    label: string;
    file: AssetFile;
  } | null>(null);

  // 槽位行数据:模板槽在前 + 卡上已有槽补后(与画布卡槽位条同规则)
  const slotRows = useMemo(() => {
    if (!initial) return [];
    const templateSlots = slotTemplates.map((t) => t.slot);
    const urlOf = new Map(initial.media.slots.map((s) => [s.slot, s.url]));
    const refOf = new Map(initial.media.slots.map((s) => [s.slot, { assetId: s.assetId, variant: s.variant ?? undefined }]));
    const extra = initial.media.slots
      .map((s) => s.slot)
      .filter((s) => !templateSlots.includes(s));
    return [...templateSlots, ...extra].map((slot) => ({
      slot,
      label: slotLabel(slot),
      url: urlOf.get(slot) ?? null,
      ref: refOf.get(slot),
    }));
  }, [initial, slotTemplates]);

  // 定妆照(ADR-056):改卡后同步表单 revision(采纳候选不回 revision,重新拉一次)
  const setAnchor = useCreatorCodexSetAnchor();
  const anchor = initial?.media.anchor ?? null;
  const syncRevision = async (revision?: number) => {
    if (revision !== undefined) {
      formRevision.current = revision;
    } else if (initial) {
      const fresh = (await api.creatorCodexList(projectId)).entities.find((e) => e.slug === initial.slug);
      if (fresh) formRevision.current = fresh.revision;
    }
    await queryClient.invalidateQueries({ queryKey: creatorProjectsQueryRoot });
  };
  const markAsAnchor = async (ref: { assetId: string; variant?: string }) => {
    if (!initial) return;
    setAiError(null);
    try {
      const updated = await setAnchor.mutateAsync({ id: projectId, slug: initial.slug, baseRevision: formRevision.current, ...ref });
      await syncRevision(updated.revision);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "定妆照设置失败");
    }
  };
  // 配音音色(ADR-058):选了立即落库,不跟简介草稿走
  const [savingVoice, setSavingVoice] = useState(false);
  const saveVoice = async (voice: string | null) => {
    if (!initial) return;
    setAiError(null);
    setSavingVoice(true);
    try {
      const updated = await api.creatorCodexUpdate(projectId, initial.slug, { baseRevision: formRevision.current, voice });
      await syncRevision(updated.revision);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "音色保存失败");
    } finally {
      setSavingVoice(false);
    }
  };
  // 人物没有定妆照时,「生成全套」先提示(可以跳过,按原方式生成)
  const [askAnchorFirst, setAskAnchorFirst] = useState(false);

  // 画布槽位条进入:滚动定位 + 高亮
  useEffect(() => {
    if (!focusSlot) return;
    document
      .getElementById(`entity-slot-row-${focusSlot}`)
      // 定妆照的候选出在这一块下面,滚到顶上才看得到
      ?.scrollIntoView({ block: focusSlot === ANCHOR_SLOT ? "start" : "nearest", behavior: "smooth" });
  }, [focusSlot, slotRows.length]);

  const generateImagesetAll = async (skipAnchorCheck = false) => {
    if (!initial?.slug) return;
    if (!skipAnchorCheck && initial.type === "character" && !initial.media.anchor) {
      setAskAnchorFirst(true);
      return;
    }
    setAskAnchorFirst(false);
    setAiError(null);
    setImagesetNotice(null);
    setImagesetBusy(true);
    try {
      const res = await imageset.mutateAsync({
        id: projectId,
        entitySlug: initial.slug,
      });
      setImagesetNotice(
        `已发起设定集生成任务（${res.slots.length} 张一套，在任务队列查看进度，完成后可整组采纳）`,
      );
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "生成发起失败");
    } finally {
      setImagesetBusy(false);
    }
  };

  const expandProfile = () => {
    // 已有内容(手写或上一轮 AI)时先确认:重生成会整段替换,防误触丢稿
    if (profile.trim()) {
      setConfirmingExpand(true);
      return;
    }
    void doExpand();
  };

  const doExpand = async () => {
    setConfirmingExpand(false);
    setExpanding(true);
    setAiError(null);
    setProfile("");
    try {
      // skill 按实体类型拆分(character/scene/item 各自模板,类型纪律所见即所得)
      for await (const ev of api.runSkillStream(
        projectId,
        PROFILE_EXPAND_SKILL_OF_TYPE[type],
        {
          name,
          // 结构化设定(表单里当前的值)放在现有简介前面,扩写时照着写
          profile: [entityFactsLine({ type, text: facts }), initial?.profile ?? ""].filter((v) => v.trim()).join("\n"),
        },
      )) {
        if (ev.type === "delta") setProfile((p) => p + ev.text);
        if (ev.type === "error") setAiError(ev.message);
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "AI 扩写失败");
    } finally {
      setExpanding(false);
    }
  };

  const generatePortrait = async (targetSlot: string) => {
    setAiError(null);
    try {
      // 编辑态恒有 slug:走 imageset skill(server 用 skill 配置渲染 prompt,类型模板+槽位构图)
      const res = await imageset.mutateAsync({
        id: projectId,
        entitySlug: initial!.slug,
        slots: [targetSlot],
      });
      setImage({
        assetId: res.id,
        status: "pending",
        url: null,
        slot: targetSlot,
      });
      await pollPortrait(res.id);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "立绘生成失败");
      setImage(null);
    }
  };

  /** 轮询单槽位任务(最多 90s;超时后可去任务队列页继续看) */
  const pollPortrait = async (assetId: string) => {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const st = await api.creatorGetAsset(projectId, assetId);
      const error =
        st.items?.find((it) => it.error)?.error ??
        (typeof st.meta?.error === "string" ? st.meta.error : null);
      setImage((prev) =>
        prev ? { ...prev, status: st.status, url: st.url, error } : prev,
      );
      if (st.status === "ready" || st.status === "failed") break;
    }
  };

  /** 重试这一张:只重跑失败的槽位(复用任务重试,预算重新预占) */
  const retryPortrait = async () => {
    if (!image) return;
    setAiError(null);
    try {
      await api.creatorRetryAsset(projectId, image.assetId);
      setImage({ ...image, status: "pending", url: null, error: null });
      await pollPortrait(image.assetId);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "重试失败");
    }
  };

  const adoptPortrait = async () => {
    if (!image) return;
    setAiError(null);
    try {
      const res = await api.creatorAdoptAsset(projectId, image.assetId);
      setImage({ ...image, url: res.url, status: "adopted" });
      // 采纳已回填实体卡槽位(server),刷新画布让卡上缩略图立即可见
      await queryClient.invalidateQueries({
        queryKey: creatorProjectsQueryRoot,
      });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "采纳失败");
    }
  };

  /** 换图确认:写 AssetRef(图组文件带 variant 定位来源槽位),立即落库并刷新画布 */
  const applySlotFile = async () => {
    if (!confirming || !initial) return;
    setAiError(null);
    try {
      const updated = await setSlotImage.mutateAsync({
        id: projectId,
        slug: initial.slug,
        baseRevision: formRevision.current,
        slot: confirming.slot,
        assetId: confirming.file.assetId,
        variant: confirming.file.variant ?? undefined,
      });
      formRevision.current = updated.revision;
      setConfirming(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "槽位切换失败");
    }
  };

  /** 清空槽位(移除 visual.slots 中的引用;文件仍在资产库)。确认走应用内 Modal(内嵌 webview 无原生 confirm) */
  const [clearing, setClearing] = useState<{
    slot: string;
    label: string;
  } | null>(null);
  const submitClearSlot = async () => {
    if (!initial || !clearing) return;
    setAiError(null);
    try {
      const updated = await setSlotImage.mutateAsync({
        id: projectId,
        slug: initial.slug,
        baseRevision: formRevision.current,
        slot: clearing.slot,
        assetId: null,
      });
      formRevision.current = updated.revision;
      setClearing(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "清空失败");
    }
  };

  return (
    <>
      {initial && (
        <p className="graph-panel-hint dim">引用标识：{initial.slug}</p>
      )}
      {allowType && (
        <Select<CodexEntityInfo["type"]>
          value={type}
          onChange={setType}
          options={[
            { value: "character", label: "角色 character" },
            { value: "scene", label: "场景 scene" },
            { value: "item", label: "物品 item" },
            { value: "custom", label: "自定义 custom" },
          ]}
        />
      )}
      <input
        value={name}
        maxLength={100}
        placeholder="资产名称"
        onChange={(e) => setName(e.target.value)}
      />
      {initial && ENTITY_FACT_FIELDS[initial.type].length > 0 && (
        <div className="entity-fact-fields" role="group" aria-label="结构化设定">
          {ENTITY_FACT_FIELDS[initial.type].map((f) => (
            <label key={f.key} className={f.max > 60 ? "wide" : undefined}>
              <span>{f.label}</span>
              <input
                value={facts[f.key] ?? ""}
                maxLength={f.max}
                placeholder={f.placeholder}
                onChange={(e) => setFacts((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </label>
          ))}
          <p className="graph-panel-hint dim">
            {initial.type === "character"
              ? "都可以不填。AI 写台词和小传时全部参考；生成形象图只用身份和年龄。"
              : "都可以不填。AI 写剧情和生成画面时都会参考。"}
          </p>
          <span className="entity-fact-caption">简介</span>
        </div>
      )}
      <textarea
        className="graph-panel-textarea"
        rows={10}
        maxLength={20000}
        placeholder="描述人物的经历、性格与口吻，或场景的布局、光线与氛围。"
        value={profile}
        onChange={(e) => setProfile(e.target.value)}
      />
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn"
          disabled={expanding || allowType || !name.trim()}
          title={
            allowType
              ? "先创建实体卡后再用 AI 扩写"
              : "AI 生成简介草稿，可改再存"
          }
          onClick={expandProfile}
        >
          {expanding ? "AI 扩写中…" : "✨ AI 扩写简介"}
        </button>
        {initial && (
          <section className="entity-slot-section" aria-label="视觉槽位">
            <header className="entity-slot-header">
              <span className="entity-slot-title">
                视觉槽位（点击「换图」选用资产库图片）
              </span>
              <button
                type="button"
                className="graph-btn"
                disabled={expanding || imagesetBusy || !name.trim()}
                title="按类型生成全套槽位（人物=头像特写+前后左右全身 5 张；场景=全景定场；物品=本体图），在任务队列页查看进度与采纳"
                onClick={() => void generateImagesetAll()}
              >
                {imagesetBusy ? "已发起…" : "🎞 生成全套"}
              </button>
            </header>
            {askAnchorFirst && (
              <div className="entity-anchor-ask">
                <p>
                  还没有定妆照。先定一张，全套 5 张都会以它为参考，长得更像同一个人；也可以跳过，按原来的方式各自生成。
                </p>
                <div className="graph-panel-actions">
                  <button type="button" className="graph-btn" onClick={() => setAskAnchorFirst(false)}>
                    先去定妆照
                  </button>
                  <button type="button" className="graph-btn ghost" onClick={() => void generateImagesetAll(true)}>
                    跳过，直接生成
                  </button>
                </div>
              </div>
            )}
            {initial.type === "character" && (
              <div className="graph-panel-field">
                配音音色（这个人物的对白都用它配音）
                <VoicePicker
                  projectId={projectId}
                  value={initial.voice}
                  disabled={savingVoice}
                  onChange={(voice) => void saveVoice(voice)}
                />
              </div>
            )}
            {initial.type === "character" && (
              <AnchorSection
                projectId={projectId}
                entity={initial}
                revision={() => formRevision.current}
                disabled={expanding || !name.trim()}
                focus={focusSlot === ANCHOR_SLOT}
                onChanged={syncRevision}
                onError={setAiError}
              />
            )}
            <p className="graph-panel-hint dim">{TERMS.slot} {TERMS.adopt}</p>
            <div className="entity-slot-list">
              {slotRows.map((row) => (
                <SlotDropRow
                  key={row.slot}
                  id={`entity-slot-row-${row.slot}`}
                  className={`entity-slot-row${focusSlot === row.slot ? " focus" : ""}`}
                  onDropImage={(file) =>
                    setConfirming({ slot: row.slot, label: row.label, file })
                  }
                >
                  {row.url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      className="entity-slot-thumb"
                      src={row.url}
                      alt={row.label}
                    />
                  ) : (
                    <span className="entity-slot-thumb empty" aria-hidden>
                      🖼
                    </span>
                  )}
                  <div className="entity-slot-info">
                    <span className="entity-slot-name">{row.label}</span>
                    <span className="entity-slot-hint">
                      {row.url
                        ? anchor && row.ref && anchor.assetId === row.ref.assetId && (anchor.variant ?? undefined) === row.ref.variant
                          ? "已挂图 · 定妆照"
                          : "已挂图"
                        : "未设置"}
                    </span>
                  </div>
                  <div className="entity-slot-ops">
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={setSlotImage.isPending}
                      title="从资产库（上传/AI 生成）选一张挂到此槽位"
                      onClick={() =>
                        setPicker({ slot: row.slot, label: row.label })
                      }
                    >
                      换图
                    </button>
                    <button
                      type="button"
                      className="graph-btn"
                      disabled={
                        expanding ||
                        !name.trim() ||
                        image?.status === "pending" ||
                        image?.status === "generating"
                      }
                      title={`AI 生成此槽位图，预览后采纳（${row.label}）`}
                      onClick={() => void generatePortrait(row.slot)}
                    >
                      AI
                    </button>
                    {row.url && row.ref && initial.type === "character" && (
                      <button
                        type="button"
                        className="graph-btn ghost"
                        disabled={setAnchor.isPending}
                        title="把这一张设为定妆照（引用同一个文件，不复制）"
                        onClick={() => void markAsAnchor(row.ref!)}
                      >
                        设为定妆照
                      </button>
                    )}
                    {row.url && (
                      <button
                        type="button"
                        className="graph-btn ghost"
                        disabled={setSlotImage.isPending}
                        onClick={() =>
                          setClearing({ slot: row.slot, label: row.label })
                        }
                        title="移除此槽位的引用（文件保留在资产库）"
                      >
                        清空
                      </button>
                    )}
                  </div>
                </SlotDropRow>
              ))}
            </div>
          </section>
        )}
        {imagesetNotice && (
          <p className="graph-panel-hint">
            {imagesetNotice}
            <Link href="/create/tasks" className="task-queue-link">
              前往任务队列 →
            </Link>
          </p>
        )}
      </div>
      {image &&
        (image.status === "ready" || image.status === "adopted") &&
        image.url && (
          <div className="entity-portrait">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.url} alt="AI 生成预览" />
            {image.status === "ready" && (
              <button
                type="button"
                className="graph-btn primary"
                onClick={adoptPortrait}
              >
                采纳这张
              </button>
            )}
            {image.status === "adopted" && (
              <p className="graph-panel-hint">已采纳（转正存储）</p>
            )}
          </div>
        )}
      {image?.status === "failed" && (
        <div className="entity-portrait">
          <p className="form-error">
            {image.slot ? `「${slotLabel(image.slot)}」` : "这张"}生成失败
            {image.error ? `:${image.error}` : ""}
          </p>
          <button type="button" className="graph-btn" onClick={retryPortrait}>
            重试这一张
          </button>
        </div>
      )}
      <p className="graph-panel-hint dim">
        {profile.length} / 20000 · 修改后点保存落库
      </p>
      {initial && (
        <label className="entity-visual-prompt">
          <span>外观描述</span>
          <textarea
            className="graph-panel-textarea"
            rows={3}
            maxLength={2000}
            placeholder={
              type === "character"
                ? "只写看得见的：年龄、发型、脸型、衣着、配饰。例：三十出头，黑色短须，深蓝立领制服"
                : type === "scene"
                  ? "只写看得见的：空间、陈设、材质、光线。例：狭长铁甲走廊，铆钉舷窗，冷白顶灯"
                  : "只写看得见的：形状、材质、颜色、细节"
            }
            value={visualPrompt}
            onChange={(e) => setVisualPrompt(e.target.value)}
          />
          <span className="graph-panel-hint dim">
            生成图组时优先用这里，填了就不再截取简介；简介里的书名号、台词容易让画面里冒出文字。
          </span>
        </label>
      )}
      {initial && (
        <CodexPlayerFields
          projectId={projectId}
          value={player}
          onChange={setPlayer}
          type={initial.type}
          self={initial.slug}
          entities={codexList}
        />
      )}
      {initial && playerError && <p className="form-error">{playerError}</p>}
      {(error || aiError) && <p className="form-error">{error ?? aiError}</p>}
      {initial && (error ?? aiError)?.includes("其他会话") && (
        <ConflictReview
          local={{ name, profile }}
          load={async () =>
            (await api.creatorCodexList(projectId)).entities.find(
              (e) => e.slug === initial.slug,
            )!
          }
          onReload={(latest) => {
            formRevision.current = latest.revision;
            baseline.current = {
              name: latest.name,
              profile: latest.profile,
              visualPrompt: latest.visualPrompt ?? "",
              player: playerDraftOf(latest.player),
              facts: factsOf(latest),
            };
            setName(latest.name);
            setProfile(latest.profile);
            setVisualPrompt(latest.visualPrompt ?? "");
            setPlayer(playerDraftOf(latest.player));
            setFacts(factsOf(latest));
          }}
          onRebase={(latest) => {
            formRevision.current = latest.revision;
          }}
        />
      )}
      <div className="graph-panel-actions">
        <button
          type="button"
          className="graph-btn primary"
          disabled={busy || !name.trim() || Boolean(initial && playerError)}
          onClick={() =>
            onSubmit({
              type: type as "character",
              name: name.trim(),
              profile: profile.trim(),
              ...(initial ? { visualPrompt: visualPrompt.trim() } : {}),
              ...(initial && !samePlayer(player, baseline.current.player) ? { player: playerOfDraft(player) } : {}),
              ...(initial && !sameFacts(facts, baseline.current.facts) ? { text: facts } : {}),
              baseRevision: formRevision.current,
            })
          }
        >
          {busy ? "保存中…" : allowType ? "创建实体卡" : "保存"}
        </button>
      </div>

      {/* 换图浮层与确认框(fixed 定位,挂在表单末尾不影响布局) */}
      {picker && (
        <AssetPickerOverlay
          projectId={projectId}
          slotName={picker.label}
          onClose={() => setPicker(null)}
          onPick={(file) => {
            setConfirming({ slot: picker.slot, label: picker.label, file });
            setPicker(null); // 选中即收起浮层,再弹确认框(用户交互定稿)
          }}
        />
      )}
      {confirming && confirming.file.url && (
        <Modal title="切换槽位图" onClose={() => setConfirming(null)}>
          <div className="slot-confirm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={confirming.file.url} alt={confirming.file.name} />
            <p>
              将槽位「<strong>{confirming.label}</strong>」切换为：
              <br />
              <span className="slot-confirm-path">{confirming.file.path}</span>
            </p>
            {(error || aiError) && (
              <p className="form-error">{error ?? aiError}</p>
            )}
            <div className="slot-confirm-actions">
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setConfirming(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="graph-btn primary"
                disabled={setSlotImage.isPending}
                onClick={() => void applySlotFile()}
              >
                {setSlotImage.isPending ? "切换中…" : "确认切换"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {clearing && (
        <Modal title="清空槽位" onClose={() => setClearing(null)}>
          <div className="slot-confirm">
            <p>
              清空槽位「<strong>{clearing.label}</strong>」的图？
              <br />
              <span className="hint">文件保留在资产库，可随时重新挂上。</span>
            </p>
            <div className="slot-confirm-actions">
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setClearing(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="graph-btn danger"
                disabled={setSlotImage.isPending}
                onClick={() => void submitClearSlot()}
              >
                {setSlotImage.isPending ? "清空中…" : "确认清空"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {confirmingExpand && (
        <Modal title="重新生成简介" onClose={() => setConfirmingExpand(false)}>
          <div className="slot-confirm">
            <p>
              当前简介已有内容，重新生成将<strong>整段替换</strong>
              （以落库版本为底稿）。
              <br />
              <span className="hint">
                生成结果先进草稿，可改再存；不想替换就点取消。
              </span>
            </p>
            {(error || aiError) && (
              <p className="form-error">{error ?? aiError}</p>
            )}
            <div className="slot-confirm-actions">
              <button
                type="button"
                className="graph-btn ghost"
                onClick={() => setConfirmingExpand(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="graph-btn primary"
                disabled={expanding}
                onClick={() => void doExpand()}
              >
                {expanding ? "生成中…" : "替换并重新生成"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

/** 槽位行:接资产栏拖来的图片(ADR-051),走与「换图」相同的确认框 */
/** 结构化设定字段的表单值:只取本类型的键(其他键服务端原样保留) */
function factsOf(entity: Pick<CodexEntityInfo, "type" | "text"> | undefined): Record<string, string> {
  if (!entity) return {};
  return Object.fromEntries(ENTITY_FACT_FIELDS[entity.type].map((f) => [f.key, entity.text?.[f.key] ?? ""]));
}

function sameFacts(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => (a[k] ?? "").trim() === (b[k] ?? "").trim());
}

function SlotDropRow({
  id,
  className,
  onDropImage,
  children,
}: {
  id: string;
  className: string;
  onDropImage: (file: AssetFile) => void;
  children: ReactNode;
}) {
  const { dropProps, over, armed } = useAssetDrop("image", onDropImage);
  return (
    <div
      id={id}
      className={`${className}${over ? " asset-drop-over" : ""}${armed ? " asset-drop-armed" : ""}`}
      {...dropProps}
    >
      {children}
    </div>
  );
}
