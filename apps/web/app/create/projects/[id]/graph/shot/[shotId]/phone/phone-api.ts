"use client";

/** 手机版要用到的页面动作:逻辑都在 shot-canvas.tsx,这里只是换一种界面(方案第 6 期) */
import { createContext, useContext } from "react";
import type { BoardSrc, BoardNode } from "@actiwave/dsl";
import type { BeatGenSettings, BeatPortsView, GenVideoModel, ImagePortRef, NodeRef, ShotCanvas, ShotDoc, ShotIssue, WorkVideoDefaults } from "@actiwave/canvas-model";
import type { EditLang } from "@/components/edit-language";
import type { BeatVideoAction } from "../edit-modal";
import type { SavePanelProps } from "../restore-panel";
import type { GenConfirmProps } from "../gen-confirm";
import type { GenTarget } from "../use-board-generate";
import type { PhoneHistory } from "@/components/phone/history";

type BeatGen = { modelKey: string; resolution?: string } | undefined;

export interface PhoneApi {
  shot: ShotDoc;
  canvas: ShotCanvas;
  title: string;
  lineTitle?: string;
  /** 全部待处理问题(列表上按节点数) */
  allIssues: readonly ShotIssue[];
  /** 正在预览恢复点 */
  preview: { label: string; restore: () => void; exit: () => void } | null;
  editLang: EditLang;
  save: SavePanelProps;
  /** 还没存上的改动有几处 */
  unsaved: number;
  history: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
  notice: { text: string; undo?: () => void; close: () => void } | null;
  notify: (text: string, undo?: boolean) => void;
  /** 上传中、上传失败 */
  upload: { text: string; close?: () => void } | null;

  nav: {
    history: PhoneHistory;
    open: (ref: NodeRef) => void;
    /** 同一层里换一个(上一拍、下一拍) */
    swap: (ref: NodeRef) => void;
    up: () => void;
    toGraph: () => void;
    enterShot: (id: string) => void;
    goTo: (href: string) => void;
  };

  /** 新加的返回它的 id */
  addBeat: (after?: string) => string | undefined;
  addChoice: (beatId: string) => string | undefined;
  moveBeat: (id: string, index: number) => void;
  /** 删不了、复制不了的原因;null = 可以 */
  removeBlock: (ref: NodeRef) => string | null;
  copyBlock: (ref: NodeRef) => string | null;
  remove: (ref: NodeRef) => boolean;
  duplicate: (ref: NodeRef) => NodeRef | undefined;

  ports: ReadonlyMap<string, BeatPortsView>;
  /** 传一张图接到口上;没有口 = 放成草稿 */
  uploadImage: (port?: ImagePortRef) => void;
  pickImage: (port?: ImagePortRef) => void;
  replaceImage: (nodeId: string) => void;
  /** 建一个 AI 图片节点并打开它 */
  createImage: (node: Pick<Extract<BoardNode, { kind: "imageAi" }>, "owner">, port?: ImagePortRef) => void;
  connect: (port: ImagePortRef, src: BoardSrc) => void;
  disconnect: (port: ImagePortRef, src: BoardSrc) => void;
  prefer: (beatId: string, side: "frames" | "refs") => void;
  beatVideo: (beatId: string, action: BeatVideoAction) => void;
  uploadVideo: () => void;
  pickVideo: () => void;
  replaceVideo: (nodeId: string) => void;
  /** 草稿视频给这一拍直接播 */
  assignVideo: (beatId: string, nodeId: string) => void;

  gen: {
    models: readonly GenVideoModel[];
    work: WorkVideoDefaults;
    ready: boolean;
    settings: (beatId: string) => BeatGenSettings | undefined;
    set: (beatId: string, gen: BeatGen) => void;
    setAll: (gen: BeatGen) => void;
    /** 正在提交、正在出 */
    busy: (target: GenTarget) => boolean;
    /** 现在生成不了的原因 */
    block: (target: GenTarget) => string | null;
    run: (target: GenTarget) => void;
    /** 生成前要先问的;estimate = 这一次大约多少点 */
    confirm: (GenConfirmProps & { estimate?: string }) | null;
  };
}

export const PhoneApiContext = createContext<PhoneApi | null>(null);

export function usePhone(): PhoneApi {
  const api = useContext(PhoneApiContext);
  if (!api) throw new Error("usePhone outside the phone view");
  return api;
}
