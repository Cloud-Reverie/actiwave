"use client";

/**
 * 图片节点的两种编辑器(方案「各节点的编辑器」,第 2A 期):
 * - AI 生成 · 1040:主体是挑中的图、这一轮的候选和轮次切换(点一张就挑它);低频是归属(跟随哪一拍、开始还是结束)、
 *   每轮张数、参考图(自动接上的可以固定或移除)、图片模型和出图尺寸;中栏是画面提示词(提示词编辑器,第 2B 期,editor-prompt.tsx)。
 *   主操作「生成一轮」在页脚(页面负责请求和生成前的确认)。
 * - 文件 · 880:主体是大图;详情是来源、尺寸、大小(只读);主操作「替换文件」(从素材库换)。
 */
import { useEffect, useMemo, useState } from "react";
import { autoRefOf, formatPts, nodeImagePromptOf, pinAutoRefOps, promptStaleSources, removeAutoRefOps, disconnectImageOps, setOp, type OpTarget, type ShotDoc } from "@actiwave/canvas-model";
import { useCreatorImageModels } from "@actiwave/api/react";
import type { ImageModelOption } from "@actiwave/api";
import { IMAGE_NODE_COUNT_MAX, type BoardNode, type BoardSrc } from "@actiwave/dsl";
import { Select } from "@/components/select";
import { Columns, LowList, useEditorEnv, type LowRow } from "./editor-kit";
import { PromptEditor, type PromptEditorProps } from "./editor-prompt";
import { Tabs } from "@/components/tabs";

/** 出图尺寸固定(和首帧一样) */
const IMAGE_SIZE = "1536 × 1024";
const DEFAULT_COUNT = 2;

function useBoardNode<K extends BoardNode["kind"]>(nodeId: string, kind: K): Extract<BoardNode, { kind: K }> | undefined {
  const env = useEditorEnv();
  const doc = env.shot as ShotDoc;
  const node = doc.board?.nodes.find((n) => n.id === nodeId);
  return node?.kind === kind ? (node as Extract<BoardNode, { kind: K }>) : undefined;
}

const busyStatus = (s: string) => s === "pending" || s === "generating";

/** 「默认模型」在分段控件里的值(模型标识不会是它) */
const DEFAULT_MODEL = "__default";

