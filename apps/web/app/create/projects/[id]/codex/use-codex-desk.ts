"use client";

/**
 * 「人物与场景」这一页能做的事(ADR-098),电脑版和手机版共用:换图、出图、AI 写提示词、AI 扩写简介。
 * 要带版本号的操作都从自动保存的队里走(entity-draft.ts 的 run / flush):先把改过的字存上再做,不会互相覆盖。
 * AI 写的时候关掉弹层、换一个人物都接着写,写好了提示一声,不想要可以撤销。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import { creatorProjectsQueryRoot, useCreatorCodexCopy, useCreatorCodexDelete, useCreatorCodexGenerate, useCreatorCodexSetSlot } from "@actiwave/api/react";
import { PROFILE_EXPAND_SKILL_OF_TYPE, type CodexEntityInfo, type CodexGenerateInput } from "@actiwave/api";
import { codexImageSlot, ENTITY_FACT_FIELDS, entityFactsLine, type CodexImagePrompt } from "@actiwave/dsl";
import type { EntityDraft } from "@/lib/entity-draft";
import { genField, serverOfEntity, textField } from "@/lib/entity-fields";
import { imageAt } from "@/lib/entity-look";
import { useEntityDrafts } from "./use-entity-drafts";

export interface Notice {
  text: string;
  error?: boolean;
  undo?: () => void;
}
export interface ImageChoice {
  assetId: string;
  variant?: string | null;
}
type GenOptions = Pick<CodexGenerateInput, "modelKey" | "count" | "poolTypeId">;

export interface CodexDesk {
  projectId: string;
  entities: readonly CodexEntityInfo[];
  draftOf: (e: CodexEntityInfo) => EntityDraft;
  notice: Notice | null;
  say: (notice: Notice | null) => void;
  /** 换上一张(null = 不用图),当场生效;给了 done 就提示一声,可以撤销 */
  putImage: (e: CodexEntityInfo, slot: string, image: ImageChoice | null, done?: string) => Promise<void>;
  /** 出图:先存好改动再受理。true = 已经开始出了 */
  generate: (items: CodexGenerateInput["items"], options?: GenOptions) => Promise<boolean>;
  generating: boolean;
  /** AI 写提示词:正在写哪几格 */
  isWriting: (e: CodexEntityInfo, slot: string) => boolean;
  writePrompt: (e: CodexEntityInfo, slot: string, mode: "write" | "polish") => void;
  stopWriting: (e: CodexEntityInfo, slot: string) => void;
  /** AI 扩写简介:正在写时是已经写出来的那一段,没在写是 undefined */
  expanding: (e: CodexEntityInfo) => string | undefined;
  expand: (e: CodexEntityInfo) => void;
  stopExpanding: (e: CodexEntityInfo) => void;
  copy: (e: CodexEntityInfo) => Promise<string | null>;
  remove: (e: CodexEntityInfo) => Promise<boolean>;
}

const reason = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);
const NOTICE_MS = 9_000;

