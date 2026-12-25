"use client";

/**
 * 一张设定图的弹框(ADR-098):和分镜页的图片弹框同一个外壳(components/editor-modal)。
 * 左栏是正在用的那张、出过的各轮(点一张就用它)和低频设置;中栏是画面提示词,缺省跟随档案;右栏是「用在哪里」。
 * ← → 在同一个人物的六张图之间走。手机版把同样的内容排成一整页(codex-phone.tsx),数据都从 useEntityImage 来。
 */
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { CodexEntityInfo, CodexImages } from "@actiwave/api";
import { useCreatorCodexEstimate, useCreatorImageModels } from "@actiwave/api/react";
import { ANCHOR_SLOT, CODEX_IMAGE_SLOTS, codexImageSlot, IMAGE_NODE_COUNT_MAX, PROMPT_TEXT_MAX, type CodexImagePrompt } from "@actiwave/dsl";
import { countRow, imageModelRow, ImagePreview, ImageRounds, isDrawing, useRound } from "@/components/editor-modal/images";
import { ConflictChoice, LowList, Section, type LowRow } from "@/components/editor-modal/parts";
import { EditorModalShell, type MenuItem, type PrimaryAction } from "@/components/editor-modal/shell";
import { TextModelPill, type TextModelPick } from "@/components/editor-modal/text-model";
import { IconPublish } from "@/components/icons";
import { genField, shownField } from "@/lib/entity-fields";
import { angleSlots, candidateKey, imageAt, isSlotDrawing, slotRatio, TYPE_LABEL } from "@/lib/entity-look";
import { shotPageHref } from "../graph/shot/[shotId]/canvas-url";
import { SaveMark } from "./entity-fields";
import { costText } from "./entity-media";
import type { CodexDesk } from "./use-codex-desk";
import { useDraft } from "./use-entity-drafts";

export const slotsOf = (e: CodexEntityInfo) => CODEX_IMAGE_SLOTS[e.type];

/** 分镜页带上选中的那一拍 */
const beatHref = (projectId: string, shotId: string, beatId: string) => `${shotPageHref(projectId, shotId)}?node=beat:${encodeURIComponent(beatId)}`;

