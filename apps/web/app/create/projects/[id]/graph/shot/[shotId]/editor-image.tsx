"use client";

/**
 * 图片节点的两种编辑器(方案「各节点的编辑器」,第 2A 期):
 * - AI 生成 · 1040:主体是挑中的图、这一轮的候选和轮次切换(点一张就挑它);低频是归属(跟随哪一拍、开始还是结束)、
 *   每轮张数、参考图(自动接上的可以固定或移除)、图片模型和出图尺寸;中栏是画面提示词(提示词编辑器,第 2B 期,editor-prompt.tsx)。
 *   主操作「生成一轮」在页脚(页面负责请求和生成前的确认)。
 * - 文件 · 880:主体是大图;详情是来源、尺寸、大小(只读);主操作「替换文件」(从素材库换)。
 */
import { useEffect, useMemo, useState } from "react";
import { autoRefOf, nodeImagePromptOf, pinAutoRefOps, promptStaleSources, removeAutoRefOps, disconnectImageOps, setOp, type OpTarget, type ShotDoc } from "@actiwave/canvas-model";
import { useCreatorImageModels } from "@actiwave/api/react";
import { IMAGE_NODE_COUNT_MAX, type BoardNode, type BoardSrc } from "@actiwave/dsl";
import { Select } from "@/components/select";
import { countRow, imageModelRow, ImagePreview, ImageRounds, useRound } from "@/components/editor-modal/images";
import { LowList, type LowRow } from "@/components/editor-modal/parts";
import { Columns, useEditorEnv } from "./editor-kit";
import { PromptEditor, type PromptEditorProps } from "./editor-prompt";

/** 出图尺寸固定(和首帧一样) */
const IMAGE_SIZE = "1536 × 1024";
const DEFAULT_COUNT = 2;

function useBoardNode<K extends BoardNode["kind"]>(nodeId: string, kind: K): Extract<BoardNode, { kind: K }> | undefined {
  const env = useEditorEnv();
  const doc = env.shot as ShotDoc;
  const node = doc.board?.nodes.find((n) => n.id === nodeId);
  return node?.kind === kind ? (node as Extract<BoardNode, { kind: K }>) : undefined;
}

/** AI 图片节点要显示的东西:轮次、挑图、低频设置、提示词(弹层和手机版共用) */
export function useImageAi(nodeId: string) {
  const env = useEditorEnv();
  const doc = env.shot as ShotDoc;
  const node = useBoardNode(nodeId, "imageAi");
  const imageModels = useCreatorImageModels().data?.items;
  const state = env.board.images.aiNode(nodeId);
  const rounds = state.rounds;
  const { round, index: roundIndex, setIndex: setRoundIndex } = useRound(rounds);
  if (!node) return null;
  const t: OpTarget = { kind: "node", node: nodeId };
  const pickedId = node.picked?.assetId;
  const shown = state.url;
  const beatNo = (id: string) => doc.beats.findIndex((b) => b.id === id) + 1;
  const owner = node.owner && beatNo(node.owner.beatId) > 0 ? node.owner : undefined;
  const ownerText = owner ? `跟随第 ${beatNo(owner.beatId)} 拍 · ${owner.when === "end" ? "结束时" : "开始时"}的画面` : "不跟随哪一拍";

  const pick = (assetId: string) => env.change((view) => [setOp(view, t, "picked", { assetId })]);

  // 参考图:手动接的(一张),没有时自动接上的人物参考
  const auto = autoRefOf(doc, node, env.board.codex);
  const manual = node.refs?.[0];
  const srcText = (src: BoardSrc) => {
    if ("entity" in src) {
      const c = env.board.codex.find((x) => x.id === src.entity);
      return c ? `${c.name}的${c.type === "character" ? "定妆照" : "图"}` : "设定（已删）";
    }
    if ("node" in src) return "画布上的一张图";
    return "上一拍末帧";
  };
  const refValue = manual ? `手动：${srcText(manual)}` : auto ? `自动：${srcText(auto)}` : node.refsRemoved?.length ? "没有（移除过自动的）" : "没有";

  const ownerOptions = [
    { value: "", label: "不跟随哪一拍（提示词自己写）" },
    ...doc.beats.flatMap((b, i) => [
      { value: `${b.id}|start`, label: `第 ${i + 1} 拍 · 开始时的画面` },
      { value: `${b.id}|end`, label: `第 ${i + 1} 拍 · 结束时的画面` },
    ]),
  ];

  const rows: LowRow[] = [
    {
      key: "owner",
      label: "归属",
      value: ownerText,
      editor: (
        <div className="shc-field">
          <Select
            value={owner ? `${owner.beatId}|${owner.when}` : ""}
            ariaLabel="归属"
            options={ownerOptions}
            onChange={(v) => {
              const [beatId, when] = v.split("|");
              env.change((view) => [setOp(view, t, "owner", beatId ? { beatId, when: when === "end" ? "end" : "start" } : undefined)], `node:${nodeId}/owner`);
            }}
          />
          <p className="shc-hint-text">跟随剧本拼提示词、自动接人物参考都只看归属，不看它接在哪些口上。</p>
        </div>
      ),
    },
    countRow({ value: node.count, fallback: DEFAULT_COUNT, max: IMAGE_NODE_COUNT_MAX, onChange: (n) => env.change((view) => [setOp(view, t, "count", n)], `node:${nodeId}/count`) }),
    {
      key: "refs",
      label: "参考图",
      value: refValue,
      editor: (
        <div className="shc-field">
          {manual ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.change((view) => disconnectImageOps(view as ShotDoc, { node: nodeId, port: "refs" }))}>
              断开这张参考图
            </button>
          ) : auto ? (
            <span className="shc-row-btns">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.change((view) => pinAutoRefOps(view as ShotDoc, nodeId, env.board.codex))}>
                固定成手动连线
              </button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.change((view) => removeAutoRefOps(view as ShotDoc, nodeId, env.board.codex))}>
                移除，之后不再自动接
              </button>
            </span>
          ) : node.refsRemoved?.length ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.change((view) => [setOp(view, t, "refsRemoved", undefined)])}>
              恢复自动接人物参考
            </button>
          ) : null}
          <p className="shc-hint-text">在画布上把一张图或设定连到这个节点的参考口就是手动接；出图模型现在只收一张参考图。</p>
        </div>
      ),
    },
    imageModelRow({ models: imageModels, value: node.modelKey, own: "只这个节点用它", onChange: (key) => env.change((view) => [setOp(view, t, "modelKey", key)], `node:${nodeId}/modelKey`) }),
    { key: "size", label: "出图尺寸", value: IMAGE_SIZE },
  ];

  const prompt: PromptEditorProps = {
    title: "画面提示词",
    target: t,
    field: "prompt",
    writeTarget: { kind: "node", nodeId },
    value: node.prompt,
    resolved: nodeImagePromptOf(doc, node, env.board.promptCtx),
    stale: promptStaleSources(node.prompt, doc, node.owner?.beatId, env.board.promptCtx),
    noScript: node.owner ? undefined : "这个节点不跟随哪一拍，没有剧本可以拼提示词：先在「归属」里选一拍，或者在这里自己写",
  };
  return { node, state, rounds, round, roundIndex, setRoundIndex, pickedId, shown, owner, ownerText, pick, rows, prompt };
}