/** AI 图片节点要显示的东西:轮次、挑图、低频设置、提示词(弹层和手机版共用) */
export function useImageAi(nodeId: string) {
  const env = useEditorEnv();
  const doc = env.shot as ShotDoc;
  const node = useBoardNode(nodeId, "imageAi");
  const imageModels = useCreatorImageModels().data?.items;
  const state = env.board.images.aiNode(nodeId);
  const rounds = state.rounds;
  const [roundIndex, setRoundIndex] = useState(0);
  // 新出一轮时回到最新一轮
  const latestKey = rounds[0]?.round;
  useEffect(() => setRoundIndex(0), [latestKey]);
  if (!node) return null;
  const t: OpTarget = { kind: "node", node: nodeId };
  const round = rounds[Math.min(roundIndex, Math.max(0, rounds.length - 1))];
  const pickedId = node.picked?.assetId;
  const shown = state.url;
  const beatNo = (id: string) => doc.beats.findIndex((b) => b.id === id) + 1;
  const owner = node.owner && beatNo(node.owner.beatId) > 0 ? node.owner : undefined;
  const ownerText = owner ? `跟随第 ${beatNo(owner.beatId)} 拍 · ${owner.when === "end" ? "结束时" : "开始时"}的画面` : "不跟随哪一拍";

  const pick = (assetId: string) => env.change((view) => [setOp(view, t, "picked", { assetId })]);

  // 图片模型:不选 = 后台 shot.beat.frame 路由上的;选的是模型标识(ADR-082),它下线或不在了出图会被拦下,要另选一个
  // 「我的 Codex（本机）」(ADR-092 第三期):「创作时默认使用我的 Codex」开着时,「默认」出图走它
  const localModel = imageModels?.find((m) => m.local);
  const defaultModel = localModel?.local?.defaultOn ? localModel : imageModels?.find((m) => m.isDefault);
  const chosenModel = node.modelKey ? imageModels?.find((m) => m.key === node.modelKey) : undefined;
  const modelValue = !node.modelKey
    ? defaultModel ? `默认（${defaultModel.label}）` : "默认"
    : chosenModel
      ? chosenModel.offline ? `${chosenModel.label}（${chosenModel.local ? "已停用" : "已下线"}）` : chosenModel.label
      : imageModels === undefined ? "已选" : "选的模型已经不在了，请换一个";
  const priceText = (m: ImageModelOption) => (m.local ? "0 点" : `每张 ${formatPts(m.perImageMpt)}`);
  const localHint = (local: NonNullable<ImageModelOption["local"]>) =>
    local.problem ?? (local.online
      ? `在你的电脑「${local.device ?? "未命名"}」上出图，使用你的 ChatGPT 额度，不扣点数。`
      : `你的电脑「${local.device ?? "未命名"}」现在离线，出图会等它上线；不会自动改用平台模型。`);
  const setModel = (modelKey: string | undefined) => env.change((view) => [setOp(view, t, "modelKey", modelKey)], `node:${nodeId}/modelKey`);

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
    {
      key: "count",
      label: "每轮张数",
      value: `${node.count ?? DEFAULT_COUNT} 张`,
      editor: (
        <Tabs
          className="shc-seg"
          size="sm"
          label="每轮张数"
          value={String(node.count ?? DEFAULT_COUNT)}
          onChange={(v) => {
            const n = Number(v);
            env.change((view) => [setOp(view, t, "count", n === DEFAULT_COUNT ? undefined : n)], `node:${nodeId}/count`);
          }}
          items={Array.from({ length: IMAGE_NODE_COUNT_MAX }, (_, i) => ({ value: String(i + 1), label: `${i + 1} 张` }))}
        />
      ),
    },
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
    {
      key: "model",
      label: "图片模型",
      value: modelValue,
      editor: (
        <div className="shc-field">
          <Tabs
            className="shc-seg"
            size="sm"
            label="图片模型"
            value={node.modelKey ?? DEFAULT_MODEL}
            onChange={(v) => setModel(v === DEFAULT_MODEL ? undefined : v)}
            items={[
              { value: DEFAULT_MODEL, label: defaultModel ? `默认 · ${defaultModel.label} · ${priceText(defaultModel)}` : "默认" },
              ...(imageModels ?? [])
                .filter((m) => m !== defaultModel && (!m.offline || node.modelKey === m.key))
                .map((m) => (m.offline
                  ? { value: m.key, label: `${m.label}（${m.local ? "已停用" : "已下线"}）`, disabled: true }
                  : { value: m.key, label: `${m.label} · ${priceText(m)}` })),
            ]}
          />
          <p className="shc-hint-text">
            {imageModels === undefined
              ? "模型列表暂时读不到。"
              : chosenModel?.local
                ? localHint(chosenModel.local)
              : chosenModel?.offline || (node.modelKey && !chosenModel)
                ? "选的模型已下线，出图前请换一个，或者改回「默认」。"
              : !node.modelKey && defaultModel?.local
                ? `「默认」现在是我的 Codex（在「自带模型」里可以关掉）。${localHint(defaultModel.local)}`
              : imageModels.length <= 1
                ? "后台现在只开放了这一个出图模型。"
                : "「默认」跟着后台的设置走；选了别的，只这个节点用它。"}
          </p>
        </div>
      ),
    },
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
  const { state, rounds, round, roundIndex, setRoundIndex, pickedId, shown, pick } = ai;
  return (
    <Columns
      body={
        <div className="shc-preview">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
            <img className="shc-preview-media contain" src={shown} alt="挑中的图" />
          ) : (
            <div className="shc-preview-empty">{state.status === "busy" ? "出图中…" : state.status === "failed" ? "这一轮没出来，再生成一轮" : "还没出图"}</div>
          )}
          {rounds.length > 0 && round && (
            <>
              <div className="shc-rounds">
                <span className="shc-preview-cap">
                  第 {rounds.length - Math.min(roundIndex, rounds.length - 1)} 轮 / 共 {rounds.length} 轮 · 点一张就用它
                </span>
                {rounds.length > 1 && (
                  <span className="shc-modal-step">
                    <button type="button" className="shc-icon-btn" aria-label="更早的一轮" disabled={roundIndex >= rounds.length - 1} onClick={() => setRoundIndex((i) => i + 1)}>
                      ←
                    </button>
                    <button type="button" className="shc-icon-btn" aria-label="更新的一轮" disabled={roundIndex <= 0} onClick={() => setRoundIndex((i) => i - 1)}>
                      →
                    </button>
                  </span>
                )}
              </div>
              <div className="shc-candidates" role="list">
                {round.candidates.map((c, i) => {
                  const ready = c.status === "ready" && c.url;
                  const picked = c.id === pickedId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      role="listitem"
                      className={`shc-candidate${picked ? " picked" : ""}`}
                      disabled={!ready || env.lockReason !== null}
                      aria-pressed={picked}
                      aria-label={`第 ${i + 1} 张${picked ? "（正在用）" : ""}`}
                      onClick={() => ready && !picked && pick(c.id)}
                    >
                      {ready ? (
                        // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
                        <img src={c.url!} alt="" />
                      ) : (
                        <span>{busyStatus(c.status) ? "出图中" : "没出来"}</span>
                      )}
                      {picked && <i aria-hidden>✓</i>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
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
