"use client";

/** 发布页的「更多设置」(ADR-094):不设也能发布的几项,默认收起;一项一行,先写现在是什么样,右边是能做的事 */
import { useId, useState, type ReactNode } from "react";
import Link from "next/link";
import type { ProjectDetail } from "@actiwave/api";
import { PlayerTitlePreview } from "@actiwave/runtime-react";
import { l10nKey } from "@actiwave/dsl";
import { BrandLogo } from "@/components/brand-logo";
import { IconArrowRight, IconChevronDown, IconDownload, IconGallery, IconImage, IconLanguage, IconRemix, IconTitle } from "@/components/icons";
import { Select } from "@/components/select";
import { Tabs } from "@/components/tabs";
import { EN, displayTranslation, langName, useLocalization } from "@/lib/localization";
import { ExportSection } from "./export-section";
import { ImagePicker, type PickImage } from "./image-picker";
import type { ProjectPatch } from "./page";

type Spoiler = ProjectDetail["gallery"]["spoiler"];

const SPOILERS: Array<{ value: Spoiler; label: string }> = [
  { value: "hidden", label: "只显示剪影和「？」" },
  { value: "names", label: "显示剪影和名称" },
  { value: "open", label: "画面和名称都公开" },
];

export function MoreSettings({
  id,
  project,
  images,
  onSave,
  onUploaded,
}: {
  id: string;
  project: ProjectDetail;
  images: readonly PickImage[];
  onSave: (patch: ProjectPatch) => Promise<boolean>;
  onUploaded: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState<"title" | "export" | null>(null);
  const panel = useId();
  const toggle = (key: "title" | "export") => setMore((v) => (v === key ? null : key));
  const base = `/create/projects/${id}`;
  const { gallery } = project;
  return (
    <section className={`publish-more${open ? " open" : ""}`}>
      <button type="button" className="publish-more-head" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((v) => !v)}>
        <span>
          <b>更多设置</b>
          {!open && <small>语言和翻译、标题图、播放器主题、剧情回廊、允许别人改编、导出应用</small>}
        </span>
        <IconChevronDown size={16} aria-hidden />
      </button>
      <div id={panel} hidden={!open}>
        <Row icon={<IconLanguage size={18} />} title="语言和翻译" text={<LanguageSummary id={id} project={project} />}>
          <Link className="btn btn-primary btn-sm" href={`${base}/translate`}>
            去翻译 <IconArrowRight size={14} aria-hidden />
          </Link>
        </Row>
        <Row
          icon={<IconTitle size={18} />}
          title="标题图"
          text={project.titleImageAssetId ? "标题画面用这张图写作品名。" : "没有设置，标题画面直接写作品名。"}
          below={more === "title" && <TitleImage id={id} project={project} images={images} onSave={onSave} onUploaded={onUploaded} />}
        >
          <button type="button" className="btn btn-secondary btn-sm" aria-expanded={more === "title"} onClick={() => toggle("title")}>
            {more === "title" ? "收起" : project.titleImageAssetId ? "换一张" : "挑一张"}
          </button>
        </Row>
        <Row icon={<IconImage size={18} />} title="播放器主题" text={project.theme?.name ?? "默认"}>
          <Link className="btn btn-secondary btn-sm" href={`${base}/graph?style=1`}>
            换一个
          </Link>
        </Row>
        <Row
          icon={<IconGallery size={18} />}
          title="剧情回廊"
          text="玩家可以回看走过的剧情、收集结局。"
          below={
            gallery.enabled && (
              <label className="publish-spoiler">
                <span>没走到的剧情</span>
                <Select<Spoiler>
                  value={gallery.spoiler}
                  ariaLabel="没走到的剧情怎么显示"
                  onChange={(spoiler) => void onSave({ gallery: { ...gallery, spoiler } })}
                  options={SPOILERS}
                />
              </label>
            )
          }
        >
          <Switch label="剧情回廊" on={gallery.enabled} onChange={(enabled) => void onSave({ gallery: { ...gallery, enabled } })} />
        </Row>
        <Row icon={<IconRemix size={18} />} title="允许别人改编" text="会保留作者和来源。">
          <Switch label="允许别人改编" on={project.allowRemix} onChange={(allowRemix) => void onSave({ allowRemix })} />
        </Row>
        <Row
          icon={<IconDownload size={18} />}
          title="导出应用"
          text={project.publishedVersion ? "把最新发布的一版导成 Mac、Windows 或安卓应用。" : "先发布一版，再导出 Mac、Windows 或安卓应用。"}
          below={more === "export" && <ExportSection id={id} title={project.title} />}
        >
          <button type="button" className="btn btn-secondary btn-sm" disabled={!project.publishedVersion} aria-expanded={more === "export"} onClick={() => toggle("export")}>
            {more === "export" ? "收起" : "导出"}
          </button>
        </Row>
      </div>
    </section>
  );
}

