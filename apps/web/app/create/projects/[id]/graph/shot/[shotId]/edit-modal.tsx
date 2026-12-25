"use client";

/**
 * 分镜页的编辑弹层(方案「节点编辑弹层：统一外壳」,ADR-080):外壳和快捷键在 components/editor-modal/shell.tsx,
 * 这里按节点拼内容:正文是各节点的编辑器,右栏是连接,页脚带保存状态、待处理问题和页面的提示条。
 */
import { useRef, useState } from "react";
import { EDITORS, EDITOR_WIDTHS, KINDS, sameNode, type EditorId, type NodeRef, type ShotCanvas } from "@actiwave/canvas-model";
import { Select } from "@/components/select";
import { EditLangSwitch, type EditLang } from "@/components/edit-language";
import { EditorModalShell, type MenuItem, type ModalAction, type PrimaryAction } from "@/components/editor-modal/shell";
import { connectionsOf, nodeLabel, type ConnAdd, type ConnContext, type ConnGroup } from "./connections";
import { BeatEditor } from "./editor-beat";
import { ChoiceEditor } from "./editor-choice";
import { ImageAiEditor, ImageFileEditor } from "./editor-image";
import { VideoEditor } from "./editor-video";
import { EditorEnvProvider, TextBox, setField, useEditorEnv, type EditorEnv } from "./editor-kit";
import { EntityRefEditor, PortalEditor, VariableRefEditor } from "./editor-readonly";
import { ShotPropsEditor } from "./editor-shot";
import type { SaveStatus } from "./use-shot-session";

const SAVE_LABEL: Record<SaveStatus, string> = { saved: "已保存", pending: "待保存", saving: "保存中…", failed: "保存失败，正在重试" };

export interface EditModalProps {
  edit: NodeRef;
  editor: EditorId;
  env: EditorEnv;
  canvas: ShotCanvas;
  meta: string;
  /** 「‹ 返回」退回到哪个节点;null = 不是跳过来的 */
  crumb: string | null;
  siblings: readonly NodeRef[];
  editLang: EditLang;
  saveStatus: SaveStatus;
  issueCount: number;
  primary: PrimaryAction;
  /** 页面的提示条(改不了、删除后的撤销):弹层开着时显示在页脚 */
  notice: { text: string; undo?: () => void; close: () => void } | null;
  /** ⋯ 菜单 */
  menu: { locate?: () => void; duplicate?: ModalAction & { disabled?: string | null }; remove?: { label: string; run: () => void; disabled?: string | null } };
  onBack: () => void;
  onSwitch: (ref: NodeRef) => void;
  onClose: () => void;
  /** 连接栏的「＋ 接入」;at = 按钮的位置(画面口的接入菜单在这里弹出) */
  onAdd: (add: ConnAdd, opts: { shotId?: string; at?: { x: number; y: number } }) => void;
  /** 节拍「指定成片」一组的四个操作 */
  onBeatVideo: (beatId: string, action: BeatVideoAction) => void;
}

/** 指定成片的四个操作:上传视频、从素材库选、不放视频、恢复用生成的视频 */
export type BeatVideoAction = "upload" | "library" | "none" | "generated";

export function EditModal(props: EditModalProps) {
  const { edit, editor, env, canvas } = props;
  const width = EDITOR_WIDTHS[EDITORS[editor].width];
  const footRef = useRef<HTMLSpanElement>(null);
  const index = props.siblings.findIndex((r) => sameNode(r, edit));
  const names: ConnContext = { entityName: env.entityName, imageName: env.board.imageName, canAddImage: env.board.canAddImage, videoName: env.board.videos.nameOf };
  const title = nodeLabel(edit, env.shot, canvas, names);
  const { menu, crumb } = props;
  const items: MenuItem[] = [
    { key: "locate", label: "在画布上定位", run: () => menu.locate?.(), disabled: menu.locate ? null : "不在画布上" },
    ...(menu.duplicate ? [{ key: "duplicate", ...menu.duplicate }] : []),
    ...(menu.remove ? [{ key: "remove", ...menu.remove, danger: true, confirm: "再点一次确认删除" }] : []),
  ];
  return (
    <EditorEnvProvider value={env}>
      <EditorModalShell
        kind={EDITORS[editor].label}
        family={KINDS[edit.kind].family}
        title={editor === "shotProps" ? <ShotTitle /> : title}
        titleText={title}
        meta={props.meta}
        width={width}
        step={index < 0 ? null : { index, count: props.siblings.length, go: (d) => props.onSwitch(props.siblings[index + d]!) }}
        tools={<EditLangSwitch edit={props.editLang} />}
        menu={items}
        crumb={crumb === null ? null : { label: crumb, back: props.onBack }}
        focusKey={`${edit.kind}:${edit.id}`}
        scope=".shc-page"
        foot={
          <>
            <span ref={footRef} className={`shc-m-save ${props.saveStatus}`}>
              {SAVE_LABEL[props.saveStatus]}
            </span>
            {env.lockReason && <span className="shc-foot-lock">{env.lockReason}</span>}
            {props.issueCount > 0 && (
              <button
                type="button"
                className="shc-chip warn"
                onClick={() => footRef.current?.closest(".shc-modal")?.querySelector(".shc-issue.issue, .shc-low-dot")?.scrollIntoView({ block: "center", behavior: "smooth" })}
              >
                {props.issueCount} 处待处理
              </button>
            )}
            {props.notice && (
              <span className="shc-foot-notice" role="status">
                {props.notice.text}
                {props.notice.undo && (
                  <button type="button" className="shc-link-btn" onClick={props.notice.undo}>
                    撤销
                  </button>
                )}
                <button type="button" className="shc-link-btn" aria-label="关闭提示" onClick={props.notice.close}>
                  ✕
                </button>
              </span>
            )}
          </>
        }
        primary={props.primary}
        onClose={props.onClose}
      >
        <Body editor={editor} edit={edit} />
        <ConnectionsColumn groups={connectionsOf(edit, env.shot, canvas, names)} onAdd={props.onAdd} onBeatVideo={props.onBeatVideo} />
      </EditorModalShell>
    </EditorEnvProvider>
  );
}

