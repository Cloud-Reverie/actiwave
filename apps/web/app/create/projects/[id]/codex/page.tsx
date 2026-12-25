"use client";

/**
 * 人物与场景(/codex,ADR-098):文字在页面上直接改、自动保存;点图打开和分镜页一样的图片弹框。
 * 电脑版 codex-desktop.tsx,手机竖屏 codex-phone.tsx,状态和操作共用 use-codex-view.ts、use-codex-desk.ts。
 * 页头切到译文语言时(ADR-074),名字与资料原位改译文,图片与结构只读。
 */
import { Suspense } from "react";
import { useParams } from "next/navigation";
import type { CodexEntityInfo, ProjectDetail } from "@actiwave/api";
import { useCreatorCodex, useCreatorProject } from "@actiwave/api/react";
import { codexImageSlot } from "@actiwave/dsl";
import { EditLangSwitch, useEditLang } from "@/components/edit-language";
import { useTextModelPick } from "@/components/editor-modal/text-model";
import { Loading } from "@/components/loading";
import { usePhoneHistory } from "@/components/phone/kit";
import { useFormFactor } from "@/lib/form-factor";
import { useTranslationDesk } from "@/lib/translation-desk";
import { AssetPickerOverlay } from "./asset-picker";
import { CodexDesktop } from "./codex-desktop";
import { CodexPhone } from "./codex-phone";
import { CreateEntity } from "./create-entity";
import { EntityImageModal } from "./entity-image";
import { LookBatch } from "./look-batch";
import { useCodexView } from "./use-codex-view";

export default function CodexPage() {
  return (
    <Suspense fallback={<Loading />}>
      <CodexContent />
    </Suspense>
  );
}

const NONE: CodexEntityInfo[] = [];

function CodexContent() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";
  const codex = useCreatorCodex(id);
  const { data: project } = useCreatorProject(id);
  if (codex.isLoading) return <Loading />;
  if (!codex.data)
    return (
      <div className="list-state" role="alert">
        <h1>人物与场景暂时读不出来</h1>
        <p>{codex.error?.message ?? "作品不存在，或者你不能打开它。"}</p>
        <button type="button" className="btn btn-secondary" onClick={() => void codex.refetch()}>
          重试
        </button>
      </div>
    );
  return <Codex id={id} entities={codex.data.entities ?? NONE} project={project} />;
}

function Codex({ id, entities, project }: { id: string; entities: CodexEntityInfo[]; project: ProjectDetail | undefined }) {
  const editLang = useEditLang(id, project?.languages);
  const translation = useTranslationDesk(id, editLang.lang);
  const phone = useFormFactor() === "phone";
  const back = usePhoneHistory(phone);
  const view = useCodexView(id, entities, editLang.lang ? translation : null, editLang.source, phone ? back : null);
  const { desk, selected, image, dialog } = view;
  const textModel = useTextModelPick(id, project, (text) => desk.say({ text, error: true }));
  const { notice } = desk;
  // 弹框和确认框开着时,提示写在它们自己的底栏里;手机版的提示条在它自己那一层里
  const toast = notice && !phone && !image && dialog?.kind !== "batch";

  return (
    <>
      {phone ? back && <CodexPhone view={view} back={back} title={project?.title} textModel={textModel} editLang={editLang} /> : <CodexDesktop view={view} editSwitch={<EditLangSwitch edit={editLang} />} />}
      {!phone && selected && image && (
        <div className="cast-page modal-host">
          <EntityImageModal
            desk={desk}
            entity={selected}
            slot={image}
            images={view.images}
            textModel={textModel}
            onSlot={view.stepImage}
            onLibrary={() => view.pickOwn(image)}
            onUpload={() => view.upload(image)}
            onClose={view.closeImage}
          />
        </div>
      )}
      {toast && (
        <div className={`cast-toast${notice.error ? " bad" : ""}`} role={notice.error ? "alert" : "status"}>
          <span>{notice.text}</span>
          {notice.undo && (
            <button type="button" onClick={notice.undo}>
              撤销
            </button>
          )}
          <button type="button" aria-label="关闭提示" onClick={() => desk.say(null)}>
            ✕
          </button>
        </div>
      )}
      {view.uploader.fileInput}
      {dialog?.kind === "create" && (
        <CreateEntity
          projectId={id}
          type={view.type}
          onClose={view.closeDialog}
          onCreated={(type, slug) => {
            view.closeDialog();
            view.setQuery("");
            view.setMode("detail");
            view.go(type, slug);
          }}
        />
      )}
      {dialog?.kind === "batch" && <LookBatch desk={desk} people={view.faceless} onClose={view.closeDialog} />}
      {dialog?.kind === "library" && selected && (
        <AssetPickerOverlay
          projectId={id}
          title={`给${selected.name}选${codexImageSlot(selected.type, dialog.slot)?.label ?? "图"}`}
          hint="点一张就用它，原来那张还在资产库里。也可以把图片直接拖进来上传。"
          onClose={view.closeDialog}
          onPick={(file) => {
            view.closeDialog();
            void desk.putImage(selected, dialog.slot, file, `${selected.name}的${codexImageSlot(selected.type, dialog.slot)?.label ?? "图"}换成了「${file.name}」`);
          }}
        />
      )}
    </>
  );
}
