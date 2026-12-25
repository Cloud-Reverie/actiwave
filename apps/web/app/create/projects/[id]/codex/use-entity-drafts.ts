"use client";

/**
 * 这一页上每个设定条目的自动保存(lib/entity-draft.ts):在页面这一层放着,换一个人物、关掉弹层都接着存。
 * 离开页面时把没存的一起存掉;真的存不上(断网、两边都改过、名字空着)才拦一下。
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, api } from "@actiwave/api/client";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexUpdate } from "@actiwave/api/react";
import { EntityDraft, type DraftServer } from "@/lib/entity-draft";
import { fieldProblem, patchOf, sameField, serverOfEntity, serverOfImages } from "@/lib/entity-fields";
import { useUnsavedChanges } from "@/lib/unsaved-changes";

const isStale = (err: unknown) => err instanceof ApiError && err.status === 409;
/** 断网、服务器忙:过一会儿自己再试;别的错误再试也一样 */
const canRetry = (err: unknown) => !(err instanceof ApiError) || err.status === 0 || err.status === 429 || err.status >= 500;

export function useEntityDrafts(projectId: string, entities: readonly CodexEntityInfo[]) {
  const { mutateAsync: update } = useCreatorCodexUpdate();
  const drafts = useRef(new Map<string, EntityDraft>());
  const [stuck, setStuck] = useState(false);

  const draftOf = useCallback(
    (entity: CodexEntityInfo): EntityDraft => {
      const { slug, type } = entity;
      const known = drafts.current.get(slug);
      if (known) return known;
      const draft = new EntityDraft(serverOfEntity(entity), {
        save: async (revision, changed, value) => {
          const patch = patchOf(type, changed, value);
          // 出图设置不在返回的条目里:存上的就是刚交上去的
          const gen = Object.fromEntries(changed.filter((f) => f.startsWith("gen/")).map((f) => [f, value(f)]));
          const next = serverOfEntity(await update({ id: projectId, slug, baseRevision: revision, ...patch }));
          return { revision: next.revision, fields: { ...next.fields, ...gen } };
        },
        reload: async (): Promise<DraftServer | null> => {
          const [list, images] = await Promise.all([api.creatorCodexList(projectId), api.creatorCodexImages(projectId, slug).catch(() => null)]);
          const fresh = list.entities.find((e) => e.slug === slug);
          if (!fresh) return null;
          const next = serverOfEntity(fresh);
          return images && images.revision === next.revision ? { ...next, fields: { ...next.fields, ...serverOfImages(type, images).fields } } : next;
        },
        same: sameField,
        invalid: fieldProblem,
        isStale,
        canRetry,
      });
      draft.subscribe(() => setStuck([...drafts.current.values()].some(isStuck)));
      drafts.current.set(slug, draft);
      return draft;
    },
    [projectId, update],
  );

  // 列表刷新了(图出好自动用上、小秘书改过、别的标签页改过):换上新的一份,正在改的字段留着
  useEffect(() => {
    for (const e of entities) drafts.current.get(e.slug)?.sync(serverOfEntity(e));
  }, [entities]);

  useUnsavedChanges(stuck);
  useEffect(() => {
    const all = drafts.current;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (![...all.values()].some((d) => d.dirty)) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      for (const d of all.values()) if (d.dirty) void d.flush();
    };
  }, []);

  /** 条目删掉以后不再存它 */
  const drop = useCallback((slug: string) => void drafts.current.delete(slug), []);
  return { draftOf, drop };
}

/** 自己存不上了:出错,或者剩下的都要创作者来定(两边都改过、名字空着) */
const isStuck = (d: EntityDraft) => d.dirty && (d.status === "failed" || d.status === "saved");

/** 跟着这一份重新渲染 */
export function useDraft(draft: EntityDraft): EntityDraft {
  useSyncExternalStore(draft.subscribe, draft.version, () => 0);
  return draft;
}