/** 一张设定图要显示的东西和能做的事:弹框和手机版共用 */
export function useEntityImage({ desk, entity, slot, images }: { desk: CodexDesk; entity: CodexEntityInfo; slot: string; images: CodexImages | undefined }) {
  const spec = codexImageSlot(entity.type, slot)!;
  const draft = useDraft(desk.draftOf(entity));
  const models = useCreatorImageModels(entity.type).data?.items;
  const data = images?.slots.find((s) => s.slot === slot);
  const anchor = slot === ANCHOR_SLOT;
  const needsAnchor = entity.type === "character" && !anchor;
  const anchored = !needsAnchor || imageAt(entity, ANCHOR_SLOT) !== null;

  // 打开时先把刚改的档案存上,跟随档案的提示词才是新的
  useEffect(() => void draft.flush(), [draft]);

  // ---------- 出过的各轮 ----------
  const rounds = useMemo(
    () => (data?.rounds ?? []).map((r) => ({ round: r.round, candidates: r.candidates.map((c) => ({ key: candidateKey(c), status: c.status, url: c.url, error: c.error, assetId: c.assetId, variant: c.variant })) })),
    [data?.rounds],
  );
  const at = useRound(rounds);
  const image = imageAt(entity, slot);
  const pickedKey = image ? candidateKey(image) : undefined;
  const drawing = isSlotDrawing(entity, slot) || rounds.some((r) => r.candidates.some((c) => isDrawing(c.status)));
  const pick = (key: string) => {
    const c = rounds.flatMap((r) => r.candidates).find((x) => x.key === key);
    if (c) void desk.putImage(entity, slot, c);
  };
  const failed = at.round && !drawing && at.round.candidates.every((c) => c.status === "failed") ? (at.round.candidates.find((c) => c.error)?.error ?? "这一轮没出来，再出一轮") : null;
  const mine = image !== null && data !== undefined && !rounds.some((r) => r.candidates.some((c) => c.key === pickedKey));

  // ---------- 出图设置 ----------
  const modelKey = draft.value(genField(slot, "modelKey")) as string | null | undefined;
  const count = draft.value(genField(slot, "count")) as number | null | undefined;
  const size = count ?? spec.count;
  const rows: LowRow[] = [
    countRow({ value: count ?? undefined, fallback: spec.count, max: IMAGE_NODE_COUNT_MAX, onChange: (n) => draft.set(genField(slot, "count"), n ?? null) }),
    {
      key: "refs",
      label: "参考图",
      value: needsAnchor ? "定妆照" : "没有",
      editor: <p className="shc-hint-text">{needsAnchor ? "其他角度都照着定妆照画，才像同一个人。换了定妆照，这里重出一轮就会跟着变。" : "这一张只照文字画。想照着现成的图来，就用「上传」把那张图直接放上。"}</p>,
    },
    imageModelRow({ models, value: modelKey ?? undefined, own: "只有这张图用它", onChange: (key) => draft.set(genField(slot, "modelKey"), key ?? null) }),
    { key: "size", label: "出图尺寸", value: `${spec.width} × ${spec.height}` },
  ];

  // ---------- 画面提示词 ----------
  const field = genField(slot, "prompt");
  const prompt = (draft.value(field) as CodexImagePrompt | null | undefined) ?? null;
  const [blank, setBlank] = useState(false);
  const writing = desk.isWriting(entity, slot);
  const stale = prompt?.src === "ai" && data !== undefined && prompt.basis !== undefined && prompt.basis !== data.basis;
  const text = prompt?.text ?? data?.followText ?? "";
  const tag = writing
    ? { cls: "prompt-busy", text: "AI 正在写…" }
    : !prompt
      ? { cls: "prompt-follow", text: "跟随档案" }
      : prompt.src === "mine"
        ? { cls: "prompt-mine", text: "自己写" }
        : stale
          ? { cls: "prompt-stale", text: "AI 写 · 档案已改" }
          : { cls: "prompt-ai", text: "AI 写" };
  const mode: "write" | "polish" = prompt?.src === "mine" ? "polish" : "write";
  const editor = {
    text: blank ? "" : text,
    follows: !prompt,
    tag,
    writing,
    max: data?.promptMax,
    over: data !== undefined && text.length > data.promptMax,
    conflict: draft.conflictOf(field),
    aiLabel: prompt?.src === "mine" ? "AI 润色" : prompt?.src === "ai" ? "重写" : "AI 写",
    /** 改一个字就是自己写;清空了回到跟随档案(光标还在框里时先空着) */
    change: (next: string) => {
      setBlank(!next.trim());
      const same = next === (data?.followText ?? "");
      draft.set(field, !next.trim() || same ? null : { src: "mine", text: next, writtenAt: new Date().toISOString() });
    },
    leave: () => {
      setBlank(false);
      void draft.flush();
    },
    restore: () => draft.set(field, null),
    write: () => desk.writePrompt(entity, slot, mode),
    stop: () => desk.stopWriting(entity, slot),
    keepMine: () => draft.keepMine(field),
    takeTheirs: () => draft.takeTheirs(field),
    note: prompt
      ? prompt.src === "mine"
        ? "现在以这段字为准，改了档案不会跟着变。点「恢复跟随档案」就又跟着「外观描述」走。"
        : stale
          ? "AI 写完以后档案又改过。点「重写」照现在的档案再写一次，或者恢复跟随档案。"
          : "AI 照着档案写的。在框里改一个字，就以改过的为准。"
      : "改了「外观描述」，这里会跟着变。自己改过这段字以后，就以改过的为准，也能一键改回跟随。",
  };

  // ---------- 用在哪里 ----------
  const following = anchor ? angleSlots(entity.type).filter((s) => imageAt(entity, s.slot)) : [];
  const uses = (images?.uses ?? []).filter((u) => u.slot === slot).map((u) => ({ key: u.shotId, title: u.title?.trim() || "没起名的分镜", beats: u.beats, href: beatHref(desk.projectId, u.shotId, u.firstBeatId) }));
  const beats = uses.reduce((n, u) => n + u.beats, 0);

  // ---------- 出一轮 ----------
  const items = useMemo(() => [{ entity: entity.slug, slot }], [entity.slug, slot]);
  const estimate = useCreatorCodexEstimate(desk.projectId, items);
  const problem = estimate.isPlaceholderData ? undefined : estimate.data?.items[0]?.problem;
  const cost = costText(estimate.isPlaceholderData ? undefined : estimate.data);
  const primary: PrimaryAction = {
    label: rounds.length > 0 || image ? "再生成一轮" : "生成一轮",
    run: () => void desk.generate(items),
    busy: desk.generating,
    disabled: !anchored ? "先定好长相，再出其他角度" : writing ? "AI 正在写提示词，写好再出图" : editor.over ? "提示词太长，先压缩一下" : drawing ? "这一轮还在出，出好了再来" : (problem ?? null),
  };
  const meta = image ? (drawing ? "有图了 · 正在出新的一轮" : anchor ? "有图了 · 全片都照着它画" : "有图了") : drawing ? "正在出图，先出好的那张会自动用上" : (failed ?? (anchored ? "还没有图" : "先定好长相，再出这一张"));

  const menu: MenuItem[] = [
    ...(needsAnchor && image ? [{ key: "anchor", label: "用它当定妆照", run: () => void desk.putImage(entity, ANCHOR_SLOT, image, `${entity.name}的定妆照换成了这张${spec.label}`) }] : []),
    { key: "clear", label: "不用这张图", run: () => void desk.putImage(entity, slot, null, `${entity.name}的${spec.label}拿掉了，图还在资产库里`), disabled: image ? null : "现在没有图" },
  ];

  return {
    spec, draft, image, drawing, failed, mine, rounds, at, pickedKey, pick, rows, editor, following, uses, beats, primary, cost, size, meta, menu, anchor,
    loaded: images !== undefined, ratio: slotRatio(entity.type, slot),
  };
}
export type EntityImage = ReturnType<typeof useEntityImage>;

