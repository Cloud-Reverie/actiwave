"use client";

/** 手机版的图片页(ADR-098):和电脑上的图片弹框同一份内容(useEntityImage),排成一整页;提示词点开写,设置点一行从底部弹出 */
import { useState } from "react";
import type { CodexEntityInfo } from "@actiwave/api";
import { ImagePreview, ImageRounds } from "@/components/editor-modal/images";
import { TextModelChoice, textModelLine, type TextModelPick } from "@/components/editor-modal/text-model";
import { ConfirmRow, IconButton, LowRows, PageBody, Row, Sheet } from "@/components/phone/kit";
import { TYPE_LABEL } from "@/lib/entity-look";
import { SaveMark } from "./entity-fields";
import { OwnButtons, PromptBox, PromptCount, slotsOf, UsedIn, useEntityImage } from "./entity-image";
import type { CodexView } from "./use-codex-view";

/** 手机上列出来的设置;参考图、出图尺寸只是说明,不占地方 */
const ROWS: ReadonlySet<string> = new Set(["count", "model"]);

export function PhoneImage({ view: page, entity, slot, textModel }: { view: CodexView; entity: CodexEntityInfo; slot: string; textModel: TextModelPick }) {
  const view = useEntityImage({ desk: page.desk, entity, slot, images: page.images });
  const { spec, editor, primary, following, uses, beats } = view;
  const [sheet, setSheet] = useState<"prompt" | "uses" | "model" | null>(null);
  const slots = slotsOf(entity);
  const index = slots.findIndex((s) => s.slot === slot);
  const title = `${entity.name} · ${spec.label}`;
  const used = [following.length > 0 && `${following.length} 个角度`, beats > 0 && `${beats} 拍`].filter(Boolean).join("，");
  const step = (d: -1 | 1) => page.stepImage(slots[index + d]!.slot);
  return (
    <>
      <header className="cast-phone-head">
        <div>
          <span className="cast-kind">{TYPE_LABEL[entity.type]}图</span>
          <h1>{title}</h1>
          {slots.length > 1 && (
            <span className="cast-phone-step">
              <IconButton icon="back" size={18} label="上一张" disabled={index <= 0} onClick={() => step(-1)} />
              <span>
                {index + 1} / {slots.length}
              </span>
              <IconButton icon="next" size={18} label="下一张" disabled={index >= slots.length - 1} onClick={() => step(1)} />
            </span>
          )}
          <IconButton icon="close" label="关闭" onClick={page.closeImage} />
        </div>
        <p>{view.meta}</p>
      </header>
      <PageBody page={`cast-image:${entity.slug}:${slot}`}>
        <div className="cast-phone-body image">
          <ImagePreview url={view.image?.url} alt={title} ratio={view.anchor ? "1 / 1" : view.ratio} empty={view.drawing ? "正在出图…" : (view.failed ?? "还没有图")} />
          {view.mine && <p className="shp-note">现在用的是你自己放上的图</p>}
          <div className={`cast-phone-rounds${view.rounds.length > 0 ? "" : " none"}`}>
            {view.rounds.length > 0 && (
              <div>
                <ImageRounds rounds={view.rounds} index={view.at.index} onIndex={view.at.setIndex} pickedKey={view.pickedKey} locked={false} onPick={view.pick} ratio={view.ratio} />
              </div>
            )}
            <OwnButtons onLibrary={() => page.pickOwn(slot)} onUpload={() => page.upload(slot)} />
          </div>
          <section className="cast-phone-prompt">
            <div>
              <h2>画面提示词</h2>
              <span className={`shc-chip ${editor.tag.cls}`}>{editor.tag.text}</span>
              <button type="button" className="shp-link" onClick={editor.writing ? editor.stop : editor.write}>
                {editor.writing ? "停止" : `✦ ${editor.aiLabel}`}
              </button>
            </div>
            <button type="button" className={`shp-txt prompt${editor.follows ? " follow" : ""}${editor.writing ? " writing" : ""}`} aria-label="改画面提示词" onClick={() => setSheet("prompt")}>
              {editor.conflict ? "这段提示词在别处也改了，点开选一个" : <span className="shp-clamp three">{editor.text || (view.loaded ? "还没写" : "正在读…")}</span>}
              <span className="shp-more">{editor.follows ? "展开全文" : "展开来改"}</span>
            </button>
          </section>
          <LowRows rows={view.rows.filter((r) => ROWS.has(r.key))}>
            <Row k="用在哪里" v={used || "还没有"} onClick={() => setSheet("uses")} />
          </LowRows>
          {view.image && (
            <div className="shp-list menu">
              {view.menu.map((m) =>
                m.key === "clear" ? <ConfirmRow key={m.key} label={m.label} again="再点一次，把这张图拿掉" onConfirm={m.run} /> : <Row key={m.key} act k={m.label} onClick={m.run} />,
              )}
            </div>
          )}
        </div>
      </PageBody>
      <footer className="shp-foot cast-phone-foot">
        {primary.disabled && !view.drawing && <p className="shp-note over">{primary.disabled}</p>}
        <SaveMark draft={view.draft} />
        <button type="button" className="shp-pri" disabled={primary.busy || Boolean(primary.disabled)} onClick={primary.run}>
          {view.drawing ? "正在出图…" : [primary.label, view.cost].filter(Boolean).join(" · ")}
        </button>
      </footer>
      {sheet === "prompt" && (
        <Sheet keyboard title="画面提示词" done onClose={() => (editor.leave(), setSheet(null))}>
          <PromptBox editor={editor} rows={9} loading={!view.loaded} />
          <div className="cast-phone-count">
            <PromptCount editor={editor} />
            {!editor.follows && !editor.writing && (
              <button type="button" className="shp-link" onClick={editor.restore}>
                恢复跟随档案
              </button>
            )}
            <button type="button" className="shp-link" onClick={editor.writing ? editor.stop : editor.write}>
              {editor.writing ? "停止" : `✦ ${editor.aiLabel}`}
            </button>
          </div>
          <p className="shp-note">{editor.note}</p>
          <div className="shp-list">
            <Row k="写提示词的模型" v={textModelLine(textModel)} onClick={() => setSheet("model")} />
          </div>
        </Sheet>
      )}
      {sheet === "model" && (
        <Sheet title="写提示词的模型" done onClose={() => setSheet("prompt")}>
          <p className="shp-note">整部作品通用，节拍和图片的提示词都用它；按实际用量结算。</p>
          <TextModelChoice pick={textModel} locked={false} />
        </Sheet>
      )}
      {sheet === "uses" && (
        <Sheet title="用在哪里" onClose={() => setSheet(null)}>
          <UsedIn
            view={view}
            type={entity.type}
            onSlot={(s) => {
              setSheet(null);
              page.stepImage(s);
            }}
          />
        </Sheet>
      )}
    </>
  );
}
