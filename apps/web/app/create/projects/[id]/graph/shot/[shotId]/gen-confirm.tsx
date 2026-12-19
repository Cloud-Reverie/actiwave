"use client";

/**
 * 生成前的确认(方案「生成前的检查」):服务端说要先问的,一次问一个,每个问题两个出口。
 * - 首尾帧和参考图都接了:「用首尾帧」「用参考图」,选择记在这一拍上(参考口上的小标签也能切换)。
 * - 手动接的图当前模型用不上:「换模型」(只列能用上这些图的模型)或「这次不带它」(超出上限时「只带前 N 张」)。
 * - 一张图都不带:「直接生成」或「先去出首帧」(首帧口上有还没出图的 AI 图片节点时打开它,否则新建一个)。
 * 没有「不再提示」:每次生成各问各的。确认框盖在弹层上面,Esc 和点遮罩取消。
 */
import { useEffect, useRef, useState } from "react";
import type { GenQuestion } from "@actiwave/api";
import type { PortModel } from "@actiwave/canvas-model";
import { Select } from "@/components/select";

const PORT_LABEL: Record<"first" | "last" | "refs", string> = { first: "首帧", last: "尾帧", refs: "参考图" };

/** 换成哪些模型能用上这些图(视频模型看首帧、尾帧、参考图张数;出图模型的能力不在这份表里) */
export function modelsFitting(models: readonly PortModel[], items: ReadonlyArray<{ port: "first" | "last" | "refs" }>, refsNeeded: number, current?: string): PortModel[] {
  return models.filter(
    (m) =>
      m.key !== current &&
      items.every((i) => (i.port === "first" ? m.caps.firstFrame : i.port === "last" ? m.caps.lastFrame : m.caps.subjectRefs >= Math.max(1, refsNeeded))),
  );
}

export interface GenConfirmProps {
  question: GenQuestion;
  /** 生成的是视频(节拍)还是图(AI 图片节点):决定标题和能不能换模型 */
  what: "video" | "image";
  /** unusable 时能换成的模型;空 = 不给「换模型」 */
  fitModels: readonly PortModel[];
  /** noImage 时能不能去出首帧(首帧口灰着就不给) */
  canMakeFirst: boolean;
  onAnswer: (answer: { noImage?: "go"; unusable?: "drop" }) => void;
  onPrefer: (prefer: "frames" | "refs") => void;
  onModel: (modelKey: string) => void;
  onMakeFirst: () => void;
  onCancel: () => void;
}

export function GenConfirm(props: GenConfirmProps) {
  const { question: q } = props;
  const box = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    box.current?.querySelector<HTMLButtonElement>("button.btn-primary, button.btn")?.focus();
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || box.current?.querySelector("[data-shc-popover]")) return;
      e.preventDefault();
      e.stopPropagation();
      props.onCancel();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [props]);

  let title: string;
  let actions: React.ReactNode;
  if (q.kind === "prefer") {
    title = "用首尾帧还是用参考图";
    actions = (
      <>
        <button type="button" className="btn btn-secondary" onClick={() => props.onPrefer("frames")}>
          用首尾帧
        </button>
        <button type="button" className="btn btn-primary" onClick={() => props.onPrefer("refs")}>
          用参考图
        </button>
      </>
    );
  } else if (q.kind === "unusable") {
    title = "有接上的图这个模型用不上";
    const dropWord = q.keep !== undefined && q.items.length === 1 ? `只带前 ${q.keep} 张` : "这次不带它";
    actions = picking ? (
      <span className="shc-confirm-pick" data-shc-popover>
        <Select
          value=""
          ariaLabel="换成哪个模型"
          placeholder="换成…"
          options={props.fitModels.map((m) => ({ value: m.key, label: m.label }))}
          onChange={(key) => key && props.onModel(key)}
        />
        <button type="button" className="shc-link-btn" onClick={() => setPicking(false)}>
          取消
        </button>
      </span>
    ) : (
      <>
        {props.fitModels.length > 0 && (
          <button type="button" className="btn btn-secondary" onClick={() => setPicking(true)}>
            换模型
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => props.onAnswer({ unusable: "drop" })}>
          {dropWord}
        </button>
      </>
    );
  } else {
    title = "这一拍一张图都不带";
    actions = (
      <>
        {props.canMakeFirst && (
          <button type="button" className="btn btn-secondary" onClick={props.onMakeFirst}>
            先去出首帧
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={() => props.onAnswer({ noImage: "go" })}>
          直接生成
        </button>
      </>
    );
  }

  return (
    <div className="shc-confirm-mask" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && props.onCancel()}>
      <div ref={box} className="shc-confirm" role="alertdialog" aria-modal="true" aria-labelledby="shc-confirm-title" aria-describedby="shc-confirm-text">
        <span className="shc-confirm-kind">{props.what === "video" ? "生成视频之前" : "出图之前"}</span>
        <h3 id="shc-confirm-title">{title}</h3>
        <p id="shc-confirm-text">{q.message}</p>
        {q.kind === "unusable" && q.items.length > 1 && (
          <ul className="shc-confirm-items">
            {q.items.map((i) => (
              <li key={i.port}>
                <strong>{PORT_LABEL[i.port]}</strong>
                {i.reason}
              </li>
            ))}
          </ul>
        )}
        {q.kind === "unusable" && <p className="shc-hint-text">线会留在画布上，标成琥珀色。</p>}
        <div className="shc-confirm-actions">
          <button type="button" className="shc-link-btn" onClick={props.onCancel}>
            取消
          </button>
          <span className="shc-foot-spacer" />
          {actions}
        </div>
      </div>
    </div>
  );
}
