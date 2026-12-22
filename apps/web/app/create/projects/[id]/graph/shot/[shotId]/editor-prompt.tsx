"use client";

/**
 * 提示词编辑器(分镜改版第 2B 期,方案「提示词：来源自动标出，AI 写可选模型」):节拍的视频提示词和 AI 图片节点的画面提示词共用。
 * - 来源不用选,标题旁的标签自动标出:跟随剧本(框里是现拼的预览,灰底)/ AI 写 / AI 写 · 剧本已改(黄,说出哪一类变了)/
 *   自己写 / AI 正在写…。在框里改一个字就是自己写;清空就回到跟随剧本;唯一要手动的是「恢复跟随剧本」。
 * - AI 按钮:跟随剧本时「AI 写」,AI 写的「重写」,自己写的「AI 润色」;写的时候框变淡、按钮变成「停止」;关掉弹层也继续写。
 *   左边是写提示词的模型摘要,点开选模型(整部作品一个,存在作品生成默认里)。
 * - 右下角是发出去的字数和模型上限,超出变红;@ 在发送时换成名字加外貌摘要,所以按换完的算。
 */
import { useEffect, useRef, useState } from "react";
import { PROMPT_TEXT_MAX, type GenPrompt } from "@actiwave/dsl";
import { PROMPT_SOURCE_LABELS, setOp, type OpTarget, type PromptSourceKind, type ResolvedPrompt } from "@actiwave/canvas-model";
import type { PromptWriteTarget } from "@actiwave/api";
import { textModelSummary, TextModelCards } from "@/components/gen-model-picker";
import { Section, TextBox, conflictOf, ConflictBox, targetKey, useEditorEnv, type EditorEnv } from "./editor-kit";

export interface PromptEditorProps {
  title: string;
  /** 存在哪:拍(videoprompt)或 AI 图片节点(prompt) */
  target: OpTarget;
  field: "videoprompt" | "prompt";
  writeTarget: PromptWriteTarget;
  value: GenPrompt | undefined;
  /** 发出去的那一段:写过的(@ 已展开)或现拼的;undefined = 拼不出来(节点没有归属) */
  resolved: ResolvedPrompt | undefined;
  /** AI 写的这一段读过的内容里,之后改过的几类 */
  stale: readonly PromptSourceKind[];
  /** 字数上限(模型的);undefined = 还不知道 */
  limit?: { max: number; model: string };
  /** 没有剧本可跟随时的说明(没有归属的 AI 图片节点) */
  noScript?: string;
}

export const promptValueText = (v: unknown): string => (v && typeof v === "object" && "text" in v ? String((v as { text: unknown }).text) : "（跟随剧本）");

/** 来源标签、改字和恢复、AI 按钮、字数:弹层和手机版共用 */
export function usePromptField(props: PromptEditorProps) {
  const env = useEditorEnv();
  const { value, resolved } = props;
  const writing = env.prompt.writes.stateOf(props.writeTarget);
  const locked = env.lockReason !== null;
  const follows = value === undefined;
  const conflict = conflictOf(env.conflicts, props.target, props.field);

  const tag = writing
    ? { cls: "prompt-busy", text: "AI 正在写…" }
    : follows
      ? { cls: "prompt-follow", text: "跟随剧本" }
      : value.src === "mine"
        ? { cls: "prompt-mine", text: "自己写" }
        : props.stale.length > 0
          ? { cls: "prompt-stale", text: `AI 写 · 剧本已改：${props.stale.map((k) => PROMPT_SOURCE_LABELS[k]).join("、")}` }
          : { cls: "prompt-ai", text: "AI 写" };

  const commit = (next: string): string | null => {
    // 跟随剧本时框里是现拼的预览:没改就不算;清空了还是跟随剧本
    if (follows && (next === (resolved?.text ?? "") || !next.trim())) return null;
    const v: GenPrompt | undefined = next.trim() ? { src: "mine", text: next, writtenAt: new Date().toISOString() } : undefined;
    return env.change((view) => [setOp(view, props.target, props.field, v)], `${targetKey(props.target)}/${props.field}`);
  };
  const restore = () => env.change((view) => [setOp(view, props.target, props.field, undefined)]);

  const mode = value?.src === "mine" ? "polish" : "write";
  const aiLabel = value?.src === "mine" ? "✦ AI 润色" : value?.src === "ai" ? "✦ 重写" : "✦ AI 写";
  const aiBlocked = locked ? env.lockReason : props.noScript && mode === "write" ? "没有剧本可以跟随：先在「归属」里选一拍，或者自己写几句再让 AI 润色" : null;

  const sent = resolved?.text ?? "";
  const over = props.limit !== undefined && sent.length > props.limit.max;
  const expanded = !follows && value.text.trim().length !== sent.length;

  return { writing, locked, follows, conflict, tag, commit, restore, mode, aiLabel, aiBlocked, sent, over, expanded } as const;
}

