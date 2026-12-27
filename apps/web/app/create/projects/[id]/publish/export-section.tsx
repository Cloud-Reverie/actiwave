"use client";

/** 导出应用(ADR-034 构建域、ADR-047 与 ADR-099 通用壳):把发布过的最新一版导成 Mac / Windows / 安卓应用。每个平台入队、轮询,做好给下载链接;几个平台可以同时做。 */
import { useCreateProjectExport, useProjectExports } from "@actiwave/api/react";
import { exportFileName, withExportTarget, type ExportJob, type ExportTarget } from "@actiwave/api";
import { EXPORT_OPEN_NOTE } from "@/lib/export-notes";

const TARGETS: ExportTarget[] = ["macos-app", "windows-app", "android-app"];

export function ExportSection({ id, title }: { id: string; title: string }) {
  const createExport = useCreateProjectExport(id);
  const { data } = useProjectExports(id);
  return (
    <div className="publish-exports">
      {TARGETS.map((target) => {
        const latest: ExportJob | undefined = data?.items.find((j) => j.target === target);
        const busy = latest?.status === "pending" || latest?.status === "running";
        return (
          <div key={target}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={(createExport.isPending && createExport.variables?.target === target) || busy}
              onClick={() => createExport.mutate({ target }, { onError: () => undefined })}
            >
              {withExportTarget("导出", target)}
            </button>
            {latest ? <ExportStatus job={latest} title={title} /> : <small>还没导出过</small>}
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

function ExportStatus({ job, title }: { job: ExportJob; title: string }) {
  if (job.status === "pending" || job.status === "running") return <small>第 {job.version} 版正在构建，可以在任务队列看进度</small>;
  if (job.status === "failed") return <small className="form-error">第 {job.version} 版没有导出成功：{job.error ?? "原因不明，再试一次"}</small>;
  const mb = job.totalBytes != null ? `（${(job.totalBytes / 1048576).toFixed(1)} MB）` : "";
  return (
    <small>
      第 {job.version} 版做好了，
      <a className="text-link" href={job.downloadUrl ?? ""} download={exportFileName(title, job.target)}>
        {withExportTarget("下载", job.target)}
      </a>
      {mb}
      <br />
      {EXPORT_OPEN_NOTE[job.target]}
    </small>
  );
}
