"use client";

/**
 * 写提示词的模型(整部作品一个,存在作品生成默认里):分镜的视频提示词、画面提示词和设定图的提示词共用。
 * 提示词编辑器的框下面放一行摘要(TextModelPill),点开选(TextModelChoice)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ProjectDetail, TextModelOption } from "@actiwave/api";
import { creatorProjectsQueryRoot, useCreatorTextModels } from "@actiwave/api/react";
import { textModelSummary, TextModelCards } from "@/components/gen-model-picker";
import { saveGenDefaults, withGenDefault } from "@/lib/gen-defaults";

export interface TextModelPick {
  /** 后台开放给创作者选的文本模型;undefined = 还没读到或读不到 */
  models: readonly TextModelOption[] | undefined;
  /** 作品选的写提示词模型(模型标识;不在列表里了算没选,已下线的照样列出,显示灰色) */
  workModelKey: string | undefined;
  /** 改作品选的写提示词模型;undefined = 跟后台默认 */
  choose: (modelKey: string | undefined) => void;
  choosing: boolean;
}

/** 读模型列表、作品选的是哪个,换了就存进作品生成默认 */
export function useTextModelPick(projectId: string, project: ProjectDetail | undefined, onError: (text: string) => void): TextModelPick {
  const qc = useQueryClient();
  const models = useCreatorTextModels().data?.items;
  const [choosing, setChoosing] = useState(false);
  const choose = useCallback(
    (modelKey: string | undefined) => {
      if (!project) return;
      setChoosing(true);
      saveGenDefaults(projectId, project, (now) => withGenDefault(now, "promptModelKey", modelKey))
        .then(() => qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId], exact: true }))
        .catch((err: unknown) => onError(err instanceof Error && err.message ? `写提示词的模型没换成：${err.message}` : "写提示词的模型没换成，请重试"))
        .finally(() => setChoosing(false));
    },
    [project, projectId, qc, onError],
  );
  const chosen = project?.genDefaults?.promptModelKey;
  return useMemo(() => ({ models, workModelKey: chosen && models?.some((m) => m.key === chosen) ? chosen : undefined, choose, choosing }), [models, chosen, choose, choosing]);
}

/** 一行:名字 · 每次大约多少点 */
export function textModelLine({ models, workModelKey }: TextModelPick): string {
  const current = (workModelKey ? models?.find((m) => m.key === workModelKey) : undefined) ?? models?.find((m) => m.isDefault);
  return !current ? "后台默认的模型" : textModelSummary(current);
}

export function TextModelChoice({ pick, locked }: { pick: TextModelPick; locked: boolean }) {
  const { models, workModelKey } = pick;
  return (
    <>
      {models === undefined ? (
        <p className="shc-gen-line">模型列表暂时读不到。</p>
      ) : (
        <>
          <TextModelCards name="shc-text-model" models={models} selected={workModelKey} disabled={locked || pick.choosing} onPick={pick.choose} />
          {models.length === 0 && <p className="shc-gen-line">后台还没有开放可选的模型，先用后台默认的。</p>}
        </>
      )}
      <p className="shc-gen-line">每次的价钱是按常见用量估的，没有实测。</p>
    </>
  );
}

/** 从一个按钮弹出的小层:下面放得下就往下开,否则往上;点外面、Esc 收起 */
function usePop() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<{ right: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!open) return;
    const measure = () => {
      const r = trigger.current?.getBoundingClientRect();
      if (!r) return;
      const below = window.innerHeight - r.bottom;
      const right = Math.max(8, window.innerWidth - r.right);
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
  return { open, setOpen, close, box, trigger, place } as const;
}

/** 「MiniMax-M4 · 约 5 点」:写提示词的模型摘要,点开选模型 */
export function TextModelPill({ pick, locked }: { pick: TextModelPick; locked: boolean }) {
  const { open, setOpen, close, box, trigger, place } = usePop();
  return (
    <div
      className="shc-gen"
      ref={box}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
    >
      <button ref={trigger} type="button" className="shc-gen-summary" aria-expanded={open} aria-haspopup="dialog" title="写提示词的模型" onClick={() => setOpen((o) => !o)}>
        {textModelLine(pick)}
      </button>
      {open && place && (
        <div className="shc-gen-pop" role="dialog" aria-label="写提示词的模型" data-shc-popover style={place}>
          <header className="shc-gen-head">
            <div>
              <h4>写提示词的模型</h4>
              <p>整部作品通用，节拍和图片的提示词都用它；按实际用量结算</p>
            </div>
          </header>
          <TextModelChoice pick={pick} locked={locked} />
          <footer className="shc-gen-foot">
            <button type="button" className="btn btn-primary btn-sm" onClick={close}>
              完成
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
