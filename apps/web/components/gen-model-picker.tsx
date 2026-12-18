"use client";

/**
 * 视频模型卡片和分辨率小块(分镜改版第 2B 期):本拍生成设置小层和作品生成默认共用。
 * 每张卡写名字、能力(首帧、尾帧、最多几张参考、时长范围)和默认档的单价;分辨率只列当前模型有的档,每档带每秒单价。
 * 写提示词的模型卡片(TextModelCards):分镜页提示词编辑器的小层和作品生成默认共用,最前面一张是「跟后台默认」。
 */
import type { ReactNode } from "react";
import type { TextModelOption } from "@actiwave/api";
import {
  capabilityLine,
  estimateVideoMilli,
  formatYuan,
  perSecondMilli,
  resolutionFor,
  type GenVideoModel,
} from "@actiwave/canvas-model";

/** 模型卡片上的单价:按秒或按用量计价的写每秒价,按次计价的写每次价 */
export function modelPriceText(model: GenVideoModel, resolution = resolutionFor(model, undefined)): string {
  const per = resolution ? perSecondMilli(model.pricing, resolution) : undefined;
  if (per !== undefined) return `约 ${formatYuan(per)}/秒`;
  const once = estimateVideoMilli(model.pricing, 6, resolution);
  return once !== undefined ? `约 ${formatYuan(once)}/次` : "还没配价格";
}

export interface ModelCardsProps {
  /** radio 组名(同一页多个组时区分) */
  name: string;
  models: readonly GenVideoModel[];
  selected?: string;
  /** 挂在某一张上的小标签,如「作品默认」 */
  tag?: { id: string; text: string };
  /** 排在最前面的一张(作品默认里的「用后台的」) */
  lead?: { label: string; desc: string; selected: boolean; onPick: () => void };
  disabled?: boolean;
  onPick: (modelId: string) => void;
}

export function ModelCards(props: ModelCardsProps) {
  const card = (key: string, checked: boolean, onPick: () => void, body: ReactNode) => (
    <label key={key} className={`gen-model-card${checked ? " on" : ""}`}>
      <input type="radio" name={props.name} checked={checked} disabled={props.disabled} onChange={onPick} />
      {body}
    </label>
  );
  return (
    <div className="gen-model-cards" role="radiogroup">
      {props.lead &&
        card("lead", props.lead.selected, props.lead.onPick, (
          <span className="gen-model-body">
            <strong>{props.lead.label}</strong>
            <small>{props.lead.desc}</small>
          </span>
        ))}
      {props.models.map((m) =>
        card(m.id, props.selected === m.id, () => props.onPick(m.id), (
          <span className="gen-model-body">
            <strong>
              {m.label}
              {props.tag?.id === m.id && <em className="gen-model-tag">{props.tag.text}</em>}
            </strong>
            <small>{capabilityLine(m.capabilities)}</small>
            <small className="gen-model-price">{modelPriceText(m)}</small>
          </span>
        )),
      )}
    </div>
  );
}

export interface ResolutionChipsProps {
  name: string;
  model: GenVideoModel;
  selected?: string;
  disabled?: boolean;
  onPick: (resolution: string) => void;
}

/** 当前模型有的档;能力表不限档的模型不显示 */
export function ResolutionChips(props: ResolutionChipsProps) {
  const list = props.model.capabilities.resolutions;
  if (list.length === 0) return null;
  return (
    <div className="gen-res-chips" role="radiogroup">
      {list.map((r) => {
        const per = perSecondMilli(props.model.pricing, r);
        const on = props.selected?.toLowerCase() === r.toLowerCase();
        return (
          <label key={r} className={`gen-res-chip${on ? " on" : ""}`}>
            <input type="radio" name={props.name} checked={on} disabled={props.disabled} onChange={() => props.onPick(r)} />
            <strong>{r}</strong>
            {per !== undefined && <small>{formatYuan(per)}/秒</small>}
          </label>
        );
      })}
    </div>
  );
}

export interface TextModelCardsProps {
  name: string;
  models: readonly TextModelOption[];
  /** 作品选的(还在列表里的);undefined = 跟后台默认 */
  selected?: string;
  disabled?: boolean;
  onPick: (modelId: string | undefined) => void;
}

/** 写提示词的模型:每张写名字、后台写的一句特点、每次大约多少钱 */
export function TextModelCards(props: TextModelCardsProps) {
  const route = props.models.find((m) => m.isDefault);
  const card = (key: string, checked: boolean, onPick: () => void, body: ReactNode) => (
    <label key={key} className={`gen-model-card${checked ? " on" : ""}`}>
      <input type="radio" name={props.name} checked={checked} disabled={props.disabled} onChange={onPick} />
      <span className="gen-model-body">{body}</span>
    </label>
  );
  return (
    <div className="gen-model-cards" role="radiogroup">
      {card("lead", !props.selected, () => props.onPick(undefined), (
        <>
          <strong>跟后台默认</strong>
          <small>{route ? `现在是 ${route.label}，后台换了跟着换` : "用后台给写提示词配的模型"}</small>
        </>
      ))}
      {props.models.map((m) =>
        card(m.id, props.selected === m.id, () => props.onPick(m.id), (
          <>
            <strong>
              {m.label}
              {m.isDefault && <em className="gen-model-tag">后台默认</em>}
            </strong>
            {m.note && <small>{m.note}</small>}
            <small className="gen-model-price">{m.estimateMilli !== null ? `约 ${formatYuan(m.estimateMilli)}/次` : "还没配价格"}</small>
          </>
        )),
      )}
    </div>
  );
}
