"use client";

/**
 * 手机上的分镜页(方案第 6 期,ADR-080):竖屏是一条竖着的列表,点开是全屏详情,都能改;横屏只看。
 * 逻辑全在 shot-canvas.tsx(保存、撤销、上传、生成),这里只管看哪一页:
 * - 网址里 ?edit= 是节拍、选择、图片、视频、本镜属性 → 全屏详情;是设定、变量、出口 → 半屏盖在原来那一页上;
 * - 没有 ?edit= → 列表。返回怎么走见 phone-history.ts。
 */
import { useEffect, useMemo, useRef } from "react";
import { formatNodeRef, sameNode, type EditorId, type NodeRef } from "@actiwave/canvas-model";
import { EditorEnvProvider, type EditorEnv } from "../editor-kit";
import { PhoneApiContext, type PhoneApi } from "./phone-api";
import { BeatPage, ChoicePage, ImageAiPage, ImageFilePage, ShotPage, VideoPage } from "./phone-detail";
import { ShpLayers } from "./phone-kit";
import { PhoneLand } from "./phone-land";
import { PhoneList } from "./phone-list";
import { ConfirmSheet, RefSheet } from "./phone-sheets";

/** 提示停多久 */
const NOTICE_MS = 6000;
const SHEETS: ReadonlySet<EditorId> = new Set(["entityRef", "variableRef", "portal"]);

/** ?edit= 指着的节点和它用哪种编辑器 */
export interface PhoneEdit {
  ref: NodeRef;
  editor: EditorId;
}

export function PhoneView({ api, env, edit, land }: { api: PhoneApi; env: EditorEnv; edit: PhoneEdit | null; land: boolean }) {
  // 半屏盖在哪一页上:记着上一次的全屏页
  const base = useRef<PhoneEdit | null>(null);
  const sheet = edit !== null && SHEETS.has(edit.editor) ? edit : null;
  if (!sheet) base.current = edit;
  // 下面那一页自己被删了
  const alive = (p: PhoneEdit | null) => {
    if (!p) return null;
    const { ref } = p;
    if (ref.kind === "beat") return api.shot.beats.some((b) => b.id === ref.id) ? p : null;
    if (ref.kind === "choice") return api.shot.choices.some((c) => c.id === ref.id) ? p : null;
    return p;
  };
  const page = alive(base.current);
  const issues = useMemo(() => (page ? api.allIssues.filter((i) => sameNode(i.node, page.ref)) : []), [api.allIssues, page]);
  const pageEnv = useMemo<EditorEnv>(() => ({ ...env, issues }), [env, issues]);

  // 这一页自己滚,浏览器的地址栏和站点页头不参与
  useEffect(() => {
    document.documentElement.classList.add("shp-open");
    return () => document.documentElement.classList.remove("shp-open");
  }, []);

  const { notice, upload } = api;
  // 提示盖着页面下半截,自己收起
  const close = useRef(notice?.close);
  close.current = notice?.close;
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => close.current?.(), NOTICE_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 每次渲染都是新对象,按文字认同一条
  }, [notice?.text, Boolean(notice?.undo)]);
  return (
    <PhoneApiContext.Provider value={api}>
      <div className="shp">
      <EditorEnvProvider value={pageEnv}>
        {land ? (
          <PhoneLand current={page?.ref.kind === "beat" || page?.ref.kind === "choice" ? page.ref : undefined} />
        ) : (
          <ShpLayers history={api.nav.history}>
            {page ? <Page key={formatNodeRef(page.ref)} page={page} /> : <PhoneList />}
            {sheet && <RefSheet key={formatNodeRef(sheet.ref)} node={sheet.ref} onClose={api.nav.up} />}
            {api.gen.confirm && <ConfirmSheet />}
          </ShpLayers>
        )}
        {(upload || notice) && (
          <div className="shp-toast" role="status">
            <span>{upload ? upload.text : notice!.text}</span>
            {!upload && notice!.undo && (
              <button type="button" className="shp-link" onClick={notice!.undo}>
                撤销
              </button>
            )}
            {(upload ? upload.close : notice!.close) && (
              <button type="button" className="shp-link" aria-label="关闭提示" onClick={upload ? upload.close : notice!.close}>
                ✕
              </button>
            )}
          </div>
        )}
      </EditorEnvProvider>
      </div>
    </PhoneApiContext.Provider>
  );
}

function Page({ page }: { page: PhoneEdit }) {
  const { id } = page.ref;
  switch (page.editor) {
    case "beat": return <BeatPage beatId={id} />;
    case "choice": return <ChoicePage choiceId={id} />;
    case "imageAi": return <ImageAiPage nodeId={id} />;
    case "imageFile": return <ImageFilePage nodeId={id} />;
    case "video": return <VideoPage nodeId={id} />;
    case "shotProps": return <ShotPage />;
    default: return null;
  }
}