function Row({ icon, title, text, children, below }: { icon: ReactNode; title: string; text: ReactNode; children: ReactNode; below?: ReactNode }) {
  return (
    <div className="publish-row">
      <i aria-hidden>{icon}</i>
      <div>
        <b>{title}</b>
        <small>{text}</small>
      </div>
      {children}
      {below && <div className="publish-row-more">{below}</div>}
    </div>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="ai-switch" onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

function LanguageSummary({ id, project }: { id: string; project: ProjectDetail }) {
  const langs = project.languages;
  const en = langs?.targets.find((t) => t.lang === EN);
  const { data: view } = useLocalization(id, EN, Boolean(en));
  if (!langs || langs.targets.length === 0) return "只有中文。加上英文版，玩家可以切换语言玩。";
  const names = [langs.source, ...langs.targets.map((t) => t.lang)].map(langName).join("、");
  if (!en || !view) return `${names}。`;
  const { done, stale, missing } = view.counts;
  const progress = missing ? `译好 ${done + stale} 条，还差 ${missing} 条` : "全部译完了";
  return `${names}。${langName(EN)}${progress}，${en.live ? "已经对玩家开放" : "暂时不对玩家开放"}。`;
}

/** 标题图(ADR-073):作品名的位图字。下面按作品当前主题画出玩家看到的标题画面,加了英文版可以切过去看 */
function TitleImage({
  id,
  project,
  images,
  onSave,
  onUploaded,
}: {
  id: string;
  project: ProjectDetail;
  images: readonly PickImage[];
  onSave: (patch: ProjectPatch) => Promise<boolean>;
  onUploaded: () => void;
}) {
  const [lang, setLang] = useState<"zh" | "en">("zh");
  const hasEn = Boolean(project.languages?.targets.some((t) => t.lang === EN));
  const { data: en } = useLocalization(id, EN, hasEn);
  const english = hasEn && lang === "en";
  const text = (key: string) => {
    const value = english ? en?.units.find((u) => u.key === key)?.value : undefined;
    return value ? displayTranslation(value) : undefined;
  };
  const picture = (assetId: string | null | undefined, original: string | null | undefined) => {
    const variant = english && assetId ? en?.media.find((m) => m.assetId === assetId)?.variantAssetId : undefined;
    return (variant ? images.find((i) => i.assetId === variant)?.url : undefined) ?? original ?? undefined;
  };
  return (
    <>
      <ImagePicker projectId={id} images={images} value={project.titleImageAssetId ?? null} none="不用标题图，直接写作品名" shape="title" onPick={(titleImageAssetId) => void onSave({ titleImageAssetId })} onUploaded={onUploaded} />
      <small>作品名做成的图片字，最好是透明底的 PNG。选了以后，标题画面不再写文字标题。</small>
      <figure className="publish-title-preview">
        <PlayerTitlePreview
          className="publish-title-screen"
          meta={{
            title: text(l10nKey.workTitle) ?? project.title,
            synopsis: text(l10nKey.workSynopsis) ?? project.synopsis ?? undefined,
            coverUrl: picture(project.coverAssetId, project.coverUrl),
            titleImageUrl: picture(project.titleImageAssetId, project.titleImageUrl),
          }}
          theme={project.theme}
          locale={english ? "en" : "zh"}
          branding={<BrandLogo wordmark variant="dark" />}
        />
        <figcaption>
          玩家看到的标题画面
          {hasEn && (
            <Tabs
              size="sm"
              label="预览语言"
              value={lang}
              onChange={setLang}
              items={[
                { value: "zh", label: "中文" },
                { value: "en", label: "English" },
              ]}
            />
          )}
        </figcaption>
      </figure>
    </>
  );
}
