"use client";

/**
 * 作品概览 · 生成设置(分镜改版第 2B 期,方案「视频生成设置怎么藏起来」):作品生成默认的摘要卡片,点「修改」打开设置。
 * 一部作品定一次视频模型、分辨率和写提示词的模型;没定的用后台的。分镜里没单独选过的拍都用这里的,单独选过的不受影响。
 * 点选即保存(和分镜里的设置一样没有「取消」)。
 * 选的模型(模型标识)已下线或不在了不回退:摘要里标灰「（已下线）」,生成会被拦下,要创作者在这里换一个(ADR-082)。
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { creatorProjectsQueryRoot, useCreatorTextModels, useCreatorVideoModels } from "@actiwave/api/react";
import type { ProjectDetail, ProjectGenDefaults, TextModelOption } from "@actiwave/api";
import { resolutionFor, workVideoModelOf, type GenVideoModel } from "@actiwave/canvas-model";
import { saveGenDefaults, withGenDefault } from "@/lib/gen-defaults";
import { Modal } from "@/components/modal";
import { ModelCards, ResolutionChips, TextModelCards, modelPriceText, textModelLabel } from "@/components/gen-model-picker";

export function GenDefaultsPanel({ projectId, project }: { projectId: string; project: ProjectDetail }) {
  const models = useCreatorVideoModels();
  const list: GenVideoModel[] = models.data?.items ?? [];
  const work = project.genDefaults ?? {};
  const chosenVideo = work.videoModelKey ? list.find((m) => m.key === work.videoModelKey) : undefined;
  /** 作品默认的视频模型已下线或不在了 */
  const staleVideo = Boolean(work.videoModelKey && (!chosenVideo || chosenVideo.offline));
  const model = workVideoModelOf(list, work);
  const route = list.find((m) => m.isDefault);
  const resolution = model && !staleVideo ? resolutionFor(model, work.resolution) : undefined;
  const textModels = useCreatorTextModels();
  const promptModel = promptModelOf(textModels.data?.items, work);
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
          <dd className={staleVideo ? "dim" : undefined}>
            {staleVideo ? `${chosenVideo?.label ?? work.videoModelKey}（已下线）` : model.label}
            {!work.videoModelKey ? <small>后台默认</small> : null}
          </dd>
          <dt>分辨率</dt>
          <dd>
            {staleVideo ? "—" : (resolution ?? "渠道默认")}
            {!staleVideo && !work.resolution ? <small>模型默认档</small> : null}
          </dd>
          <dt>写提示词的模型</dt>
          <dd className={promptModel.stale ? "dim" : undefined}>
            {promptModel.stale ? (promptModel.model ? textModelLabel(promptModel.model) : `${work.promptModelKey}（已下线）`) : (promptModel.model?.label ?? "后台默认")}
            {promptModel.model && !promptModel.chosen ? <small>后台默认</small> : null}
          </dd>
        </dl>
      )}
      {staleVideo && <p className="hint warn">作品默认的视频模型已下线：没单独选过模型的拍生成时会被拦下，请点「修改」换一个。</p>}
      {promptModel.stale && (
        <p className="hint warn">
          {promptModel.model?.local
            ? `本作品写提示词的模型原为「我的 Codex」。${promptModel.model.local.problem ?? ""}`
            : "作品默认的写提示词模型已下线：AI 写提示词会被拦下，请点「修改」换一个。"}
        </p>
      )}
      <p className="hint">分镜里没单独改过的拍都按这里生成；单独改过的拍在节拍弹层的「本拍生成设置」里恢复。</p>
      {open && models.data && (
        <GenDefaultsDialog projectId={projectId} project={project} models={list} route={route} textModels={textModels.data?.items} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}

/**
 * 作品选的写提示词模型;没选是后台默认的。选的已下线或不在了(列表读到了才判断)时 stale,不回退到后台默认。
 */
function promptModelOf(list: readonly TextModelOption[] | undefined, work: ProjectGenDefaults): { model?: TextModelOption; chosen: boolean; stale: boolean } {
  const chosen = work.promptModelKey ? list?.find((m) => m.key === work.promptModelKey) : undefined;
  if (chosen) return { model: chosen, chosen: true, stale: Boolean(chosen.offline) };
  return { model: list?.find((m) => m.isDefault), chosen: false, stale: Boolean(work.promptModelKey && list) };
}

function GenDefaultsDialog(props: {
  projectId: string;
  project: ProjectDetail;
  models: GenVideoModel[];
  route?: GenVideoModel;
  textModels: readonly TextModelOption[] | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [work, setWork] = useState<ProjectGenDefaults>(props.project.genDefaults ?? {});
  const [revision, setRevision] = useState(props.project.revision);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const model = workVideoModelOf(props.models, work);
  const promptModel = promptModelOf(props.textModels, work);

  /** 在现在的值上改(作品刚在别处改过时在最新的值上改,不把别的项盖回去) */
  const save = async (update: (now: ProjectGenDefaults) => ProjectGenDefaults) => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const updated = await saveGenDefaults(props.projectId, { revision, genDefaults: work }, update);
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

  const pickModel = (key: string | undefined) => {
    const target = key ? props.models.find((m) => m.key === key) : props.route;
    void save((now) => {
      // 换模型时原来定的档新模型没有就不留,用新模型的默认档
      const keepRes = now.resolution && target && target.capabilities.resolutions.some((r) => r.toLowerCase() === now.resolution!.toLowerCase());
      return withGenDefault(withGenDefault(now, "videoModelKey", key), "resolution", keepRes ? now.resolution : undefined);
    });
  };
  const chosenVideo = work.videoModelKey ? props.models.find((m) => m.key === work.videoModelKey) : undefined;
  const staleVideo = Boolean(work.videoModelKey && (!chosenVideo || chosenVideo.offline));

  return (
    <Modal title="作品生成默认" width={520} onClose={props.onClose}>
      <div className="gen-defaults">
        <p className="hint">一部作品定一次。分镜里没单独改过的拍都按这里生成；生成时按节拍时长取整到模型支持的范围。</p>
        <h3>视频模型</h3>
        <ModelCards
          name="work-gen-model"
          models={props.models}
          selected={work.videoModelKey}
          tag={props.route ? { key: props.route.key, text: "后台默认" } : undefined}
          lead={{
            label: "跟后台默认",
            desc: props.route ? `现在是 ${props.route.label}（${modelPriceText(props.route)}），后台换了跟着换` : "后台还没有可用的视频模型",
            selected: !work.videoModelKey,
            onPick: () => pickModel(undefined),
          }}
          disabled={busy}
          onPick={pickModel}
        />
        {staleVideo && <p className="hint warn">选的视频模型已下线，请换一个，或者改回「跟后台默认」。</p>}
        {model && !staleVideo && model.capabilities.resolutions.length > 0 && (
          <>
            <h3>分辨率</h3>
            <ResolutionChips
              name="work-gen-res"
              model={model}
              selected={resolutionFor(model, work.resolution)}
              disabled={busy}
              onPick={(r) => void save((now) => withGenDefault(now, "resolution", r))}
            />
            {work.resolution && (
              <button type="button" className="row-action" disabled={busy} onClick={() => void save((now) => withGenDefault(now, "resolution", undefined))}>
                用模型的默认档
              </button>
            )}
          </>
        )}
        <h3>写提示词的模型</h3>
        <p className="hint">节拍和图片的「AI 写」都用它，按实际用量结算；每次的价钱是按常见用量估的。</p>
        {props.textModels === undefined ? (
          <p className="hint">模型列表暂时读不到。</p>
        ) : (
          <TextModelCards
            name="work-prompt-model"
            models={props.textModels}
            selected={promptModel.chosen ? promptModel.model?.key : undefined}
            disabled={busy}
            onPick={(key) => void save((now) => withGenDefault(now, "promptModelKey", key))}
          />
        )}
        {props.textModels?.length === 0 && <p className="hint">后台还没有开放可选的模型，先用后台默认的。</p>}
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
