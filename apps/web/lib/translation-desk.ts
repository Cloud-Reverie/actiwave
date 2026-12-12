"use client";
/**
 * 一种语言的译文工作台(ADR-074):翻译页与就地编辑(分镜工作台、人物与场景,第 6 期)共用。
 * 读这种语言的全部条目,存译文(先在本地改好这几行,停手几秒后整页对一遍)、单条 AI 重译、
 * 按句生成配音、试听,生成好的配音自动收进作品。lang 为 null 时什么都不读(看原文)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@actiwave/api/client";
import type { LocalizationEntry, LocalizationSaveResult, LocalizationUnitView, LocalizationView } from "@actiwave/api";
import { entityNames, localizationKey, useLocalization, viewResolver, type MentionInfo } from "./localization";

export interface DeskNotice {
  text: string;
  error?: boolean;
}

export interface TranslationDesk {
  lang: string;
  view: LocalizationView | undefined;
  isLoading: boolean;
  error: Error | null;
  unitOf: ReadonlyMap<string, LocalizationUnitView>;
  mentions: MentionInfo;
  busy: boolean;
  aiKeys: ReadonlySet<string>;
  voiceKeys: ReadonlySet<string>;
  voicing: boolean;
  notice: DeskNotice | null;
  setNotice: (notice: DeskNotice | null) => void;
  save: (entries: LocalizationEntry[]) => Promise<boolean>;
  retranslate: (key: string) => Promise<void>;
  generateVoices: (keys: string[]) => Promise<void>;
  voiceOne: (key: string) => void;
  play: (url: string) => void;
  refresh: () => Promise<void>;
}

const NO_MENTIONS: MentionInfo = { resolve: () => undefined, names: new Map() };

export function useTranslationDesk(id: string, lang: string | null): TranslationDesk {
  const qc = useQueryClient();
  const current = lang ?? "";
  const key = useMemo(() => localizationKey(id, current), [id, current]);
  const { data: view, error, isLoading } = useLocalization(id, current, Boolean(lang));
  const [busy, setBusy] = useState(false);
  const [aiKeys, setAiKeys] = useState<Set<string>>(new Set());
  const [voiceKeys, setVoiceKeys] = useState<Set<string>>(new Set());
  const [voicing, setVoicing] = useState(false);
  const [notice, setNotice] = useState<DeskNotice | null>(null);

  const refresh = useCallback(async () => {
    await qc.invalidateQueries({ queryKey: key });
  }, [qc, key]);
  // 存完先在本地改好这几行(整页重取要重算全部条目和素材,慢),停手几秒后再整页对一遍
  const settle = useRef<number | undefined>(undefined);
  const refreshSoon = useCallback(() => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => void refresh(), 4000);
  }, [refresh]);
  useEffect(() => () => window.clearTimeout(settle.current), []);

  const patchLocal = useCallback(
    (entries: LocalizationEntry[], result: LocalizationSaveResult) => {
      qc.setQueryData<LocalizationView>(key, (old) => {
        if (!old) return old;
        const byKey = new Map(entries.map((e) => [e.key, e]));
        return {
          ...old,
          counts: result.counts,
          units: old.units.map((u) => {
            const e = byKey.get(u.key);
            if (!e) return u;
            const issues = result.issues.filter((i) => i.key === u.key).map(({ code, message }) => ({ code, message }));
            if (!e.value) return { ...u, value: null, status: "missing" as const, origin: undefined, reviewed: undefined, was: undefined, from: undefined, issues: undefined };
            const source = e.source ?? u.source;
            const origin = e.origin ?? "human";
            return {
              ...u,
              value: e.value,
              status: source === u.source ? ("done" as const) : ("stale" as const),
              was: source === u.source ? undefined : source,
              origin,
              reviewed: e.reviewed ?? origin === "human",
              from: undefined,
              issues: issues.length ? issues : undefined,
            };
          }),
          orphans: old.orphans.filter((o) => !byKey.has(o.key) || byKey.get(o.key)!.value),
        };
      });
    },
    [qc, key],
  );

  const save = useCallback(
    async (entries: LocalizationEntry[]): Promise<boolean> => {
      if (!lang) return false;
      setBusy(true);
      try {
        for (let i = 0; i < entries.length; i += 2000) {
          const chunk = entries.slice(i, i + 2000);
          const r = await api.creatorSaveLocalizations(id, lang, { entries: chunk });
          patchLocal(chunk, r);
        }
        refreshSoon();
        return true;
      } catch (err) {
        setNotice({ text: (err as Error).message || "没存上，刷新后再试", error: true });
        return false;
      } finally {
        setBusy(false);
      }
    },
    [id, lang, patchLocal, refreshSoon],
  );

  const retranslate = useCallback(
    async (unitKey: string) => {
      if (!lang) return;
      setAiKeys((s) => new Set(s).add(unitKey));
      try {
        const r = await api.creatorAiTranslate(id, lang, { keys: [unitKey] });
        if (r.translated === 0) setNotice({ text: "AI 这次没译出这一条，再试一次", error: true });
        await refresh();
      } catch (err) {
        setNotice({ text: (err as Error).message || "AI 翻译失败", error: true });
      } finally {
        setAiKeys((s) => {
          const next = new Set(s);
          next.delete(unitKey);
          return next;
        });
      }
    },
    [id, lang, refresh],
  );

  // ---------- 配音(第 4 期) ----------
  const player = useRef<HTMLAudioElement | null>(null);
  const play = useCallback((url: string) => {
    player.current ??= new Audio();
    player.current.src = url;
    void player.current.play().catch(() => setNotice({ text: "播放不了这句配音", error: true }));
  }, []);
  const generateVoices = useCallback(
    async (keys: string[]) => {
      if (!lang || !keys.length) return;
      setVoicing(true);
      setVoiceKeys((s) => new Set([...s, ...keys]));
      let accepted = 0;
      try {
        for (let i = 0; i < keys.length; i += 100) {
          const r = await api.creatorGenerateTranslationVoices(id, lang, keys.slice(i, i + 100));
          accepted += r.accepted.length;
          const byKey = new Map(r.accepted.map((a) => [a.key, a.assetId]));
          qc.setQueryData<LocalizationView>(key, (old) =>
            old && {
              ...old,
              units: old.units.map((u) => (byKey.has(u.key) ? { ...u, voice: { assetId: byKey.get(u.key)!, status: "pending" as const, matches: true, url: null } } : u)),
            },
          );
        }
        if (keys.length > 1) setNotice({ text: `已开始生成 ${accepted} 句配音，好了会自动出现在每句旁边。` });
      } catch (err) {
        setNotice({ text: `${accepted ? `${accepted} 句已开始生成；` : ""}${(err as Error).message || "配音任务没受理"}`, error: true });
      } finally {
        setVoicing(false);
        setVoiceKeys((s) => {
          const next = new Set(s);
          for (const k of keys) next.delete(k);
          return next;
        });
        void refresh();
      }
    },
    [id, lang, qc, key, refresh],
  );
  const voiceOne = useCallback((unitKey: string) => void generateVoices([unitKey]), [generateVoices]);

  // 生成好的配音收进作品(离开页面再回来也能补上);收完重取一遍
  const settling = useRef(false);
  const unsettled = view?.unsettled ?? 0;
  useEffect(() => {
    if (!lang || !unsettled || settling.current) return;
    settling.current = true;
    void api
      .creatorSettleTranslationVoices(id, lang)
      .then(() => refresh())
      .catch(() => undefined)
      .finally(() => {
        settling.current = false;
      });
  }, [unsettled, id, lang, refresh]);

  const mentions = useMemo<MentionInfo>(() => (view ? { resolve: viewResolver(view), names: entityNames(view) } : NO_MENTIONS), [view]);
  const unitOf = useMemo(() => new Map((view?.units ?? []).map((u) => [u.key, u])), [view]);

  return {
    lang: current,
    view: lang ? view : undefined,
    isLoading: Boolean(lang) && isLoading,
    error: (error as Error | null) ?? null,
    unitOf,
    mentions,
    busy,
    aiKeys,
    voiceKeys,
    voicing,
    notice,
    setNotice,
    save,
    retranslate,
    generateVoices,
    voiceOne,
    play,
    refresh,
  };
}
