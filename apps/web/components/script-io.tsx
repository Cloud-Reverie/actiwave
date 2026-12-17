"use client";
/**
 * 剧本导入导出(整改计划 3.2,ADR-059)。
 * - 导出:下载 DSL JSON(不含资产文件),缺省草稿。
 * - 导入:选一个 JSON 文件,新建作品或覆盖当前草稿;服务端整体校验,有错误时逐条列出位置,一处都不写。
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type ApiIssue } from "@actiwave/api/client";
import { Modal } from "@/components/modal";

export async function downloadScript(projectId: string, title: string, version?: number): Promise<void> {
  const script = await api.creatorExportScript(projectId, version);
  const blob = new Blob([JSON.stringify(script, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|]/g, "_") || "剧本"}${version ? `-v${version}` : ""}.actiwave.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportScriptButton({ projectId, title, className = "btn btn-secondary" }: { projectId: string; title: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={className}
        disabled={busy}
        title="下载整部作品的剧本 JSON（不含图片、视频等资产文件）"
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await downloadScript(projectId, title);
          } catch (err) {
            setError(err instanceof Error ? err.message : "导出失败");
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "导出中…" : "导出剧本"}
      </button>
      {error && <span className="form-error">{error}</span>}
    </>
  );
}

type Stage =
  | { kind: "idle" }
  | { kind: "confirm"; script: Record<string, unknown>; fileName: string }
  | { kind: "busy" }
  | { kind: "failed"; message: string; issues: ApiIssue[] }
  | { kind: "done"; warnings: ApiIssue[]; projectId: string };

/** 导入剧本:mode=new 新建作品;mode=overwrite 覆盖指定作品的草稿(带 baseRevision) */
export function ImportScriptButton(
  props:
    | { mode: "new"; className?: string }
    | { mode: "overwrite"; projectId: string; revision: number; className?: string },
) {
  const router = useRouter();
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });

  const pick = async (file: File) => {
    let script: unknown;
    try {
      script = JSON.parse(await file.text());
    } catch {
      setStage({ kind: "failed", message: `「${file.name}」不是合法的 JSON 文件`, issues: [] });
      return;
    }
    if (!script || typeof script !== "object" || Array.isArray(script)) {
      setStage({ kind: "failed", message: "剧本文件的最外层应是一个 JSON 对象", issues: [] });
      return;
    }
    setStage({ kind: "confirm", script: script as Record<string, unknown>, fileName: file.name });
  };

  const submit = async (script: Record<string, unknown>) => {
    setStage({ kind: "busy" });
    try {
      const res =
        props.mode === "new" ? await api.creatorImportScript(script) : await api.creatorOverwriteScript(props.projectId, script, props.revision);
      await qc.invalidateQueries({ queryKey: ["creator"] });
      if (res.warnings.length === 0) {
        setStage({ kind: "idle" });
        router.push(`/create/projects/${res.id}/overview`);
      } else setStage({ kind: "done", warnings: res.warnings, projectId: res.id });
    } catch (err) {
      setStage({
        kind: "failed",
        message: err instanceof Error ? err.message : "导入失败",
        issues: err instanceof ApiError ? err.issues : [],
      });
    }
  };

  const close = () => setStage({ kind: "idle" });
  const label = props.mode === "new" ? "导入剧本" : "导入剧本覆盖草稿";

  return (
    <>
      <button type="button" className={props.className ?? "btn btn-secondary"} disabled={stage.kind === "busy"} onClick={() => input.current?.click()}>
        {stage.kind === "busy" ? "导入中…" : label}
      </button>
      <input
        ref={input}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void pick(file);
        }}
      />
      {stage.kind === "confirm" && (
        <Modal title={props.mode === "new" ? "导入剧本，新建作品" : "导入剧本，覆盖草稿"} onClose={close} width={480}>
          <p>
            文件：<strong>{stage.fileName}</strong>
          </p>
          {props.mode === "new" ? (
            <p className="hint">会新建一部草稿作品。剧本里的图片、视频等资产不会带过来，对应的引用会去掉。</p>
          ) : (
            <>
              <p className="hint">
                当前草稿的设定集、分镜、剧情流会被剧本内容<strong>整体替换</strong>；已生成的资产保留在素材库，
                替换前的剧情流记进历史版本，每个分镜留一个恢复点。已发布的版本不受影响。
              </p>
              <p className="hint">
                {Array.isArray(stage.script.boards)
                  ? "分镜的画布板（首帧、尾帧、参考图的连线和图片节点）跟着换成剧本里的。"
                  : "这个剧本里没有画布板，各分镜的画布板（首帧、尾帧、参考图的连线和图片节点）会被清空。"}
              </p>
            </>
          )}
          <div className="graph-panel-actions">
            <button type="button" className="btn btn-secondary" onClick={close}>
              取消
            </button>
            <button type="button" className={props.mode === "new" ? "btn btn-primary" : "btn btn-danger"} onClick={() => void submit(stage.script)}>
              {props.mode === "new" ? "导入" : "覆盖草稿"}
            </button>
          </div>
        </Modal>
      )}
      {stage.kind === "failed" && (
        <Modal title="剧本没有导入" onClose={close} width={560}>
          <p className="form-error">{stage.issues.length ? `剧本有 ${stage.issues.length} 处问题，一处都没有写入。改好后重新导入：` : stage.message}</p>
          {stage.issues.length > 0 && (
            <ol className="script-issues">
              {stage.issues.slice(0, 50).map((i, k) => (
                <li key={k}>
                  <code>{i.path || "（整体）"}</code> {i.message}
                </li>
              ))}
              {stage.issues.length > 50 && <li className="hint">还有 {stage.issues.length - 50} 处</li>}
            </ol>
          )}
          <div className="graph-panel-actions">
            <button type="button" className="btn btn-secondary" onClick={close}>
              知道了
            </button>
          </div>
        </Modal>
      )}
      {stage.kind === "done" && (
        <Modal title="剧本已导入" onClose={() => router.push(`/create/projects/${stage.projectId}/overview`)} width={560}>
          <p className="hint">导入成功。以下引用没有带过来：</p>
          <ol className="script-issues">
            {stage.warnings.slice(0, 50).map((w, k) => (
              <li key={k}>
                <code>{w.path}</code> {w.message}
              </li>
            ))}
          </ol>
          <div className="graph-panel-actions">
            <button type="button" className="btn btn-primary" onClick={() => router.push(`/create/projects/${stage.projectId}/overview`)}>
              进入作品
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