export interface EntityImageProps {
  desk: CodexDesk;
  entity: CodexEntityInfo;
  slot: string;
  images: CodexImages | undefined;
  textModel: TextModelPick;
  onSlot: (slot: string) => void;
  onLibrary: () => void;
  onUpload: () => void;
  onClose: () => void;
}

export function EntityImageModal(props: EntityImageProps) {
  const { desk, entity, slot, images, onSlot } = props;
  const view = useEntityImage({ desk, entity, slot, images });
  const { spec, editor } = view;
  const { notice } = desk;
  const slots = slotsOf(entity);
  const index = slots.findIndex((s) => s.slot === slot);
  const title = `${entity.name} · ${spec.label}`;
  return (
    <EditorModalShell
      kind={`${TYPE_LABEL[entity.type]}图`}
      title={title}
      titleText={title}
      meta={view.meta}
      width={{ width: 1080, left: 300 }}
      step={{ index, count: slots.length, go: (d) => onSlot(slots[index + d]!.slot) }}
      menu={view.menu}
      focusKey={`${entity.slug}/${slot}`}
      scope=".cast-page"
      foot={
        <>
          <SaveMark draft={view.draft} />
          {notice && (
            <span className={`shc-foot-notice${notice.error ? " bad" : ""}`} role={notice.error ? "alert" : "status"}>
              {notice.text}
              {notice.undo && (
                <button type="button" className="shc-link-btn" onClick={notice.undo}>
                  撤销
                </button>
              )}
              <button type="button" className="shc-link-btn" aria-label="关闭提示" onClick={() => desk.say(null)}>
                ✕
              </button>
            </span>
          )}
        </>
      }
      primary={{ ...view.primary, aside: [`${view.size} 张`, view.cost].filter(Boolean).join(" · ") }}
      onClose={props.onClose}
    >
      <div className="shc-col left">
        <div className="shc-preview">
          <ImagePreview url={view.image?.url} alt={title} ratio={view.anchor ? "1 / 1" : view.ratio} empty={view.drawing ? "正在出图…" : (view.failed ?? "还没有图")} />
          {view.mine && <span className="shc-preview-cap">现在用的是你自己放上的图</span>}
          <ImageRounds rounds={view.rounds} index={view.at.index} onIndex={view.at.setIndex} pickedKey={view.pickedKey} locked={false} onPick={view.pick} ratio={view.ratio} />
        </div>
        <OwnButtons onLibrary={props.onLibrary} onUpload={props.onUpload} />
        <LowList rows={view.rows} title="" />
      </div>
      <div className="shc-col mid">
        <Section
          title="画面提示词"
          className="shc-prompt"
          aside={
            <span className="shc-prompt-tagrow">
              <span className={`shc-chip ${editor.tag.cls}`}>{editor.tag.text}</span>
              {!editor.follows && !editor.writing && (
                <button type="button" className="shc-link-btn" onClick={editor.restore}>
                  恢复跟随档案
                </button>
              )}
            </span>
          }
        >
          <PromptBox editor={editor} rows={12} loading={!view.loaded} />
          <div className="shc-prompt-foot">
            <PromptCount editor={editor} />
            <span className="shc-foot-spacer" />
            <TextModelPill pick={props.textModel} locked={false} />
            <button type="button" className="btn btn-secondary btn-sm shc-ai-btn" onClick={editor.writing ? editor.stop : editor.write}>
              {editor.writing ? "停止" : `✦ ${editor.aiLabel}`}
            </button>
          </div>
          <p className="shc-hint-text">{editor.note}</p>
        </Section>
      </div>
      <aside className="shc-col conn" aria-label="用在哪里">
        <h4 className="shc-sec-title">用在哪里</h4>
        <UsedIn view={view} type={entity.type} onSlot={onSlot} />
      </aside>
    </EditorModalShell>
  );
}

