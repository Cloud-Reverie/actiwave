/**
 * 首批内容迁移的第 2A 期步骤:旧首帧搬到画布板(方案「提示词怎么转」「要转的存放处」)。
 *
 * 每个已经有首帧的拍都建节点并接到首帧口,迁移建的 AI 图片节点归属都是这一拍的开始:
 * - 已有 AI 出的首帧:建一个 AI 图片节点接在首帧口上,已有的各轮候选归到这个节点(溯源补上节点 id,
 *   还在生成的也补),当前首帧(旧首帧墙的规则)记为挑中的那张,旧首帧提示词成为它的画面提示词;
 * - 还没有首帧、写了首帧提示词:在首帧口上建一个还没出图的 AI 图片节点,带着这段提示词;
 * - 首帧是上传的图或素材库的图(按这一拍最新一条已采纳视频的溯源认:它用的首帧不是这一拍 AI 出的图):
 *   这张图成为接在首帧口上的文件图片节点;旧首帧提示词(和 AI 出过的候选)另建一个还没接线的 AI 图片节点。
 * 首帧提示词按「提示词怎么转」:模板生成没改过的不存(跟随剧本),AI 写没改过的记成 AI 写,改过的记成自己写;
 * 空的不存,指纹留空。已经有画布板条目的拍(新版本写过的)不动。纯函数,读写库在 storyboard-rework.ts。
 */
import { PROMPT_TEXT_MAX, type BeatBoard, type BoardNode, type GenPrompt, type Shot, type ShotBoard } from "@actiwave/dsl";

export interface BeatFrameFacts {
  /** 这一拍按溯源归来的首帧图(还没有节点 id 的各轮候选,含还在生成的) */
  frames: string[];
  /** 当前首帧(旧首帧墙的规则);没有就是还没出好 */
  current?: string;
  /** 最新一条已采纳视频用的首帧,不是这一拍 AI 出的图时 */
  uploaded?: string;
}

export interface FirstFrameResult {
  board: ShotBoard;
  /** 首帧图 → 归到的节点 id(溯源要补上) */
  nodeOf: Map<string, string>;
  rules: string[];
}

/** 旧首帧提示词(Beat.videoprompt.shotPrompt)转成节点的画面提示词;不存的返回 undefined */
export function framePromptOf(beat: Shot["beats"][number], writtenAt: string): { prompt?: GenPrompt; truncated: boolean } {
  const vp = beat.videoprompt;
  const text = vp?.shotPrompt.trim() ?? "";
  if (!vp || !text) return { truncated: false };
  const src = vp.edited ? "mine" : vp.origin === "ai" ? "ai" : null;
  if (!src) return { truncated: false };
  const clipped = text.slice(0, PROMPT_TEXT_MAX);
  return { prompt: { src, text: clipped, writtenAt }, truncated: clipped.length < text.length };
}

export function buildFirstFrameBoard(
  shot: Shot,
  existing: ShotBoard,
  facts: ReadonlyMap<string, BeatFrameFacts>,
  writtenAt: string,
): FirstFrameResult {
  const nodes: BoardNode[] = [...existing.nodes];
  const beats: BeatBoard[] = [...existing.beats];
  const nodeOf = new Map<string, string>();
  const rules: string[] = [];
  const taken = new Set(nodes.map((n) => n.id));
  const idFor = (base: string) => {
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
    taken.add(id);
    return id;
  };

  for (const beat of shot.beats) {
    if (existing.beats.some((b) => b.beatId === beat.id)) continue;
    const f = facts.get(beat.id) ?? { frames: [] };
    const { prompt, truncated } = framePromptOf(beat, writtenAt);
    if (truncated) rules.push("首帧提示词超过上限,截断");
    const owner = { beatId: beat.id, when: "start" as const };
    const aiNode = (id: string): BoardNode => ({
      id,
      kind: "imageAi",
      owner,
      ...(f.current && f.frames.includes(f.current) ? { picked: { assetId: f.current } } : {}),
      ...(prompt ? { prompt } : {}),
    });
    const claim = (id: string) => {
      for (const a of f.frames) nodeOf.set(a, id);
      if (f.frames.length) rules.push("首帧图的溯源补上节点 id");
    };

    if (f.uploaded) {
      const fileId = idFor(`node_${beat.id}_first`);
      nodes.push({ id: fileId, kind: "image", asset: { assetId: f.uploaded } });
      beats.push({ beatId: beat.id, first: { node: fileId } });
      rules.push("首帧是上传或素材库的图:建文件图片节点接首帧口");
      if (prompt || f.frames.length) {
        const draftId = idFor(`node_${beat.id}_draft`);
        nodes.push(aiNode(draftId));
        claim(draftId);
        rules.push("旧首帧提示词和候选放进没接线的 AI 图片节点");
      }
    } else if (f.frames.length) {
      const id = idFor(`node_${beat.id}_first`);
      nodes.push(aiNode(id));
      beats.push({ beatId: beat.id, first: { node: id } });
      claim(id);
      rules.push("已有 AI 首帧:建 AI 图片节点接首帧口");
    } else if (prompt) {
      const id = idFor(`node_${beat.id}_first`);
      nodes.push(aiNode(id));
      beats.push({ beatId: beat.id, first: { node: id } });
      rules.push("还没有首帧:建还没出图的 AI 图片节点接首帧口");
    }
    if (prompt) rules.push(prompt.src === "ai" ? "首帧提示词记成 AI 写" : "首帧提示词记成自己写");
  }
  // 拍的条目按剧本里拍的顺序排
  const order = new Map(shot.beats.map((b, i) => [b.id, i]));
  beats.sort((a, b) => (order.get(a.beatId) ?? 0) - (order.get(b.beatId) ?? 0));
  return { board: { nodes, beats }, nodeOf, rules };
}