function Body({ editor, edit }: { editor: EditorId; edit: NodeRef }) {
  switch (editor) {
    case "beat": return <BeatEditor beatId={edit.id} />;
    case "choice": return <ChoiceEditor choiceId={edit.id} />;
    case "imageAi": return <ImageAiEditor nodeId={edit.id} />;
    case "imageFile": return <ImageFileEditor nodeId={edit.id} />;
    case "video": return <VideoEditor nodeId={edit.id} />;
    case "shotProps": return <ShotPropsEditor />;
    case "portal": return <PortalEditor shotId={edit.id} />;
    case "entityRef": return <EntityRefEditor entityId={edit.id} />;
    case "variableRef": return <VariableRefEditor variableId={edit.id} />;
    default: return null;
  }
}

/** 本镜属性的名称在页头直接改 */
function ShotTitle() {
  const env = useEditorEnv();
  return (
    <TextBox
      className="shc-modal-title-input"
      value={env.shot.title ?? ""}
      maxLength={100}
      ariaLabel="分镜名称"
      placeholder="分镜名称"
      onCommit={(v) => (env.lockReason ? env.lockReason : v.trim() ? setField(env, { kind: "shot" }, "title", v) : "名称不能空着")}
    />
  );
}

const VIDEO_ACTIONS: ReadonlyArray<{ key: BeatVideoAction; label: string; title: string }> = [
  { key: "upload", label: "上传视频", title: "MP4（H.264 编码），80MB 以内；传完就用它" },
  { key: "library", label: "从素材库选", title: "上传过的、生成过的视频都在素材库里，之前几轮生成的也能选" },
  { key: "none", label: "不放视频", title: "这一拍不播视频" },
  { key: "generated", label: "恢复用生成的视频", title: "去掉指定，播这一拍最新生成好的视频" },
];

/** 右栏:按端口分组的连线;点一条跳过去(只读和改译文时也能跳),空口「＋ 接入」(只读和改译文时不显示) */
function ConnectionsColumn({ groups, onAdd, onBeatVideo }: { groups: ConnGroup[]; onAdd: EditModalProps["onAdd"]; onBeatVideo: EditModalProps["onBeatVideo"] }) {
  const env = useEditorEnv();
  const frozen = Boolean(env.lockReason);
  const [picking, setPicking] = useState<string | null>(null);
  return (
    <aside className="shc-col conn" aria-label="连接">
      <h4 className="shc-sec-title">连接</h4>
      {groups.length === 0 && <p className="shc-hint-text">没有连线。</p>}
      {groups.map((g) => (
        <section key={g.key} className="shc-conn-group">
          <h5>{g.title}</h5>
          {g.rows.map((r) =>
            r.target ? (
              <button key={r.key} type="button" className="shc-conn-row" onClick={() => env.open(r.target!)}>
                <span>{r.text}</span>
                {r.note && <em>{r.note}</em>}
                <span aria-hidden>›</span>
              </button>
            ) : (
              <div key={r.key} className="shc-conn-row static">
                <span>{r.text}</span>
                {r.note && <em>{r.note}</em>}
              </div>
            ),
          )}
          {g.rows.length === 0 && g.empty && <p className="shc-hint-text">{g.empty}</p>}
          {g.video && !frozen && (
            <div className="shc-conn-actions">
              {VIDEO_ACTIONS.map((a) => {
                const current = (a.key === "none" && g.video!.state === "none") || (a.key === "generated" && g.video!.state === "generated");
                return (
                  <button key={a.key} type="button" className="shc-conn-add" disabled={current} title={current ? "现在就是这样" : a.title} onClick={() => onBeatVideo(g.video!.beat, a.key)}>
                    {a.label}
                  </button>
                );
              })}
            </div>
          )}
          {g.add &&
            !frozen &&
            (g.add.kind === "pickShot" && picking === g.key ? (
              <div className="shc-conn-pick" data-shc-popover>
                <Select
                  value=""
                  ariaLabel="去哪一镜"
                  placeholder="选一镜作为去向…"
                  options={env.shots.filter((s) => s.id !== env.shot.id).map((s) => ({ value: s.id, label: s.title?.trim() || s.id }))}
                  onChange={(id) => {
                    setPicking(null);
                    if (id) onAdd(g.add!, { shotId: id });
                  }}
                />
                <button type="button" className="shc-link-btn" onClick={() => setPicking(null)}>
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="shc-conn-add"
                onClick={(e) => {
                  if (g.add!.kind === "pickShot") return setPicking(g.key);
                  const r = e.currentTarget.getBoundingClientRect();
                  onAdd(g.add!, { at: { x: r.left, y: r.bottom + 6 } });
                }}
              >
                ＋ 接入{g.add.kind === "newChoice" ? "：新建选择" : g.add.kind === "pickShot" ? "：选一镜" : ""}
              </button>
            ))}
        </section>
      ))}
      {groups.some((g) => g.rows.some((r) => r.target)) && <p className="shc-hint-text">点一条跳到那个节点，页头出现「返回」。</p>}
    </aside>
  );
}
