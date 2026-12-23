"use client";

/** 电脑版应用(ADR-034 构建域、ADR-047 通用壳):把发布过的最新一版导成 Mac / Windows 应用。每个平台入队、轮询,做好给下载链接;两边可以同时做。 */
import { useCreateProjectExport, useProjectExports } from "@actiwave/api/react";
import type { ExportJob } from "@actiwave/api";

const EXPORT_PLATFORMS = [
  { target: "macos-app", label: "Mac 版" },
  { target: "windows-app", label: "Windows 版" },
] as const;

export function ExportSection({ id }: { id: string }) {
  const createExport = useCreateProjectExport(id);
  const { data } = useProjectExports(id);
  return (
    <div className="publish-exports">
      {EXPORT_PLATFORMS.map((p) => {
        const latest: ExportJob | undefined = data?.items.find((j) => j.target === p.target);
        const busy = latest?.status === "pending" || latest?.status === "running";
        return (
          <div key={p.target}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={(createExport.isPending && createExport.variables?.target === p.target) || busy}
              onClick={() => createExport.mutate({ target: p.target }, { onError: () => undefined })}
            >
              导出 {p.label}
            </button>
            {latest ? <ExportStatus job={latest} /> : <small>还没导出过</small>}
          </div>
        );
      })}
      {createExport.error ? (
        <p className="form-error" role="alert">
          {(createExport.error as Error).message}
        </p>
      ) : null}
    </div>
  );
}

function ExportStatus({ job }: { job: ExportJob }) {
  if (job.status === "pending" || job.status === "running") return <small>第 {job.version} 版正在构建，可以在任务队列看进度</small>;
  if (job.status === "failed") return <small className="form-error">第 {job.version} 版没有导出成功：{job.error ?? "原因不明，再试一次"}</small>;
  const mb = job.totalBytes != null ? `（${(job.totalBytes / 1048576).toFixed(1)} MB）` : "";
  return (
    <small>
      第 {job.version} 版做好了，
      <a className="text-link" href={job.downloadUrl ?? ""} download>
        下载{job.target === "windows-app" ? " Windows 版" : " Mac 版"}
      </a>
      {mb}
      <br />
      {job.target === "windows-app"
        ? "没有签名：Windows 可能提示「已保护你的电脑」，点「更多信息」再点「仍要运行」"
        : "提示「已损坏」或打不开时，在终端运行 xattr -cr 加上应用的路径，再打开"}
    </small>
  );
}