export function ImageAiEditor({ nodeId }: { nodeId: string }) {
  const env = useEditorEnv();
  const ai = useImageAi(nodeId);
  if (!ai) return <Columns body={<p className="shc-hint-text">这个节点已经不在画布上了。</p>} />;
  const { state, rounds, roundIndex, setRoundIndex, pickedId, shown, pick } = ai;
  return (
    <Columns
      body={
        <div className="shc-preview">
          <ImagePreview url={shown} alt="挑中的图" empty={state.status === "busy" ? "出图中…" : state.status === "failed" ? "这一轮没出来，再生成一轮" : "还没出图"} />
          <ImageRounds rounds={rounds.map((r) => ({ round: r.round, candidates: r.candidates.map((c) => ({ key: c.id, status: c.status, url: c.url })) }))} index={roundIndex} onIndex={setRoundIndex} pickedKey={pickedId} locked={env.lockReason !== null} onPick={pick} />
        </div>
      }
      low={<LowList rows={ai.rows} />}
      mid={<PromptEditor {...ai.prompt} />}
    />
  );
}

const sizeText = (bytes: number | null) => (bytes === null ? "—" : bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** 文件图片节点要显示的东西(弹层和手机版共用);null = 节点不在了 */
export function useImageFile(nodeId: string) {
  const env = useEditorEnv();
  const node = useBoardNode(nodeId, "image");
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const url = node ? env.board.images.urlOfAsset(node.asset) : undefined;
  useEffect(() => setDims(null), [url]);
  const file = useMemo(() => (node ? env.board.images.fileOf(node.asset) : undefined), [env.board.images, node]);
  if (!node) return null;
  const rows: LowRow[] = [
    { key: "source", label: "来源", value: file ? `${file.source === "ai" ? "AI 生成" : "上传"} · ${file.path}` : "素材库里找不到这张图" },
    { key: "dims", label: "尺寸", value: dims ? `${dims.w} × ${dims.h}` : "—" },
    { key: "size", label: "大小", value: sizeText(file?.size ?? null) },
  ];
  return { url, file, rows, setDims };
}

export function ImageFileEditor({ nodeId }: { nodeId: string }) {
  const view = useImageFile(nodeId);
  if (!view) return <Columns body={<p className="shc-hint-text">这个节点已经不在画布上了。</p>} />;
  const { url, file, rows, setDims } = view;
  return (
    <Columns
      body={
        <div className="shc-preview">
          {url ? (
            // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
            <img className="shc-preview-media contain" src={url} alt={file?.name ?? "图片"} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          ) : (
            <div className="shc-preview-empty">图读不到：素材可能删了，换一张</div>
          )}
        </div>
      }
      low={<LowList title="详情" rows={rows} />}
    />
  );
}
