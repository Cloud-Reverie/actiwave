"use client";

/**
 * 手机横屏:只看(方案第 6 期,设计稿 R5Land)。左边是画面,能播;右边是这一拍的文字,‹ › 一拍一拍看,选择排在它接的那一拍后面。
 * 横着放不下编辑,要改就把手机竖过来(竖屏从同一拍打开)。
 */
import { useState } from "react";
import type { NodeRef } from "@actiwave/canvas-model";
import { sameNode } from "@actiwave/canvas-model";
import { secs } from "../editor-beat";
import { useEditorEnv } from "../editor-kit";
import { usePhone } from "./phone-api";
import { Cover } from "./phone-detail";
import { IconButton, withMentions } from "@/components/phone/kit";
import { STAGE_CHIP, beatStage } from "./phone-model";

export function PhoneLand({ current }: { current: NodeRef | undefined }) {
  const phone = usePhone();
  const env = useEditorEnv();
  const { shot, nav } = phone;
  const [picked, setPicked] = useState<NodeRef | null>(null);
  const items: NodeRef[] = shot.beats.flatMap((b) => {
    const card = shot.choices.find((c) => c.anchorBeat === b.id);
    return [{ kind: "beat", id: b.id }, ...(card ? [{ kind: "choice", id: card.id } as const] : [])] as NodeRef[];
  });
  const at = (ref: NodeRef | null | undefined) => (ref ? items.findIndex((r) => sameNode(r, ref)) : -1);
  const index = Math.max(0, at(current) >= 0 ? at(current) : at(picked));
  const ref = items[index];
  const step = (d: -1 | 1) => {
    const next = items[index + d];
    if (!next) return;
    setPicked(next);
    if (current) nav.swap(next);
  };
  const beat = ref?.kind === "beat" ? shot.beats.find((b) => b.id === ref.id) : undefined;
  const card = ref?.kind === "choice" ? shot.choices.find((c) => c.id === ref.id) : undefined;
  const media = env.media.get(beat?.id ?? card?.anchorBeat ?? "");
  const no = shot.beats.findIndex((b) => b.id === (beat?.id ?? card?.anchorBeat)) + 1;
  const caption = card ? card.narration : beat?.dialogue[0]?.text;
  return (
    <div className="shp-land">
      <div className="shp-land-pic">
        <Cover key={ref ? `${ref.kind}:${ref.id}` : ""} media={card ? { frameUrl: media?.frameUrl } : media} alt={`第 ${no} 拍的画面`} empty="还没有画面">
          {caption && <p className="shp-land-cap">{caption}</p>}
        </Cover>
        <IconButton icon="back" label="返回剧情" className="round" onClick={nav.toGraph} />
      </div>
      <div className="shp-land-text">
        <header className="shp-top">
          <div className="shp-tt">
            <h1>{card ? "选择" : `第 ${no} 拍`}</h1>
            <p>{card ? `第 ${no} 拍播完弹出 · ${card.options.length} 个选项` : beat ? `${beat.shotSize} · ${secs(beat.durationMs)} 秒 · ${STAGE_CHIP[beatStage(beat, media?.status)].text}` : ""}</p>
          </div>
          <IconButton icon="back" size={18} label="上一个" disabled={index <= 0} onClick={() => step(-1)} />
          <span className="shp-count">
            {no}/{shot.beats.length}
          </span>
          <IconButton icon="next" size={18} label="下一个" disabled={index >= items.length - 1} onClick={() => step(1)} />
        </header>
        <div className="shp-body" key={ref ? `${ref.kind}:${ref.id}` : ""}>
          {beat && (
            <>
              <Part title="情节" text={beat.description} />
              {beat.dialogue.map((l) => (
                <Part key={l.id} title={l.speaker.replace(/^@/, "")} text={l.text} />
              ))}
              <Part title="音效" text={beat.sfx} />
            </>
          )}
          {card && (
            <>
              <Part title="弹卡叙述" text={card.narration} />
              {card.options.map((o, i) => (
                <Part key={o.id} title={`选项 ${i + 1}`} text={o.label} />
              ))}
            </>
          )}
        </div>
        <p className="shp-note shp-land-foot">要改内容，把手机竖过来</p>
      </div>
    </div>
  );
}

function Part({ title, text }: { title: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div>
      <strong>{title}</strong>
      <p>{withMentions(text)}</p>
    </div>
  );
}
