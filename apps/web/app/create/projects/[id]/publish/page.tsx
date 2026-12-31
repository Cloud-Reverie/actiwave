"use client";

/**
 * 发布(ADR-028、ADR-094):左边填三样(封面、简介、谁能看到),其余收在「更多设置」里;右边发布前看一眼,再发布。
 * 每一项改了就存,不用另外点保存;发布前会等还没存完的先存好。
 */
import { use, useCallback, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, creatorProjectsQueryRoot, useCreatorFrameWall, useCreatorProject } from "@actiwave/api/react";
import type { ProjectDetail } from "@actiwave/api";
import { IconCheck, IconPlay } from "@/components/icons";
import { Loading } from "@/components/loading";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkPageHead } from "@/components/work-page-head";
import { pickedId } from "@/lib/media-wall";
import { MoreSettings } from "./more-settings";
import { PublishCheck } from "./publish-check";
import { ImagePicker, type PickImage } from "./image-picker";

export type ProjectPatch = Partial<Pick<ProjectDetail, "synopsis" | "visibility" | "coverAssetId" | "titleImageAssetId" | "titleVideoAssetId" | "titleMusicAssetId" | "allowRemix" | "gallery" | "languages">>;

const AUDIENCE: Array<{ key: ProjectDetail["visibility"]; title: string; text: string }> = [
  { key: "private", title: "只有自己", text: "先自己玩，随时能改成公开" },
  { key: "unlisted", title: "有链接的人", text: "发链接给朋友玩，不出现在作品广场" },
  { key: "public", title: "所有人", text: "出现在作品广场，谁都能玩" },
];

export default function PublishPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: project, error, refetch } = useCreatorProject(id);
  return (
    <main className="page publish-page">
      <WorkPageHead
        projectId={id}
        title="发布"
        note="填好这三样就能发布。"
        actions={
          <Link className="btn btn-secondary" href={`/create/projects/${id}/play`}>
            <IconPlay size={16} /> 发布前试玩
          </Link>
        }
      />
      <ProjectNavigation id={id} active="publish" />
      {project ? (
        <PublishForm key={id} id={id} project={project} />
      ) : error ? (
        <div className="list-state" role="alert">
          <h2>作品暂时读不出来</h2>
          <p>{(error as Error).message}</p>
          <button type="button" className="btn btn-secondary" onClick={() => void refetch()}>
            重试
          </button>
        </div>
      ) : (
        <Loading />
      )}
    </main>
  );
}

function PublishForm({ id, project }: { id: string; project: ProjectDetail }) {
  const { save, saving, message } = useProjectSaver(id, project);
  const images = useWorkImages(id);
  const [synopsis, setSynopsis] = useState(project.synopsis ?? "");
  const dirty = synopsis.trim() !== (project.synopsis ?? "").trim();
  /** 简介离开输入框才存;点发布时先把还没存的存好 */
  const flush = useCallback(() => save(dirty ? { synopsis: synopsis.trim() } : {}), [save, dirty, synopsis]);

  return (
    <div className="publish-layout">
      <section className="panel publish-form">
        <div className="publish-field">
          <h2>封面</h2>
          <ImagePicker projectId={id} images={images.covers} value={project.coverAssetId} none="不用封面" onPick={(coverAssetId) => void save({ coverAssetId })} onUploaded={images.refresh} />
          <small>从这部作品的画面里挑一张，也可以自己上传。{project.coverAssetId ? "" : "没挑的时候，用第一张场景图；没有场景图就用开场的画面。"}</small>
        </div>
        <div className="publish-field">
          <h2 id="publish-synopsis">简介</h2>
          <textarea aria-labelledby="publish-synopsis" value={synopsis} rows={4} maxLength={2000} placeholder="写两三句，让人想点进来玩。" onChange={(e) => setSynopsis(e.target.value)} onBlur={() => void flush()} />
        </div>
        <div className="publish-field">
          <h2 id="publish-audience">谁能看到</h2>
          <div className="publish-audience" role="radiogroup" aria-labelledby="publish-audience">
            {AUDIENCE.map((a) => (
              <label key={a.key} className={project.visibility === a.key ? "on" : undefined}>
                <input type="radio" name="audience" checked={project.visibility === a.key} onChange={() => void save({ visibility: a.key })} />
                <b>{a.title}</b>
                <small>{a.text}</small>
              </label>
            ))}
          </div>
        </div>
        <MoreSettings id={id} project={project} images={images.library} onSave={save} onUploaded={images.refresh} />
        <p className={message?.bad ? "form-error" : "publish-saved"} role="status">
          {message?.bad ? message.text : saving ? "正在保存…" : message ? <><IconCheck size={13} /> {message.text}</> : ""}
        </p>
      </section>
      <PublishCheck id={id} project={project} beforePublish={flush} onSave={save} />
    </div>
  );
}

/** 一项一项按顺序存(后一项等前一项的版本号),回答存上了没有;失败时页面回到服务器上的样子 */
function useProjectSaver(id: string, project: ProjectDetail) {
  const qc = useQueryClient();
  const revision = useRef(project.revision);
  revision.current = Math.max(revision.current, project.revision);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  const [pending, setPending] = useState(0);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const save = useCallback(
    (patch: ProjectPatch): Promise<boolean> => {
      if (Object.keys(patch).length === 0) return queue.current;
      const key = [...creatorProjectsQueryRoot, id];
      // 先按新的显示,存完再对一次
      qc.setQueriesData<ProjectDetail>({ queryKey: key, exact: true }, (old) => (old ? { ...old, ...patch } : old));
      setPending((n) => n + 1);
      const run = queue.current.then(async () => {
        try {
          const updated = await api.creatorUpdateProject(id, { ...patch, baseRevision: revision.current });
          revision.current = updated.revision;
          setMessage({ text: "已保存" });
          return true;
        } catch (err) {
          setMessage({ text: `没有存上：${(err as Error).message || "请重试"}`, bad: true });
          return false;
        } finally {
          await qc.invalidateQueries({ queryKey: key });
          setPending((n) => n - 1);
        }
      });
      queue.current = run;
      return run;
    },
    [id, qc],
  );
  return { save, saving: pending > 0, message };
}

/** covers = 能当封面的图:各拍现在用着的首帧按剧情顺序在前(出好就能用,不用先采纳),素材库里的图在后(图组只取第一张);library = 只有素材库的,给标题图用 */
function useWorkImages(id: string) {
  const files = useQuery({ queryKey: ["creator", "projects", id, "cover-assets"], queryFn: () => api.creatorAssetFiles(id) });
  const { refetch } = files;
  const wall = useCreatorFrameWall(id);
  return useMemo(() => {
    const library = new Map<string, PickImage>();
    for (const f of files.data?.files ?? []) if (f.url && !library.has(f.assetId)) library.set(f.assetId, { assetId: f.assetId, url: f.url, name: f.name });
    const covers = new Map<string, PickImage>();
    for (const i of wall.data?.items ?? []) {
      const assetId = pickedId(i);
      if (assetId && i.frameUrl && !covers.has(assetId)) covers.set(assetId, { assetId, url: i.frameUrl, name: `${i.shotTitle ?? "没有标题"} 第 ${i.beatIndex + 1} 拍` });
    }
    for (const [assetId, image] of library) if (!covers.has(assetId)) covers.set(assetId, image);
    return { covers: [...covers.values()], library: [...library.values()], refresh: () => void refetch() };
  }, [files.data, wall.data, refetch]);
}
