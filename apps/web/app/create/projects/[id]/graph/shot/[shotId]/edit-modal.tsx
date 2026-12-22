"use client";

/**
 * 编辑弹层的外壳(方案「节点编辑弹层：统一外壳」,ADR-080):所有节点一个外壳,换一种节点位置、按键和保存方式都不变。
 * - 页头:类型标签、名称、一行状态;同种节点 ← →(「2 / 3」);编辑语言切换;⋯ 菜单(定位、复制、删除);✕ / Esc 关闭。
 * - 返回条:从连接栏跳过来时出现「‹ 返回」,一层层退回;Esc 一次全部关闭。
 * - 正文三栏:左栏主体 + 低频设置,中栏高频字段,右栏连接(260);宽度四档,高度最多到屏幕的 88%,三栏各自滚动。
 * - 页脚:左边保存状态和待处理问题汇总,右边唯一的主操作(⌘↵)。
 * - 手机上是全屏的详情页,排成一列(主体、高频、低频、连接),页脚吸底;第 6 期之前只看不改(env.viewOnly):
 *   不显示 ⋯ 菜单和点不了的主操作。
 * - 弹层和遮罩只盖内容区:AI 小秘书停靠时让出 --assistant-dock-width;不把焦点锁在弹层里。
 * - 快捷键只在焦点位于画布或弹层里时响应;输入框里用 Alt + ← → 切换。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EDITORS, EDITOR_WIDTHS, KINDS, sameNode, type EditorId, type NodeRef, type ShotCanvas } from "@actiwave/canvas-model";
import { Select } from "@/components/select";
import { EditLangSwitch, type EditLang } from "@/components/edit-language";
import { connectionsOf, nodeLabel, type ConnAdd, type ConnContext, type ConnGroup } from "./connections";
import { BeatEditor } from "./editor-beat";
import { ChoiceEditor } from "./editor-choice";
import { ImageAiEditor, ImageFileEditor } from "./editor-image";
import { VideoEditor } from "./editor-video";
import { EditorEnvProvider, TextBox, setField, useEditorEnv, type EditorEnv } from "./editor-kit";
import { EntityRefEditor, PortalEditor, VariableRefEditor } from "./editor-readonly";
import { ShotPropsEditor } from "./editor-shot";
import type { SaveStatus } from "./use-shot-session";

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

const SAVE_LABEL: Record<SaveStatus, string> = { saved: "已保存", pending: "待保存", saving: "保存中…", failed: "保存失败，正在重试" };

export interface ModalAction {
  label: string;
  run: () => void;
}

/** 页脚的主操作:生成类的在跑时显示进行中,点不了时说明原因 */
export interface PrimaryAction extends ModalAction {
  busy?: boolean;
  disabled?: string | null;
  /** 主按钮左边的一行小字(节拍:模型摘要) */
  aside?: ReactNode;
}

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
  const rootRef = useRef<HTMLDivElement>(null);
  const index = props.siblings.findIndex((r) => sameNode(r, edit));
  const step = (d: -1 | 1) => {
    const next = props.siblings[index + d];
    if (next) props.onSwitch(next);
  };

  // 打开、换节点时:中栏第一个输入框空着就把光标放进去;否则落在弹层上(快捷键才有落点)
  const key = `${edit.kind}:${edit.id}`;
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      // 中栏第一个输入框(情节、弹卡叙述、导演意图)空着就落在它上面
      const first = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(".shc-col.mid textarea, .shc-col.mid input:not([type=checkbox])");
      if (first && !first.disabled && first.value === "") first.focus({ preventScroll: true });
      else el.querySelector<HTMLElement>(".shc-modal")?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [key]);

  // 弹层的快捷键:Esc 关闭、← → / Alt+← → 切换、⌘↵ 主操作(撤销重做在页面上)
  const keys = useRef({ props, step });
  keys.current = { props, step };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const root = rootRef.current;
      const page = root?.closest(".shc-page");
      const active = document.activeElement;
      if (!root || (active && active !== document.body && !page?.contains(active))) return;
      const { props: p, step: go } = keys.current;
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable=true]") !== null;
      const mod = isMac() ? e.metaKey : e.ctrlKey;
      if (e.key === "Escape") {
        // 弹层里还开着的小浮层(@ 补全、下拉、菜单)先关它们
        if (root.querySelector(".mention-popover, [data-shc-popover]")) return;
        e.preventDefault();
        p.onClose();
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        if (!p.primary.busy && !p.primary.disabled) p.primary.run();
      } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (e.altKey || !typing) && !mod) {
        if (p.siblings.length < 2) return;
        e.preventDefault();
        go(e.key === "ArrowLeft" ? -1 : 1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const names: ConnContext = { entityName: env.entityName, imageName: env.board.imageName, canAddImage: env.board.canAddImage, videoName: env.board.videos.nameOf };
  const title = nodeLabel(edit, env.shot, canvas, names);
  const cols = width.left === null ? "two" : "three";
  return (
    <EditorEnvProvider value={env}>
      <div ref={rootRef} className="shc-modal-mask" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
        <div
          className={`shc-modal ${cols}`}
          role="dialog"
          aria-modal="false"
          aria-label={`${EDITORS[editor].label} · ${title}`}
          tabIndex={-1}
          style={{ ["--shc-modal-w" as string]: `${width.width}px`, ["--shc-modal-left" as string]: width.left === null ? "1fr" : `${width.left}px` }}
        >
          <header className="shc-modal-head">
            <span className={`shc-m-kind f-${KINDS[edit.kind].family}`}>{EDITORS[editor].label}</span>
            {editor === "shotProps" ? <ShotTitle /> : <h3 className="shc-modal-title">{title}</h3>}
            <span className="shc-modal-meta">{props.meta}</span>
            <span className="shc-modal-head-tools">
              {!env.viewOnly && <EditLangSwitch edit={props.editLang} />}
              {props.siblings.length > 1 && index >= 0 && (
                <span className="shc-modal-step">
                  <button type="button" className="shc-icon-btn" aria-label="上一个" disabled={index <= 0} onClick={() => step(-1)}>
                    ←
                  </button>
                  <span>
                    {index + 1} / {props.siblings.length}
                  </span>
                  <button type="button" className="shc-icon-btn" aria-label="下一个" disabled={index >= props.siblings.length - 1} onClick={() => step(1)}>
                    →
                  </button>
                </span>
              )}
              {!env.viewOnly && <MoreMenu menu={props.menu} />}
              <button type="button" className="shc-modal-close" aria-label="关闭（Esc）" onClick={props.onClose}>
                ✕ <kbd>Esc</kbd>
              </button>
            </span>
          </header>
          {props.crumb && (
            <div className="shc-modal-crumb">
              <button type="button" className="shc-crumb-btn" onClick={props.onBack}>
                ‹ 返回 {props.crumb}
              </button>
            </div>
          )}
          <div className={`shc-modal-grid ${cols}`}>
            <Body editor={editor} edit={edit} />
            <ConnectionsColumn groups={connectionsOf(edit, env.shot, canvas, names)} onAdd={props.onAdd} onBeatVideo={props.onBeatVideo} />
          </div>
          <footer className="shc-modal-foot">
            {!env.viewOnly && <span className={`shc-m-save ${props.saveStatus}`}>{SAVE_LABEL[props.saveStatus]}</span>}
            {env.lockReason && <span className="shc-foot-lock">{env.lockReason}</span>}
            {props.issueCount > 0 && (
              <button
                type="button"
                className="shc-chip warn"
                onClick={() => rootRef.current?.querySelector(".shc-issue.issue, .shc-low-dot")?.scrollIntoView({ block: "center", behavior: "smooth" })}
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
            <span className="shc-foot-spacer" />
            {props.primary.aside && !env.viewOnly && <div className="shc-foot-aside">{props.primary.aside}</div>}
            {!(env.viewOnly && props.primary.disabled) && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={Boolean(props.primary.busy || props.primary.disabled)}
                title={props.primary.disabled ?? undefined}
                aria-busy={props.primary.busy || undefined}
                onClick={props.primary.run}
              >
                {props.primary.busy ? "正在提交…" : props.primary.label} <kbd>{isMac() ? "⌘↵" : "Ctrl+↵"}</kbd>
              </button>
            )}
          </footer>
        </div>
      </div>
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
  { key: "library", label: "从素材库选", title: "上传过的、采纳过的视频都在素材库里；想用之前某一轮生成的，先在任务队列采纳它" },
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

/** ⋯ 菜单:定位、复制、删除(删除二次确认) */
function MoreMenu({ menu }: { menu: EditModalProps["menu"] }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      setConfirm(false);
      return;
    }
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    box.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
  const item = (label: ReactNode, run: () => void, disabled?: string | null, danger?: boolean) => (
    <button type="button" role="menuitem" className={danger ? "danger" : undefined} disabled={Boolean(disabled)} title={disabled ?? undefined} onClick={run}>
      {label}
      {disabled && <small>{disabled}</small>}
    </button>
  );
  return (
    <div
      className="shc-more"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          setOpen(false);
        }
      }}
    >
      <button type="button" className="shc-icon-btn" aria-label="更多" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        ⋯
      </button>
      {open && (
        <div className="shc-more-menu" role="menu" data-shc-popover>
          {item("在画布上定位", () => {
            setOpen(false);
            menu.locate?.();
          }, menu.locate ? null : "不在画布上")}
          {menu.duplicate &&
            item(menu.duplicate.label, () => {
              setOpen(false);
              menu.duplicate!.run();
            }, menu.duplicate.disabled)}
          {menu.remove &&
            item(confirm ? "再点一次确认删除" : menu.remove.label, () => {
              if (!confirm) setConfirm(true);
              else {
                setOpen(false);
                menu.remove!.run();
              }
            }, menu.remove.disabled, true)}
        </div>
      )}
    </div>
  );
}
