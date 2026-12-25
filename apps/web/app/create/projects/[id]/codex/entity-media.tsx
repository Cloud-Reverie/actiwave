"use client";

/**
 * 设定条目的图(ADR-098):一张大的主图(定妆照、定场图、本体图)和下面的其他角度。点任何一张都打开图片弹框;
 * 还没有主图时,大图的位置放「定长相」。从素材栏把图拖上来直接换上,可以撤销。电脑版和手机版共用。
 */
import { useMemo } from "react";
import type { AssetFile, CodexEntityInfo, CodexImages } from "@actiwave/api";
import { useCreatorCodexEstimate } from "@actiwave/api/react";
import { mainCodexSlot, type CodexImageSlot } from "@actiwave/dsl";
import { IconImage, IconPlus, IconPublish, IconUser } from "@/components/icons";
import { useAssetDrop } from "@/lib/asset-drag";
import { angleSlots, fillAnglesLabel, imageAt, isSlotDrawing, missingAngles, roundFailure } from "@/lib/entity-look";
import { points } from "@/lib/usage-format";
import type { CodexDesk } from "./use-codex-desk";

/** 「约 5.7 点」;全在自己电脑上出时「不花点数」;还没算好时为空 */
export function costText(data: { totalMpt: number; items: ReadonlyArray<{ local?: boolean; problem?: string }> } | undefined): string | null {
  if (!data) return null;
  const going = data.items.filter((i) => !i.problem);
  if (going.length === 0) return null;
  return going.every((i) => i.local) ? "不花点数" : `约 ${points(data.totalMpt)}`;
}
const withCost = (label: string, cost: string | null) => (cost ? `${label} · ${cost}` : label);

const EMPTY: Record<CodexEntityInfo["type"], { title: string; text: string; action: string }> = {
  character: { title: "还没定长相", text: "出两张半身像，先用第一张，想换点开就行。后面的画面都照着它画，才像同一个人。", action: "定长相" },
  scene: { title: "还没有定场图", text: "出两张，先用第一张，想换点开就行。后面在这里发生的画面照着它画，地方才不会变样。", action: "出定场图" },
  item: { title: "还没有本体图", text: "出两张，先用第一张，想换点开就行。后面拍到它的画面可以照着它画。", action: "出本体图" },
  custom: { title: "还没有本体图", text: "出两张，先用第一张，想换点开就行。后面拍到它的画面可以照着它画。", action: "出本体图" },
};

export interface EntityMediaProps {
  desk: CodexDesk;
  entity: CodexEntityInfo;
  images: CodexImages | undefined;
  /** 改译文时只能看 */
  locked: string | null;
  onOpen: (slot: string) => void;
  /** 从资产库选、上传一张用在这一格 */
  onOwn: (slot: string) => void;
}

