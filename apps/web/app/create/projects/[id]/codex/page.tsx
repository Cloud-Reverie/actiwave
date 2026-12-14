"use client";

/**
 * 人物与场景(/codex,画布栈第二层,与剧情分支平级;ADR-071 起只有档案视图)。
 * 设定集画布已下线:体量一大画布就挤,关系改由详情面板的「出场 / 常同场」从分镜引用自动派生。
 * 旧链接里的 ?view=canvas 不再区分,一律显示档案视图。
 * 实体卡是独立资源(逐行 CRUD):SideSheet 编辑,提交即 PATCH。
 */
import { useCreatorCodex, useCreatorCodexCreate, useCreatorCodexUpdate, useCreatorProject } from "@actiwave/api/react";
import { useParams } from "next/navigation";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import { Loading } from "@/components/loading";
import { SideSheet } from "@/components/side-sheet";
import { CodexLibrary } from "./codex-library";
import { EntityControls } from "./entity-controls";
import { confirmDiscardChanges } from "@/lib/unsaved-changes";
import { EditLangSwitch, useEditLang } from "@/components/edit-language";
import { useTranslationDesk } from "@/lib/translation-desk";

export default function CodexPage() {
  return (
    <Suspense fallback={<Loading />}>
      <CodexContent />
    </Suspense>
  );
}

function CodexContent() {
  const formDirty = useRef(false);
  const onDirtyChange = useCallback((dirty: boolean) => {
    formDirty.current = dirty;
  }, []);
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const { data, isLoading, isError } = useCreatorCodex(id);
  // 就地编辑(ADR-074 第 6 期):页头切到译文语言时,名字与资料原位改译文、图片与结构只读
  const { data: project } = useCreatorProject(id);
  const editLang = useEditLang(id, project?.languages);
  const desk = useTranslationDesk(id, editLang.lang);
  const createEntity = useCreatorCodexCreate();
  const updateEntity = useCreatorCodexUpdate();
  const entities = useMemo(() => data?.entities ?? [], [data]);

  const [sidePanel, setSidePanel] = useState<"edit" | "create" | null>(null);
  const [editSlug, setEditSlug] = useState<string | null>(null);
  const [focusSlot, setFocusSlot] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);

  const openEdit = useCallback((slug: string, slot?: string) => {
    setEditSlug(slug);
    setFocusSlot(slot ?? null);
    setPanelError(null);
    setSidePanel("edit");
  }, []);
  const openCreate = useCallback(() => {
    setEditSlug(null);
    setPanelError(null);
    setSidePanel("create");
  }, []);

  const editingEntity = useMemo(
    () => entities.find((e) => e.slug === editSlug) ?? null,
    [entities, editSlug],
  );

  if (!id) return <p className="form-error">缺少作品 id</p>;
  if (isLoading) return <Loading />;
  if (isError)
    return (
      <main className="admin-content">
        <p className="form-error">设定集加载失败，请返回重试</p>
      </main>
    );

  return (
    <div className="graph-page codex-library-page">
      <CodexLibrary
        id={id}
        entities={entities}
        onEdit={openEdit}
        onCreate={openCreate}
        editSwitch={<EditLangSwitch edit={editLang} blocked={sidePanel !== null ? "先关掉编辑面板，再切到译文" : null} />}
        translation={editLang.lang ? desk : null}
        sourceLang={editLang.source}
      />
      <SideSheet
        guardChanges={false}
        open={sidePanel !== null}
        title={sidePanel === "create" ? "添加设定" : "编辑设定"}
        onClose={async () => {
          if (await confirmDiscardChanges(formDirty.current)) setSidePanel(null);
        }}
        width={480}
      >
        {sidePanel === "create" && (
          <EntityControls
            onDirtyChange={onDirtyChange}
            projectId={id}
            allowType
            busy={createEntity.isPending}
            error={panelError}
            onSubmit={async (input) => {
              try {
                await createEntity.mutateAsync({ id, ...input });
                setSidePanel(null);
              } catch (err) {
                setPanelError(err instanceof Error ? err.message : "创建失败，请重试");
              }
            }}
          />
        )}
        {sidePanel === "edit" && editingEntity && (
          <EntityControls
            key={editingEntity.slug}
            onDirtyChange={onDirtyChange}
            projectId={id}
            initial={editingEntity}
            focusSlot={focusSlot}
            busy={updateEntity.isPending}
            error={panelError}
            onSubmit={async (input) => {
              try {
                await updateEntity.mutateAsync({
                  id,
                  slug: editingEntity.slug,
                  baseRevision: input.baseRevision ?? editingEntity.revision,
                  name: input.name,
                  profile: input.profile,
                  ...(input.visualPrompt !== undefined ? { visualPrompt: input.visualPrompt } : {}),
                  ...(input.player !== undefined ? { player: input.player } : {}),
                  ...(input.text !== undefined ? { text: input.text } : {}),
                });
                setSidePanel(null);
              } catch (err) {
                setPanelError(err instanceof Error ? err.message : "保存失败，请重试");
              }
            }}
          />
        )}
      </SideSheet>
    </div>
  );
}
