import { useState, useSyncExternalStore, type DragEvent, type MouseEvent } from "react";
import type { AssetFile } from "@actiwave/api";

/**
 * 资产栏拖拽协议(ADR-051):类型名带种类,拖到目标上方时(读不到数据,只能读类型)就能判断接不接;
 * 值是文件卡 JSON。
 */
export type DragAssetKind = "image" | "video";
const MIME_PREFIX = "application/x-actiwave-asset-";

export function startAssetDrag(e: DragEvent, file: AssetFile) {
  if (file.kind !== "image" && file.kind !== "video") return;
  e.dataTransfer.setData(`${MIME_PREFIX}${file.kind}`, JSON.stringify(file));
  e.dataTransfer.setData("text/plain", file.name);
  e.dataTransfer.effectAllowed = "copy";
}

function carries(e: DragEvent, kind: DragAssetKind) {
  return e.dataTransfer.types.includes(`${MIME_PREFIX}${kind}`);
}

/**
 * 点选放置(ADR-052):触屏没有 HTML5 拖拽,键盘也拖不了。
 * 先点资产卡「拿起」,能接这类资产的目标高亮,再点目标放下;Esc 或「取消」放弃。
 * 全局只有一张拿起的卡,用模块级小仓库共享给资产栏与各目标。
 */
let picked: AssetFile | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function pickAsset(file: AssetFile | null) {
  picked = file && (file.kind === "image" || file.kind === "video") ? file : null;
  emit();
}

function subscribePick(l: () => void) {
  listeners.add(l);
  const esc = (e: KeyboardEvent) => {
    if (e.key === "Escape" && picked) pickAsset(null);
  };
  if (listeners.size === 1) window.addEventListener("keydown", esc);
  return () => {
    listeners.delete(l);
    if (listeners.size === 0) window.removeEventListener("keydown", esc);
  };
}

/** 当前拿起的资产卡(没有则 null) */
export function usePickedAsset(): AssetFile | null {
  return useSyncExternalStore(
    subscribePick,
    () => picked,
    () => null,
  );
}

type DropProps = {
  onDragOver: (e: DragEvent) => void;
  onDragLeave: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
  onClickCapture?: (e: MouseEvent) => void;
};

/**
 * 放置目标:只接指定种类的资产卡。
 * over = 正拖在上方;armed = 已拿起一张同种类的卡,点这里即放下(两者都用于高亮)。
 * 不拦截文件拖入(Files),可与上传的 dropProps 叠加(见 mergeDropProps)。
 */
export function useAssetDrop(kind: DragAssetKind, onDrop: (file: AssetFile) => void) {
  const [over, setOver] = useState(false);
  const current = usePickedAsset();
  const armed = current?.kind === kind;
  const dropProps: DropProps = {
    onDragOver: (e) => {
      if (!carries(e, kind)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (e) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setOver(false);
    },
    onDrop: (e) => {
      if (!carries(e, kind)) return;
      e.preventDefault();
      setOver(false);
      try {
        onDrop(JSON.parse(e.dataTransfer.getData(`${MIME_PREFIX}${kind}`)) as AssetFile);
      } catch {
        // 非本应用拖出的同名类型,忽略
      }
    },
    // 拿起状态下,点目标任意处即放下;捕获阶段拦住目标内部按钮的原有点击
    onClickCapture: armed
      ? (e) => {
          e.preventDefault();
          e.stopPropagation();
          const file = current;
          pickAsset(null);
          if (file) onDrop(file);
        }
      : undefined,
  };
  return { dropProps, over, armed };
}

/** 同一元素同时接文件上传与资产卡:依次调用,各自按类型判断 */
export function mergeDropProps(...list: DropProps[]): DropProps {
  const clicks = list.map((p) => p.onClickCapture).filter(Boolean) as ((e: MouseEvent) => void)[];
  return {
    onDragOver: (e) => list.forEach((p) => p.onDragOver(e)),
    onDragLeave: (e) => list.forEach((p) => p.onDragLeave(e)),
    onDrop: (e) => list.forEach((p) => p.onDrop(e)),
    onClickCapture: clicks.length ? (e) => clicks[0]!(e) : undefined,
  };
}
