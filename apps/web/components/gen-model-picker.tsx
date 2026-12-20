"use client";

/**
 * 视频模型卡片和分辨率小块(分镜改版第 2B 期):本拍生成设置小层和作品生成默认共用。
 * 每张卡写名字、能力(首帧、尾帧、最多几张参考、时长范围)和默认档的单价(点数,乘了模型折扣,ADR-085);
 * 分辨率只列当前模型有的档,每档带每秒点数。
 * 写提示词的模型卡片(TextModelCards):分镜页提示词编辑器的小层和作品生成默认共用,最前面一张是「跟后台默认」。
 * 已下线的模型(ADR-082)只在正被选着时列出,显示成灰色「（已下线）」,不能再选,由创作者另选一个。
 */
import type { ReactNode } from "react";
import type { TextModelOption } from "@actiwave/api";
import {
  capabilityLine,
  estimateText,
  estimateVideoPoints,
  formatPts,
  perSecondPoints,
  resolutionFor,
  type GenVideoModel,
} from "@actiwave/canvas-model";

/** 模型卡片上的单价:按秒或按用量计价的写每秒价,按次计价的写每次价 */
export function modelPriceText(model: GenVideoModel, resolution = resolutionFor(model, undefined)): string {
  if (model.offline) return "已下线，请换一个模型";
  const per = resolution ? perSecondPoints(model.price, resolution) : undefined;
  const off = model.price.discountPermille < 1000 ? ` · 优惠 ${(model.price.discountPermille / 100).toFixed(1).replace(/\.0$/, "")} 折` : "";
  if (per !== undefined) return `约 ${formatPts(per)}/秒${off}`;
  const once = estimateVideoPoints(model.price, 6, resolution);
  return once !== undefined ? `${estimateText(once)}/次` : "还没配价格";
}

export interface ModelCardsProps {
  /** radio 组名(同一页多个组时区分) */
  name: string;
  models: readonly GenVideoModel[];
  selected?: string;
  /** 挂在某一张上的小标签,如「作品默认」(模型标识) */
  tag?: { key: string; text: string };
  /** 排在最前面的一张(作品默认里的「用后台的」) */
  lead?: { label: string; desc: string; selected: boolean; onPick: () => void };
  disabled?: boolean;
  onPick: (modelKey: string) => void;
}

/** 已下线的模型名后面加「（已下线）」 */
const offlineLabel = (m: { label: string; offline?: boolean }) => (m.offline ? `${m.label}（已下线）` : m.label);

export function ModelCards(props: ModelCardsProps) {
  const card = (key: string, checked: boolean, onPick: () => void, body: ReactNode, offline = false) => (
    <label key={key} className={`gen-model-card${checked ? " on" : ""}${offline ? " offline" : ""}`}>
      <input type="radio" name={props.name} checked={checked} disabled={props.disabled || offline} onChange={onPick} />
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
      {props.models
        .filter((m) => !m.offline || props.selected === m.key)
        .map((m) =>
          card(m.key, props.selected === m.key, () => props.onPick(m.key), (
            <span className="gen-model-body">
              <strong>
                {offlineLabel(m)}
                {props.tag?.key === m.key && <em className="gen-model-tag">{props.tag.text}</em>}
              </strong>
              <small>{capabilityLine(m.capabilities)}</small>
              <small className="gen-model-price">{modelPriceText(m)}</small>
            </span>
          ), m.offline),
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
        const per = perSecondPoints(props.model.price, r);
        const on = props.selected?.toLowerCase() === r.toLowerCase();
        return (
          <label key={r} className={`gen-res-chip${on ? " on" : ""}`}>
            <input type="radio" name={props.name} checked={on} disabled={props.disabled} onChange={() => props.onPick(r)} />
            <strong>{r}</strong>
            {per !== undefined && <small>{formatPts(per)}/秒</small>}
          </label>
        );
      })}
    </div>
  );
}

export interface TextModelCardsProps {
  name: string;
  models: readonly TextModelOption[];
  /** 作品选的(模型标识,还在列表里的);undefined = 跟后台默认 */
  selected?: string;
  disabled?: boolean;
  onPick: (modelKey: string | undefined) => void;
}

/** 写提示词的模型的名字:「我的 Codex（本机）」用不了时标「（已停用）」,平台模型下线标「（已下线）」 */
export function textModelLabel(m: TextModelOption): string {
  if (m.local) return m.offline ? `${m.label}（已停用）` : m.label;
  return offlineLabel(m);
}

/** 选择器按钮上的一行:名字 · 每次大约多少点 */
export function textModelSummary(m: TextModelOption): string {
  if (m.offline) return m.local ? `${m.label}（已停用，请换一个）` : `${m.label}（已下线，请换一个）`;
  if (m.local) return `${m.label} · 0 点`;
  return [m.label, m.estimateMpt !== null ? estimateText({ listMpt: m.estimateListMpt ?? m.estimateMpt, mpt: m.estimateMpt }) : undefined].filter(Boolean).join(" · ");
}

/** 「我的 Codex（本机）」那张卡的说明:哪台电脑、在不在线(ADR-092) */
function localNote(local: NonNullable<TextModelOption["local"]>): string {
  if (local.problem) return local.problem;
  return `${local.device ?? "你的电脑"} · ${local.online ? "在线" : "离线"} · 使用你的 ChatGPT 额度`;
}

/** 写提示词的模型:每张写名字、后台写的一句特点、每次大约多少点 */
export function TextModelCards(props: TextModelCardsProps) {
  const route = props.models.find((m) => m.isDefault);
  const card = (key: string, checked: boolean, onPick: () => void, body: ReactNode, offline = false) => (
    <label key={key} className={`gen-model-card${checked ? " on" : ""}${offline ? " offline" : ""}`}>
      <input type="radio" name={props.name} checked={checked} disabled={props.disabled || offline} onChange={onPick} />
      <span className="gen-model-body">{body}</span>
    </label>
  );
  const visible = props.models.filter((m) => !m.offline || props.selected === m.key);
  return (
    <div className="gen-model-cards" role="radiogroup">
      {card("lead", !props.selected, () => props.onPick(undefined), (
        <>
          <strong>跟后台默认</strong>
          <small>{route ? `现在是 ${route.label}，后台换了跟着换` : "用后台给写提示词配的模型"}</small>
        </>
      ))}
      {visible.map((m) =>
          card(m.key, props.selected === m.key, () => props.onPick(m.key), m.local ? (
            <>
              <strong>
                {textModelLabel(m)}
                <em className="gen-model-tag self">自带</em>
              </strong>
              <small>{localNote(m.local)}</small>
              {!m.offline && <small className="gen-model-price">0 点</small>}
            </>
          ) : (
            <>
              <strong>
                {offlineLabel(m)}
                {m.isDefault && <em className="gen-model-tag">后台默认</em>}
              </strong>
              {m.note && <small>{m.note}</small>}
              <small className="gen-model-price">
                {m.offline
                  ? "已下线，请换一个模型"
                  : m.estimateMpt !== null
                    ? `${estimateText({ listMpt: m.estimateListMpt ?? m.estimateMpt, mpt: m.estimateMpt })}/次`
                    : "还没配价格"}
              </small>
            </>
          ), m.offline),
        )}
      {visible.some((m) => m.local) && <p className="gen-model-foot">选择「我的 Codex」时，电脑离线不会自动改用其他模型。</p>}
    </div>
  );
}
