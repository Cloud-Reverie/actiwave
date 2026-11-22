import { useState, type DragEvent } from "react";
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
 * 拖放目标:只接指定种类的资产卡;over=正拖在上方(高亮用)。
 * 不拦截文件拖入(Files),可与上传的 dropProps 叠加(见 mergeDropProps)。
 */
export function useAssetDrop(kind: DragAssetKind, onDrop: (file: AssetFile) => void) {
  const [over, setOver] = useState(false);
  const dropProps = {
    onDragOver: (e: DragEvent) => {
      if (!carries(e, kind)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setOver(false);
    },
    onDrop: (e: DragEvent) => {
      if (!carries(e, kind)) return;
      e.preventDefault();
      setOver(false);
      try {
        onDrop(JSON.parse(e.dataTransfer.getData(`${MIME_PREFIX}${kind}`)) as AssetFile);
      } catch {
        // 非本应用拖出的同名类型,忽略
      }
    },
  };
  return { dropProps, over };
}

type DropProps = {
  onDragOver: (e: DragEvent) => void;
  onDragLeave: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
};

/** 同一元素同时接文件上传与资产卡:依次调用,各自按类型判断 */
export function mergeDropProps(...list: DropProps[]): DropProps {
  return {
    onDragOver: (e) => list.forEach((p) => p.onDragOver(e)),
    onDragLeave: (e) => list.forEach((p) => p.onDragLeave(e)),
    onDrop: (e) => list.forEach((p) => p.onDrop(e)),
  };
}
