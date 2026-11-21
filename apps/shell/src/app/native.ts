/** Rust 侧命令的薄封装(下载、打开、删除、方向) */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { PlayBundle } from "@actiwave/runtime-core";
import { rewriteBundle } from "../media";
import { SITE } from "./session";

export interface LocalWork {
  id: string;
  title: string;
  version: number;
  bytes: number;
  files: number;
}

export interface DownloadProgress {
  id: string;
  done: number;
  total: number;
  bytes: number;
  totalBytes: number;
}

export interface OpenedWork {
  projectId: string;
  version: number;
  bundle: PlayBundle;
}

export const listLocal = () => invoke<LocalWork[]>("list_local");
export const downloadWork = (id: string) => invoke<LocalWork>("download_work", { site: SITE, id });
export const cancelDownload = (id: string) => invoke<void>("cancel_download", { id });
export const deleteWork = (id: string) => invoke<void>("delete_work", { id });
export const setOrientation = (landscape: boolean) => invoke<void>("set_orientation", { landscape }).catch(() => undefined);

export function onDownloadProgress(handler: (p: DownloadProgress) => void): () => void {
  const un = listen<DownloadProgress>("download-progress", (e) => handler(e.payload));
  return () => void un.then((f) => f());
}

export async function openWork(id: string): Promise<OpenedWork> {
  await invoke("open_work", { id });
  const raw = await invoke<PlayBundle>("load_bundle");
  const manifest = await invoke<{ projectId: string; version: number }>("current_manifest");
  return { projectId: manifest.projectId, version: manifest.version, bundle: rewriteBundle(raw) };
}
