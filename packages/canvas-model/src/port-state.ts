/**
 * 节拍画面口按模型能力亮灭(方案「端口随模型能力亮灭」,第 2A 期):
 * - 模型不支持的口变灰,说明原因和能用的模型;灰掉的口不能新接;
 * - 已经接着、当前模型用不上的线标琥珀色「这个模型用不上」(生成前会拦下来问,见 gen-plan.ts);
 * - 首尾帧和参考图只能用一边的模型,两边都接了时参考口标「与首尾帧二选一」,没用的那一边的线变淡。
 * 规则和 planBeatVideo 是同一套,这里只是给画布显示用的静态判断(不查图能不能用)。
 */
import { BEAT_REFS_MAX, boardSrcKey } from "@actiwave/dsl";
import type { ShotDoc } from "./doc";
import { beatBoardOf } from "./board-ops";
import type { GenPort, PlanVideoCaps } from "./gen-plan";

/** 画布上能选的视频模型(给人看的名字和能力) */
export interface PortModel {
  key: string;
  label: string;
  caps: Pick<PlanVideoCaps, "firstFrame" | "lastFrame" | "subjectRefs" | "refsExcludeFrames">;
}

export interface BeatPortState {
  port: GenPort;
  /** 能不能新接 */
  enabled: boolean;
  /** 灰掉的原因(悬停说明) */
  reason?: string;
  /** 已经接了几条 */
  used: number;
  /** 模型最多收几张(参考口;首帧尾帧是 1) */
  limit: number;
  /** 当前模型用不上的线:来源键(boardSrcKey)→ 说明 */
  unusable: Record<string, string>;
  /** 二选一时没用的这一边:这些线这次不带 */
  idle: boolean;
}

export interface BeatPortsView {
  model?: PortModel;
  first: BeatPortState;
  last: BeatPortState;
  refs: BeatPortState;
  /** 首尾帧和参考图都接了、模型只能用一边:当前用哪边(还没选是 undefined,生成前问一次) */
  choose?: { current: "frames" | "refs" | undefined };
}

const PORT_LABEL: Record<GenPort, string> = { first: "首帧", last: "尾帧", refs: "参考图" };

const supports = (caps: PortModel["caps"], port: GenPort) =>
  port === "first" ? caps.firstFrame : port === "last" ? caps.lastFrame : caps.subjectRefs > 0;

/** 这一拍用的模型:拍上指定的(在列表里才算),否则默认的那个 */
export function beatModelOf(doc: ShotDoc, beatId: string, models: readonly PortModel[], defaultKey?: string): PortModel | undefined {
  const chosen = beatBoardOf(doc, beatId)?.gen?.modelKey;
  return models.find((m) => m.key === chosen) ?? models.find((m) => m.key === defaultKey) ?? models[0];
}

/** 一拍的三个画面口现在的样子。model 缺省(模型列表还没读到)= 都亮着、不标琥珀色 */
export function beatPortStates(doc: ShotDoc, beatId: string, model: PortModel | undefined, models: readonly PortModel[] = []): BeatPortsView {
  const entry = beatBoardOf(doc, beatId);
  const wired: Record<GenPort, string[]> = {
    first: entry?.first ? [boardSrcKey(entry.first)] : [],
    last: entry?.last ? [boardSrcKey(entry.last)] : [],
    refs: (entry?.refs ?? []).map(boardSrcKey),
  };
  const choose =
    model?.caps.refsExcludeFrames && (wired.first.length > 0 || wired.last.length > 0) && wired.refs.length > 0
      ? { current: entry?.prefer }
      : undefined;
  const state = (port: GenPort): BeatPortState => {
    const used = wired[port].length;
    const limit = !model ? (port === "refs" ? BEAT_REFS_MAX : 1) : port === "refs" ? model.caps.subjectRefs : supports(model.caps, port) ? 1 : 0;
    const out: BeatPortState = { port, enabled: true, used, limit, unusable: {}, idle: false };
    if (!model) return out;
    if (!supports(model.caps, port)) {
      const alt = models.find((m) => m.key !== model.key && supports(m.caps, port));
      out.enabled = false;
      out.reason = `${model.label} 不支持${PORT_LABEL[port]}${alt ? `，换 ${alt.label} 可用` : ""}`;
      for (const key of wired[port]) out.unusable[key] = `这个模型用不上：${model.label} 不收${PORT_LABEL[port]}`;
    } else if (port === "refs" && used > limit) {
      for (const key of wired.refs.slice(limit)) out.unusable[key] = `这个模型用不上：${model.label} 最多带 ${limit} 张参考图`;
    }
    if (choose?.current) out.idle = choose.current === "refs" ? port !== "refs" : port === "refs";
    return out;
  };
  return { ...(model ? { model } : {}), first: state("first"), last: state("last"), refs: state("refs"), ...(choose ? { choose } : {}) };
}
