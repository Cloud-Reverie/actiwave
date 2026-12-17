"use client";

/**
 * 作品概览 · 生成设置(分镜改版第 2B 期,方案「视频生成设置怎么藏起来」):作品生成默认的摘要卡片,点「修改」打开设置。
 * 一部作品定一次视频模型和分辨率;没定的用后台的。分镜里没单独选过的拍都用这里的,单独选过的不受影响。
 * 点选即保存(和分镜里的设置一样没有「取消」)。
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, useCreatorVideoModels } from "@actiwave/api/react";
import type { ProjectDetail, ProjectGenDefaults } from "@actiwave/api";
import { resolutionFor, workVideoModelOf, type GenVideoModel } from "@actiwave/canvas-model";
import { Modal } from "@/components/modal";
import { ModelCards, ResolutionChips, modelPriceText } from "@/components/gen-model-picker";

export function GenDefaultsPanel({ projectId, project }: { projectId: string; project: ProjectDetail }) {
  const models = useCreatorVideoModels();
  const list: GenVideoModel[] = models.data?.items ?? [];
  const work = project.genDefaults ?? {};
  const model = workVideoModelOf(list, work);
  const route = list.find((m) => m.isDefault);
  const gone = Boolean(work.videoModelId && !list.some((m) => m.id === work.videoModelId));
  const resolution = model ? resolutionFor(model, work.resolution) : undefined;
  const [open, setOpen] = useState(false);

  return (
    <section className="panel panel-pad overview-gen">
      <div className="panel-title">
        <h2>生成设置</h2>
        <button type="button" className="row-action" onClick={() => setOpen(true)} disabled={!models.data}>
          修改 →
        </button>
      </div>
      {models.isError ? (
        <p className="hint">视频模型列表暂时读不到。</p>
      ) : !models.data ? (
        <p className="hint">正在读取…</p>
      ) : !model ? (
        <p className="hint">后台还没有可用的视频模型，请管理员在后台配好渠道和价格。</p>
      ) : (
        <dl className="overview-gen-list">
          <dt>视频模型</dt>
          <dd>
            {model.label}
            {!work.videoModelId || gone ? <small>后台默认</small> : null}
          </dd>
          <dt>分辨率</dt>
          <dd>
            {resolution ?? "渠道默认"}
            {!work.resolution ? <small>模型默认档</small> : null}
          </dd>
        </dl>
      )}
      {gone && <p className="hint warn">作品默认的视频模型现在不能用，生成时用后台默认的。</p>}
      <p className="hint">分镜里没单独改过的拍都按这里生成；单独改过的拍在节拍弹层的「本拍生成设置」里恢复。</p>
      {open && models.data && (
        <GenDefaultsDialog projectId={projectId} project={project} models={list} route={route} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}

function GenDefaultsDialog(props: { projectId: string; project: ProjectDetail; models: GenVideoModel[]; route?: GenVideoModel; onClose: () => void }) {
  const qc = useQueryClient();
  const [work, setWork] = useState<ProjectGenDefaults>(props.project.genDefaults ?? {});
  const [revision, setRevision] = useState(props.project.revision);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const model = workVideoModelOf(props.models, work);

  const save = async (next: ProjectGenDefaults) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const send = (base: number) => api.creatorUpdateProject(props.projectId, { baseRevision: base, genDefaults: next });
    try {
      let updated: ProjectDetail;
      try {
        updated = await send(revision);
      } catch (err) {
        // 作品刚在别处改过(版本号对不上):取最新的版本号再存一次
        if ((err as { status?: number }).status !== 409) throw err;
        updated = await send((await api.creatorProject(props.projectId)).revision);
      }
      setRevision(updated.revision);
      setWork(updated.genDefaults ?? {});
      setMsg({ text: "已保存" });
      await Promise.all([
        qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, props.projectId], exact: true }),
        qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, props.projectId, "overview"], exact: true }),
      ]);
    } catch (err) {
      setMsg({ text: (err as Error).message || "保存失败，请重试", error: true });
    } finally {
      setBusy(false);
    }
  };

  const pickModel = (id: string | undefined) => {
    const target = id ? props.models.find((m) => m.id === id) : props.route;
    // 换模型时原来定的档新模型没有就不留,用新模型的默认档
    const keepRes = work.resolution && target && target.capabilities.resolutions.some((r) => r.toLowerCase() === work.resolution!.toLowerCase());
    void save({ ...(id ? { videoModelId: id } : {}), ...(keepRes ? { resolution: work.resolution } : {}) });
  };

  return (
    <Modal title="作品生成默认" width={520} onClose={props.onClose}>
      <div className="gen-defaults">
        <p className="hint">一部作品定一次。分镜里没单独改过的拍都按这里生成；生成时按节拍时长取整到模型支持的范围。</p>
        <h3>视频模型</h3>
        <ModelCards
          name="work-gen-model"
          models={props.models}
          selected={work.videoModelId}
          tag={props.route ? { id: props.route.id, text: "后台默认" } : undefined}
          lead={{
            label: "跟后台默认",
            desc: props.route ? `现在是 ${props.route.label}（${modelPriceText(props.route)}），后台换了跟着换` : "后台还没有可用的视频模型",
            selected: !work.videoModelId,
            onPick: () => pickModel(undefined),
          }}
          disabled={busy}
          onPick={pickModel}
        />
        {model && model.capabilities.resolutions.length > 0 && (
          <>
            <h3>分辨率</h3>
            <ResolutionChips
              name="work-gen-res"
              model={model}
              selected={resolutionFor(model, work.resolution)}
              disabled={busy}
              onPick={(r) => void save({ ...work, resolution: r })}
            />
            {work.resolution && (
              <button type="button" className="row-action" disabled={busy} onClick={() => void save({ ...(work.videoModelId ? { videoModelId: work.videoModelId } : {}) })}>
                用模型的默认档
              </button>
            )}
          </>
        )}
        <div className="gen-defaults-foot">
          {msg && (
            <span className={msg.error ? "form-error" : "hint"} role="status">
              {msg.text}
            </span>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={props.onClose}>
            完成
          </button>
        </div>
      </div>
    </Modal>
  );
}
