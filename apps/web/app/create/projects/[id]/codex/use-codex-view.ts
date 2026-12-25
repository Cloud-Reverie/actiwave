"use client";

/**
 * 「人物与场景」页面的状态(ADR-098),电脑版和手机版共用一份:看哪一类、哪一条、打开着哪张图、在搜什么。
 * 网址记着位置:?type= 哪一类、?entity= 哪一条、?image= 打开着哪一格的图。打开图加一条历史,弹框里 ← → 只替换,所以后退一次就关上。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { AssetFile, CodexEntityInfo, CodexImages } from "@actiwave/api";
import { creatorProjectsQueryRoot, useCreatorCodexAppearances, useCreatorCodexImages } from "@actiwave/api/react";
import { codexImageSlot, l10nKey, mainCodexSlot } from "@actiwave/dsl";
import { IMAGE_ACCEPT, useAssetUploader } from "@/components/asset-upload";
import type { MenuItem } from "@/components/editor-modal/shell";
import type { PhoneHistory } from "@/components/phone/history";
import { useAssistantFocus } from "@/lib/assistant-focus";
import { appearancesOf } from "@/lib/codex-relations";
import { serverOfImages } from "@/lib/entity-fields";
import { ENTITY_TYPES, hasLook, isSlotDrawing, type EntityType } from "@/lib/entity-look";
import { langName, shownText } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
import { useCodexDesk, type CodexDesk } from "./use-codex-desk";

export interface CodexView {
  desk: CodexDesk;
  type: EntityType;
  /** 这一类里搜到的 */
  items: CodexEntityInfo[];
  selected: CodexEntityInfo | undefined;
  /** 选中这一条的各张图(出图设置、各轮候选、用在哪里) */
  images: CodexImages | undefined;
  /** 改译文时的译文工作台;看原文时为 null */
  translation: TranslationDesk | null;
  /** 图不能改的原因 */
  locked: string | null;
  /** 还没定长相、也没在出的人物 */
  faceless: CodexEntityInfo[];
  query: string;
  setQuery: (q: string) => void;
  mode: "detail" | "cards";
  setMode: (m: "detail" | "cards") => void;
  hrefOf: (type: EntityType, slug?: string) => string;
  /** 打开着的那一格图 */
  image: string | null;
  openImage: (slot: string) => void;
  closeImage: () => void;
  /** 弹框里换一格 */
  stepImage: (slot: string) => void;
  /** 从资产库选、直接上传一张,用在这一格 */
  pickOwn: (slot: string) => void;
  upload: (slot: string) => void;
  menuOf: (e: CodexEntityInfo) => MenuItem[];
  create: () => void;
  startBatch: () => void;
  /** 开着的对话框 */
  dialog: { kind: "create" } | { kind: "batch" } | { kind: "library"; slot: string } | null;
  closeDialog: () => void;
  go: (type: EntityType, slug?: string) => void;
  uploader: ReturnType<typeof useAssetUploader>;
}

