"use client";

/**
 * 只读的三种(720,方案「各节点的编辑器」):出口 / 入口、设定引用、变量引用。
 * 没有高频栏;详情列表不带箭头、点不开;主操作在页脚(进入那一镜、去原处编辑)。
 */
import { useQuery } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { MAIN_IMAGE_SLOT_ORDER, displayVar, varKeyOf } from "@actiwave/dsl";
import { codexTypeLabel } from "../../../codex/codex-parts";
import { LowList, type LowRow } from "@/components/editor-modal/parts";
import { Columns, useEditorEnv, type EditorEnv } from "./editor-kit";
import { shotQueryKey } from "./use-shot-session";

/** 出口、入口那一镜的内容(弹层和手机版共用) */
export function usePortal(shotId: string) {
  const env = useEditorEnv();
  const summary = env.shots.find((s) => s.id === shotId);
  const detail = useQuery({ queryKey: shotQueryKey(env.projectId, shotId), queryFn: () => api.creatorShotGet(env.projectId, shotId), staleTime: 30_000 });
  const shot = detail.data?.shot;
  const total = shot?.beats.reduce((n, b) => n + b.durationMs, 0) ?? 0;
  const chapter = shot?.chapter ? env.project?.chapters?.find((c) => c.id === shot.chapter)?.title : undefined;
  const rows: LowRow[] = [
    { key: "length", label: "长度", value: shot ? `${shot.beats.length} 拍 · ${Number((total / 1000).toFixed(1))} 秒` : "读取中…" },
    { key: "chapter", label: "所属章节", value: chapter ?? "不分章" },
    { key: "choices", label: "选择卡", value: shot ? (shot.choices.length ? `${shot.choices.length} 张` : "没有") : "读取中…" },
  ];
  return { title: summary?.title?.trim() || shotId, thumbUrl: summary?.thumbUrl, summary: shot?.summary, failed: detail.isError, rows };
}

export function PortalEditor({ shotId }: { shotId: string }) {
  const portal = usePortal(shotId);
  return (
    <Columns
      body={
        <div className="shc-preview">
          {portal.thumbUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
            <img className="shc-preview-media" src={portal.thumbUrl} alt="首帧" />
          ) : (
            <div className="shc-preview-empty">还没有首帧</div>
          )}
          <p className="shc-readonly-title">{portal.title}</p>
          {portal.summary && <p className="shc-hint-text">{portal.summary}</p>}
          {portal.failed && <p className="shc-issue warning">读不到这一镜的内容</p>}
        </div>
      }
      low={<LowList title="详情" rows={portal.rows} />}
    />
  );
}

/** 设定在本镜里的情况(弹层和手机版共用);null = 已经不在设定集里 */
export function entityRefView(env: EditorEnv, entityId: string) {
  const ent = env.entities.find((e) => e.slug === entityId);
  if (!ent) return null;
  const image = ent.media.anchor?.url ?? ent.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))?.url ?? ent.media.slots.find((s) => s.url)?.url ?? null;
  const beats = env.shot.beats
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.description.includes(`@${ent.name}`) || b.description.includes(`@${ent.slug}`) || b.dialogue.some((l) => l.speaker.replace(/^@/, "") === ent.name || l.text.includes(`@${ent.name}`)) || b.card?.entity === ent.slug)
    .map(({ i }) => `第 ${i + 1} 拍`);
  const rows: LowRow[] = [
    { key: "type", label: "类型", value: codexTypeLabel(ent.type) },
    { key: "beats", label: "本镜出现在", value: beats.length ? beats.join("、") : "没有直接出现" },
    ...(ent.type === "character" ? [{ key: "voice", label: "音色", value: ent.voice ? "已设" : "没设" }] : []),
    { key: "anchor", label: ent.type === "character" ? "定妆照" : "主图", value: image ? "有" : "没有" },
  ];
  return { ent, image, rows };
}

export function EntityRefEditor({ entityId }: { entityId: string }) {
  const view = entityRefView(useEditorEnv(), entityId);
  if (!view) return <Columns body={<p className="shc-hint-text">这个设定已经不在设定集里了。</p>} />;
  const { ent, image, rows } = view;
  return (
    <Columns
      body={
        <div className="shc-preview">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
            <img className="shc-preview-media contain" src={image} alt={ent.name} />
          ) : (
            <div className="shc-preview-empty">还没有图</div>
          )}
          <p className="shc-readonly-title">
            {ent.name}
            {ent.player?.title ? ` · ${ent.player.title}` : ""}
          </p>
          {(ent.visualPrompt || ent.profile) && <p className="shc-hint-text clamp">{ent.visualPrompt || ent.profile}</p>}
        </div>
      }
      low={<LowList title="详情" rows={rows} />}
    />
  );
}

/** 变量的声明(弹层和手机版共用);null = 没有声明 */
export function variableRefView(env: EditorEnv, variableId: string) {
  const decl = env.variables.find((v) => varKeyOf(v.entity, v.key) === variableId);
  if (!decl) return null;
  const label = displayVar(decl.entity ? (env.entityName(decl.entity) ?? decl.entity) : undefined, decl.key);
  const range = decl.type === "number" ? (decl.min !== undefined || decl.max !== undefined ? `${decl.min ?? "不限"} ～ ${decl.max ?? "不限"}` : "不限") : "—";
  const rows: LowRow[] = [
    { key: "type", label: "类型", value: decl.type === "number" ? "数字" : decl.type === "boolean" ? "是 / 否" : "文字" },
    { key: "initial", label: "初值", value: String(decl.initial) },
    { key: "range", label: "范围", value: range },
    { key: "owner", label: "归属", value: decl.entity ? (env.entityName(decl.entity) ?? decl.entity) : "全局" },
  ];
  return { decl, label, rows };
}

export function VariableRefEditor({ variableId }: { variableId: string }) {
  const view = variableRefView(useEditorEnv(), variableId);
  if (!view) return <Columns body={<p className="shc-hint-text">这个变量没有声明（在作品结构里声明后才会生效）。</p>} />;
  const { decl, label, rows } = view;
  const span = decl.type === "number" && decl.min !== undefined && decl.max !== undefined && decl.max > decl.min ? decl.max - decl.min : null;
  const at = span !== null && typeof decl.initial === "number" ? Math.max(0, Math.min(1, (decl.initial - decl.min!) / span)) : null;
  return (
    <Columns
      body={
        <div className="shc-preview">
          <div className="shc-var-bar" aria-label="取值范围">
            {at !== null ? <span className="shc-var-mark" style={{ left: `${at * 100}%` }} /> : null}
          </div>
          <p className="shc-readonly-title">{label}</p>
          {decl.description && <p className="shc-hint-text">{decl.description}</p>}
        </div>
      }
      low={<LowList title="详情" rows={rows} />}
    />
  );
}