export function PromptEditor(props: PromptEditorProps) {
  const env = useEditorEnv();
  const { value, resolved } = props;
  const { writing, locked, follows, conflict, tag, commit, restore, mode, aiLabel, aiBlocked, sent, over, expanded } = usePromptField(props);

  return (
    <Section
      title={props.title}
      className="shc-prompt"
      aside={
        <span className="shc-prompt-tagrow">
          <span className={`shc-chip ${tag.cls}`}>{tag.text}</span>
          {!follows && !writing && !props.noScript && (
            <button type="button" className="shc-link-btn" disabled={locked} onClick={restore}>
              恢复跟随剧本
            </button>
          )}
        </span>
      }
    >
      <div className={`shc-prompt-box${follows ? " follow" : ""}${writing ? " writing" : ""}`}>
        <TextBox
          value={value === undefined ? (resolved?.text ?? "") : value.text}
          multiline
          rows={8}
          mention
          maxLength={PROMPT_TEXT_MAX}
          placeholder={follows && !resolved && props.noScript ? props.noScript : "清空就回到跟随剧本"}
          readOnly={Boolean(writing) || locked}
          ariaLabel={props.title}
          onCommit={commit}
        />
      </div>
      {resolved?.warnings.map((w) => (
        <p key={w} className="shc-issue warning">
          {w}
        </p>
      ))}
      {conflict && <ConflictBox conflict={conflict} label={props.title} format={promptValueText} />}
      <div className="shc-prompt-foot">
        <span className={`shc-prompt-count${over ? " over" : ""}`} title={expanded ? "按发出去的算：@ 换成了名字加外貌摘要" : undefined}>
          {sent.length}
          {props.limit ? ` / ${props.limit.max} 字` : " 字"}
          {over && `，超过 ${props.limit!.model} 的上限，先压缩一下`}
        </span>
        <span className="shc-foot-spacer" />
        <TextModelPill />
        {writing ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => env.prompt.writes.stop(props.writeTarget)}>
            停止
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary btn-sm shc-ai-btn"
            disabled={aiBlocked !== null}
            title={aiBlocked ?? undefined}
            onClick={() => env.prompt.writes.start(props.writeTarget, mode)}
          >
            {aiLabel}
          </button>
        )}
      </div>
    </Section>
  );
}

/** 写提示词的模型,一行:名字 · 每次大约多少点 */
export function textModelLine(env: EditorEnv): string {
  const { models, workModelKey } = env.prompt;
  const current = (workModelKey ? models?.find((m) => m.key === workModelKey) : undefined) ?? models?.find((m) => m.isDefault);
  return !current ? "后台默认的模型" : textModelSummary(current);
}

/** 选写提示词的模型(整部作品一个) */
export function TextModelChoice() {
  const env = useEditorEnv();
  const { models, workModelKey } = env.prompt;
  const locked = env.lockReason !== null || env.prompt.choosing;
  return (
    <>
      {models === undefined ? (
        <p className="shc-gen-line">模型列表暂时读不到。</p>
      ) : (
        <>
          <TextModelCards name="shc-text-model" models={models} selected={workModelKey} disabled={locked} onPick={env.prompt.choose} />
          {models.length === 0 && <p className="shc-gen-line">后台还没有开放可选的模型，先用后台默认的。</p>}
        </>
      )}
      <p className="shc-gen-line">每次的价钱是按常见用量估的，没有实测。</p>
    </>
  );
}

/** 「MiniMax-M4 · 约 ¥0.05」:写提示词的模型摘要,点开选模型 */
function TextModelPill() {
  const env = useEditorEnv();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<{ right: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const right = Math.max(8, window.innerWidth - r.right);
      // 下面放得下就往下开,否则往上
      setPlace(below >= 320 || below >= r.top ? { right, top: r.bottom + 6, maxHeight: Math.max(200, below - 16) } : { right, bottom: window.innerHeight - r.top + 6, maxHeight: Math.max(200, r.top - 16) });
    };
    measure();
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("resize", measure);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", measure);
    };
  }, [open]);

  const summary = textModelLine(env);

  return (
    <div
      className="shc-gen"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button ref={trigger} type="button" className="shc-gen-summary" aria-expanded={open} aria-haspopup="dialog" title="写提示词的模型" onClick={() => setOpen((o) => !o)}>
        {summary}
      </button>
      {open && place && (
        <div className="shc-gen-pop" role="dialog" aria-label="写提示词的模型" data-shc-popover style={place}>
          <header className="shc-gen-head">
            <div>
              <h4>写提示词的模型</h4>
              <p>整部作品通用，节拍和图片的提示词都用它；按实际用量结算</p>
            </div>
          </header>
          <TextModelChoice />
          <footer className="shc-gen-foot">
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>
              完成
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