export function EntityMedia({ desk, entity, images, locked, onOpen, onOwn }: EntityMediaProps) {
  const main = mainCodexSlot(entity.type);
  const angles = angleSlots(entity.type);
  const image = imageAt(entity, main.slot);
  const drawing = isSlotDrawing(entity, main.slot);
  const failure = !image && !drawing ? roundFailure(images?.slots.find((s) => s.slot === main.slot)) : null;
  const missing = missingAngles(entity);
  const look = useMemo(() => (image || drawing || locked ? [] : [{ entity: entity.slug, slot: main.slot }]), [image, drawing, locked, entity.slug, main.slot]);
  const fill = useMemo(() => (!image || locked ? [] : missing.map((s) => ({ entity: entity.slug, slot: s.slot }))), [image, locked, missing, entity.slug]);
  const lookCost = costText(useCreatorCodexEstimate(desk.projectId, look).data);
  const fillCost = costText(useCreatorCodexEstimate(desk.projectId, fill).data);
  const fillLabel = image && !locked ? fillAnglesLabel(entity) : null;
  const have = angles.filter((s) => imageAt(entity, s.slot)).length;
  const words = EMPTY[entity.type];
  const drop = useDropImage(desk, entity, main, locked);
  const ratio = `${main.width} / ${main.height}`;

  const start = (items: Array<{ entity: string; slot: string }>, done: string) =>
    void desk.generate(items).then((ok) => ok && desk.say({ text: done }));

  return (
    <div className="cast-media">
      <div className={`cast-hero${drop.over ? " drop" : ""}${drop.armed ? " armed" : ""}`} style={{ aspectRatio: ratio }} {...drop.dropProps}>
        {image ? (
          <button type="button" className="cast-hero-image" aria-label={`${entity.name}的${main.label}：${locked ? "看大图" : "换一张"}`} title={locked ?? undefined} disabled={Boolean(locked)} onClick={() => onOpen(main.slot)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
            <img src={image.url!} alt={`${entity.name}的${main.label}`} />
            <span className="cast-hero-tag">{drawing ? `${main.label} · 正在出新的一轮` : main.label}</span>
            {!locked && (
              <span className="cast-hero-swap">
                <IconImage size={15} /> 换一张
              </span>
            )}
          </button>
        ) : drawing ? (
          <button type="button" className="cast-hero-empty busy" onClick={() => onOpen(main.slot)}>
            <span className="cast-hero-icon spin">
              <IconUser size={26} />
            </span>
            <b>{entity.type === "character" ? "正在定长相" : `正在出${main.label}`}</b>
            <span>要一两分钟，先出好的那张会自动用上。可以先去做别的。</span>
          </button>
        ) : (
          <div className="cast-hero-empty">
            <span className="cast-hero-icon">{entity.type === "character" ? <IconUser size={26} /> : <IconImage size={26} />}</span>
            <b>{words.title}</b>
            <span>{failure ? `上一轮没出来：${failure}` : words.text}</span>
            {locked ? null : (
              <>
                <button type="button" className="btn btn-primary" disabled={desk.generating} onClick={() => start(look, `开始出${entity.name}的${main.label}了，先出好的那张会自动用上`)}>
                  {withCost(failure ? "再出一轮" : words.action, lookCost)}
                </button>
                <span className="cast-hero-links">
                  <button type="button" className="cast-link" onClick={() => onOwn(main.slot)}>
                    <IconPublish size={14} /> 用我自己的图
                  </button>
                  <button type="button" className="cast-link" onClick={() => onOpen(main.slot)}>
                    改提示词
                  </button>
                </span>
              </>
            )}
          </div>
        )}
      </div>
      {angles.length > 0 && (
        <section className={image ? "cast-angles" : "cast-angles off"} aria-label="其他角度">
          <div className="cast-angles-head">
            <h3>其他角度</h3>
            <span>{image || have > 0 ? `${have}/${angles.length}` : "定好长相再出"}</span>
            {fillLabel && (
              <button type="button" className="cast-link" disabled={desk.generating} onClick={() => start(fill, `开始出 ${fill.length} 个角度了，出好会自动用上`)}>
                {withCost(fillLabel, fillCost)}
              </button>
            )}
          </div>
          <div className="cast-angle-row">
            {angles.map((s) => (
              <Angle key={s.slot} desk={desk} entity={entity} slot={s} failed={roundFailure(images?.slots.find((x) => x.slot === s.slot))} locked={locked} ready={image !== null} onOpen={onOpen} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Angle({ desk, entity, slot, failed, locked, ready, onOpen }: { desk: CodexDesk; entity: CodexEntityInfo; slot: CodexImageSlot; failed: string | null; locked: string | null; ready: boolean; onOpen: (slot: string) => void }) {
  const url = imageAt(entity, slot.slot)?.url;
  const drawing = isSlotDrawing(entity, slot.slot);
  const drop = useDropImage(desk, entity, slot, locked);
  const state = drawing ? "正在出图" : url ? "点开换图" : failed ? `没出来：${failed}` : "还没有图";
  return (
    <button
      type="button"
      className={`cast-angle${url ? "" : " empty"}${drawing ? " busy" : ""}${drop.over ? " drop" : ""}`}
      disabled={Boolean(locked) || (!ready && !url)}
      title={locked ?? (ready || url ? `${slot.label}：${state}` : "先定好长相，再出其他角度")}
      aria-label={`${slot.label}：${state}`}
      onClick={() => onOpen(slot.slot)}
      {...drop.dropProps}
    >
      <span className="cast-angle-pic">
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
          <img src={url} alt="" loading="lazy" />
        ) : drawing ? null : failed ? (
          <em>没出来</em>
        ) : (
          <IconPlus size={16} />
        )}
        {drawing && <i aria-hidden />}
      </span>
      <small>{slot.label}</small>
    </button>
  );
}

/** 从素材栏拖一张图上来就换上 */
function useDropImage(desk: CodexDesk, entity: CodexEntityInfo, slot: CodexImageSlot, locked: string | null) {
  const drop = useAssetDrop("image", (file: AssetFile) => {
    if (!locked) void desk.putImage(entity, slot.slot, file, `${entity.name}的${slot.label}换成了「${file.name}」`);
  });
  return locked ? { dropProps: {}, over: false, armed: false } : drop;
}