/** phone = 手机版的返回(components/phone/history.ts):点人物只替换网址,打开图才进一层 */
export function useCodexView(projectId: string, entities: CodexEntityInfo[], translation: TranslationDesk | null, sourceLang: string, phone: PhoneHistory | null): CodexView {
  const search = useSearchParams();
  const pathname = usePathname();
  const qc = useQueryClient();
  const desk = useCodexDesk(projectId, entities);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<CodexView["mode"]>("detail");
  const [dialog, setDialog] = useState<CodexView["dialog"]>(null);

  const wanted = search.get("type") as EntityType | null;
  const slug = search.get("entity");
  // 别处的链接可以只写是哪一条
  const type: EntityType = wanted && ENTITY_TYPES.includes(wanted) ? wanted : (entities.find((e) => e.slug === slug)?.type ?? "character");
  const items = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const names = (e: CodexEntityInfo) => [e.name, translation ? shownText(translation.unitOf.get(l10nKey.entity(e.slug, "name")), e.name).text : ""];
    return entities.filter((e) => e.type === type && (!q || names(e).some((n) => n.toLocaleLowerCase().includes(q))));
  }, [entities, type, query, translation]);
  const selected = items.find((e) => e.slug === slug) ?? items[0];
  const slot = search.get("image");
  const locked = translation ? `图片切回${langName(sourceLang)}再改` : null;
  const image = selected && slot && !locked && codexImageSlot(selected.type, slot) ? slot : null;

  const hrefOf = useCallback((t: EntityType, s?: string) => `/create/projects/${projectId}/codex?${new URLSearchParams({ type: t, ...(s ? { entity: s } : {}) })}`, [projectId]);
  const go = useCallback((t: EntityType, s?: string) => (phone ? phone.replace(hrefOf(t, s)) : window.history.pushState(null, "", hrefOf(t, s))), [hrefOf, phone]);

  // ---------- 图片弹框 ----------
  const pushed = useRef(false);
  const imageHref = (s: string | null) => {
    const q = new URLSearchParams({ type, ...(selected ? { entity: selected.slug } : {}), ...(s ? { image: s } : {}) });
    return `${pathname}?${q}`;
  };
  const openImage = (s: string) => {
    if (phone) return phone.push(imageHref(s));
    pushed.current = true;
    window.history.pushState(null, "", imageHref(s));
  };
  const stepImage = (s: string) => (phone ? phone.replace(imageHref(s)) : window.history.replaceState(null, "", imageHref(s)));
  const closeImage = () => {
    if (phone) return phone.up(imageHref(null));
    // 是在这一页点开的就退回去;带着网址直接进来的,前一条历史不是这一页
    if (pushed.current) window.history.back();
    else window.history.replaceState(null, "", imageHref(null));
    pushed.current = false;
  };
  useEffect(() => {
    if (!image) pushed.current = false;
  }, [image]);

  const images = useCreatorCodexImages(projectId, selected?.slug ?? "", selected !== undefined && !translation).data;
  const { draftOf } = desk;
  useEffect(() => {
    if (selected && images) draftOf(selected).sync(serverOfImages(selected.type, images));
  }, [selected, images, draftOf]);

  // ---------- 自己的图 ----------
  const target = useRef<{ entity: CodexEntityInfo; slot: string } | null>(null);
  const placeOwn = (e: CodexEntityInfo, s: string, file: AssetFile) => void desk.putImage(e, s, file, `${e.name}的${codexImageSlot(e.type, s)?.label ?? "图"}换成了「${file.name}」`);
  const uploader = useAssetUploader({
    projectId,
    accept: IMAGE_ACCEPT,
    multiple: false,
    onUploaded: ([file]) => {
      const at = target.current;
      if (file && at) placeOwn(at.entity, at.slot, file);
    },
  });
  const { say } = desk;
  useEffect(() => {
    if (uploader.error) say({ text: `没传上去：${uploader.error}`, error: true });
  }, [uploader.error, say]);
  const upload = (s: string) => {
    if (!selected) return;
    target.current = { entity: selected, slot: s };
    uploader.open();
  };

  // ---------- 复制、删除 ----------
  const appearances = useCreatorCodexAppearances(projectId).data;
  const menuOf = (e: CodexEntityInfo): MenuItem[] => {
    const used = appearancesOf(appearances, e.slug).total;
    return [
      { key: "copy", label: "复制一份", run: () => void desk.copy(e).then((made) => made && go(e.type, made)) },
      {
        key: "remove", label: "删除", danger: true, confirm: "再点一次确认删除",
        disabled: used > 0 ? `还在 ${used} 个分镜里，先从那里去掉` : null,
        run: () => void desk.remove(e).then((ok) => ok && (phone ? phone.replace(hrefOf(e.type)) : window.history.replaceState(null, "", hrefOf(e.type)))),
      },
    ];
  };

  // 有人定好长相了:侧栏的几比几、资产库跟着变
  const looks = entities.filter(hasLook).length;
  const seen = useRef(looks);
  useEffect(() => {
    if (seen.current === looks) return;
    seen.current = looks;
    void qc.invalidateQueries({ queryKey: [...creatorProjectsQueryRoot, projectId, "progress"] });
  }, [looks, projectId, qc]);

  // 小秘书的「当前」:详情里打开着的这一条,和正在改的译文语言
  useAssistantFocus({
    selected: mode === "detail" && selected ? [{ kind: "entity", id: selected.slug, label: selected.name }] : [],
    language: translation?.lang ?? null,
  });

  return {
    desk, type, items, selected, images, translation, locked, query, setQuery, mode, setMode, hrefOf, go, image, openImage, closeImage, stepImage, upload, uploader, menuOf, dialog,
    faceless: entities.filter((e) => e.type === "character" && !hasLook(e) && !isSlotDrawing(e, mainCodexSlot(e.type).slot)),
    pickOwn: (s) => setDialog({ kind: "library", slot: s }),
    create: () => setDialog({ kind: "create" }),
    startBatch: () => setDialog({ kind: "batch" }),
    closeDialog: () => setDialog(null),
  };
}