export function OwnButtons({ onLibrary, onUpload }: { onLibrary: () => void; onUpload: () => void }) {
  return (
    <div className="cast-own">
      <button type="button" className="btn btn-secondary btn-sm" onClick={onLibrary}>
        从资产库选
      </button>
      <button type="button" className="btn btn-secondary btn-sm" onClick={onUpload}>
        <IconPublish size={14} /> 上传
      </button>
    </div>
  );
}

export function PromptBox({ editor, rows, loading }: { editor: EntityImage["editor"]; rows: number; loading: boolean }) {
  if (editor.conflict)
    return <ConflictChoice label="画面提示词" mine={shownField("gen//prompt", editor.conflict.mine)} theirs={shownField("gen//prompt", editor.conflict.theirs)} onMine={editor.keepMine} onTheirs={editor.takeTheirs} />;
  return (
    <div className={`shc-prompt-box${editor.follows ? " follow" : ""}${editor.writing ? " writing" : ""}`}>
      <div className="shc-textbox">
        <textarea
          rows={rows}
          aria-label="画面提示词"
          value={editor.text}
          maxLength={PROMPT_TEXT_MAX}
          readOnly={editor.writing || loading}
          placeholder={loading ? "正在读…" : "清空就回到跟随档案"}
          onChange={(e) => editor.change(e.target.value)}
          onBlur={editor.leave}
        />
      </div>
    </div>
  );
}

export function PromptCount({ editor }: { editor: EntityImage["editor"] }) {
  const near = editor.max !== undefined && editor.text.length > editor.max * 0.8;
  return (
    <span className={`shc-prompt-count${editor.over ? " over" : ""}`}>
      {editor.text.length}
      {near ? ` / ${editor.max} 字` : " 字"}
      {editor.over && "，太长了，先压缩一下"}
    </span>
  );
}

/** 照着这张图画的东西 */
export function UsedIn({ view, type, onSlot }: { view: EntityImage; type: CodexEntityInfo["type"]; onSlot: (slot: string) => void }) {
  const { following, uses, anchor } = view;
  return (
    <>
      {anchor && (
        <section className="shc-conn-group">
          <h5>照着它画的角度</h5>
          {following.length > 0 ? (
            <button type="button" className="shc-conn-row" onClick={() => onSlot(following[0]!.slot)}>
              <span>{following.map((s) => s.label).join("、")}</span>
              <em>{following.length} 张</em>
              <span aria-hidden>›</span>
            </button>
          ) : (
            <p className="shc-hint-text">还没有出其他角度。</p>
          )}
        </section>
      )}
      <section className="shc-conn-group">
        <h5>{anchor ? "近景会照着它画的分镜" : "照着它画的分镜"}</h5>
        {uses.map((u) => (
          <Link key={u.key} className="shc-conn-row" href={u.href}>
            <span>{u.title}</span>
            <em>{u.beats} 拍</em>
            <span aria-hidden>›</span>
          </Link>
        ))}
        {uses.length === 0 && <p className="shc-hint-text">{anchor ? "还没有。分镜里有这个人物的近景、特写时会自动照着画。" : `还没有。在分镜画布上把${type === "character" ? "这个人物" : type === "scene" ? "这个场景" : "它"}连到首帧或参考图口，就会照着这张画。`}</p>}
      </section>
      {(uses.length > 0 || following.length > 0) && <p className="shc-hint-text">{anchor ? "换了定妆照，已经出好的图不会自己变。想跟着换，就去那一张重出一轮。" : "换了图，已经出好的首帧和视频不会自己变。想跟着换，就去那一拍重出。"}</p>}
    </>
  );
}