export function useCodexDesk(projectId: string, entities: readonly CodexEntityInfo[]): CodexDesk {
  const qc = useQueryClient();
  const { draftOf, drop } = useEntityDrafts(projectId, entities);
  const { mutateAsync: setSlot } = useCreatorCodexSetSlot();
  const { mutateAsync: submit, isPending: generating } = useCreatorCodexGenerate(projectId);
  const { mutateAsync: copyOne } = useCreatorCodexCopy();
  const { mutateAsync: removeOne } = useCreatorCodexDelete();
  const [notice, say] = useState<Notice | null>(null);
  const latest = useRef(entities);
  latest.current = entities;

  useEffect(() => {
    if (!notice || notice.error) return;
    const t = setTimeout(() => say(null), NOTICE_MS);
    return () => clearTimeout(t);
  }, [notice]);

  const putImage = useCallback(
    async (e: CodexEntityInfo, slot: string, image: ImageChoice | null, done?: string) => {
      const before = imageAt(latest.current.find((x) => x.slug === e.slug) ?? e, slot);
      const put = (to: ImageChoice | null) =>
        draftOf(e).run(async (baseRevision) => serverOfEntity(await setSlot({ id: projectId, slug: e.slug, baseRevision, slot, assetId: to?.assetId ?? null, ...(to?.variant ? { variant: to.variant } : {}) })));
      try {
        await put(image);
        if (done) say({ text: done, undo: () => void put(before).then(() => say({ text: "换回来了" }), (err) => say({ text: `没换回来：${reason(err, "请重试")}`, error: true })) });
      } catch (err) {
        say({ text: `图没换成：${reason(err, "请重试")}`, error: true });
      }
    },
    [draftOf, projectId, setSlot],
  );

  const generate = useCallback(
    async (items: CodexGenerateInput["items"], options: GenOptions = {}) => {
      try {
        const slugs = new Set(items.map((i) => i.entity));
        const saved = await Promise.all(latest.current.filter((e) => slugs.has(e.slug)).map((e) => draftOf(e).flush()));
        if (saved.includes(false)) {
          say({ text: "改动还没存上，存好了再出图", error: true });
          return false;
        }
        const res = await submit({ idempotencyKey: crypto.randomUUID(), items, ...options });
        if (res.status !== "accepted") return false;
        const [skip] = res.skipped;
        if (skip) say({ text: res.skipped.length === items.length ? `没有出：${skip.reason}` : `有 ${res.skipped.length} 张没有出：${skip.reason}`, error: true });
        return res.skipped.length < items.length;
      } catch (err) {
        say({ text: `没有开始出图：${reason(err, "请重试")}`, error: true });
        return false;
      }
    },
    [draftOf, submit],
  );

  // ---------- AI 写提示词 ----------
  const [writes, setWrites] = useState<ReadonlyMap<string, string>>(new Map());
  const liveWrites = useRef(new Map<string, string>());
  const writeKey = (e: CodexEntityInfo, slot: string) => `${e.slug}/${slot}`;
  const setWrite = (key: string, id: string | null) => {
    if (id) liveWrites.current.set(key, id);
    else liveWrites.current.delete(key);
    setWrites(new Map(liveWrites.current));
  };

  const writePrompt = useCallback(
    (e: CodexEntityInfo, slot: string, mode: "write" | "polish") => {
      const key = writeKey(e, slot);
      if (liveWrites.current.has(key)) return;
      const writeId = crypto.randomUUID();
      setWrite(key, writeId);
      const mine = () => liveWrites.current.get(key) === writeId;
      const draft = draftOf(e);
      const field = genField(slot, "prompt");
      void (async () => {
        try {
          if (!(await draft.flush())) return void say({ text: "改动还没存上，存好了再让 AI 写", error: true });
          if (!mine()) return;
          const before = draft.value(field) as CodexImagePrompt | null;
          const res = await api.creatorCodexPromptWrite(projectId, e.slug, { writeId, slot, mode });
          if (res.status === "cancelled") return;
          await qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId, "codex"] });
          const name = `${e.name}的${codexImageSlot(e.type, slot)?.label ?? "图"}`;
          if (res.status === "conflict") say({ text: "AI 写好的时候，这段提示词刚在别处改过，没有替换；要用 AI 的就再点一次", error: true });
          else say({ text: `${name}的提示词写好了`, undo: () => draft.set(field, before) });
        } catch (err) {
          say({ text: `AI 没写成：${reason(err, "请重试")}`, error: true });
        } finally {
          if (mine()) setWrite(key, null);
        }
      })();
    },
    [draftOf, projectId, qc],
  );
  const stopWriting = useCallback(
    (e: CodexEntityInfo, slot: string) => {
      const key = writeKey(e, slot);
      const id = liveWrites.current.get(key);
      if (!id) return;
      setWrite(key, null);
      void api.creatorPromptWriteCancel(projectId, id).catch(() => undefined);
    },
    [projectId],
  );

  // ---------- AI 扩写简介:一个字一个字出来,写完才换上;出错、停下都还是原来那段 ----------
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(new Map());
  const streams = useRef(new Map<string, AbortController>());
  const expand = useCallback(
    (e: CodexEntityInfo) => {
      if (streams.current.has(e.slug)) return;
      const stop = new AbortController();
      streams.current.set(e.slug, stop);
      const draft = draftOf(e);
      const show = (text: string | null) =>
        setDrafts((m) => {
          const next = new Map(m);
          if (text === null) next.delete(e.slug);
          else next.set(e.slug, text);
          return next;
        });
      show("");
      void (async () => {
        const before = String(draft.value("profile") ?? "");
        const facts = entityFactsLine({ type: e.type, text: Object.fromEntries(ENTITY_FACT_FIELDS[e.type].map((f) => [f.key, String(draft.value(textField(f.key)) ?? "")])) });
        let text = "";
        try {
          const input = { name: String(draft.value("name")).trim() || e.name, profile: [facts, before].filter((v) => v.trim()).join("\n") };
          for await (const ev of api.runSkillStream(projectId, PROFILE_EXPAND_SKILL_OF_TYPE[e.type], input, stop.signal)) {
            if (ev.type === "error") throw new Error(ev.message);
            if (ev.type === "delta") show((text += ev.text));
          }
          if (stop.signal.aborted || !text.trim()) return;
          draft.set("profile", text.trim());
          say({ text: `${e.name}的简介写好了`, undo: () => draft.set("profile", before) });
        } catch (err) {
          if (!stop.signal.aborted) say({ text: `AI 没写成：${reason(err, "请重试")}`, error: true });
        } finally {
          streams.current.delete(e.slug);
          show(null);
        }
      })();
    },
    [draftOf, projectId],
  );
  const stopExpanding = useCallback((e: CodexEntityInfo) => streams.current.get(e.slug)?.abort(), []);

  const copy = useCallback(
    async (e: CodexEntityInfo) => {
      try {
        if (!(await draftOf(e).flush())) {
          say({ text: "改动还没存上，存好了再复制", error: true });
          return null;
        }
        const made = await copyOne({ id: projectId, slug: e.slug });
        say({ text: `复制好了，现在看到的是「${made.name}」` });
        return made.slug;
      } catch (err) {
        say({ text: `没复制成：${reason(err, "请重试")}`, error: true });
        return null;
      }
    },
    [copyOne, draftOf, projectId],
  );
  const remove = useCallback(
    async (e: CodexEntityInfo) => {
      try {
        await removeOne({ id: projectId, slug: e.slug });
        drop(e.slug);
        say({ text: `「${e.name}」删掉了，它的图还在资产库里` });
        return true;
      } catch (err) {
        say({ text: reason(err, "没删成，请重试"), error: true });
        return false;
      }
    },
    [drop, projectId, removeOne],
  );

  return useMemo(
    () => ({
      projectId, entities, draftOf, notice, say, putImage, generate, generating, writePrompt, stopWriting, expand, stopExpanding, copy, remove,
      isWriting: (e, slot) => writes.has(writeKey(e, slot)),
      expanding: (e) => drafts.get(e.slug),
    }),
    [projectId, entities, draftOf, notice, putImage, generate, generating, writePrompt, stopWriting, expand, stopExpanding, copy, remove, writes, drafts],
  );
}
