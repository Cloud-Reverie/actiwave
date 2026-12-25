"use client";

/** 「人物与场景」电脑版(ADR-098):左边一列名单,右边一张卡:图在左,字在右,都在页面上直接改 */
import { useState, type ReactNode } from "react";
import Link from "next/link";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexEstimate } from "@actiwave/api/react";
import { ANCHOR_SLOT, l10nKey, l10nPrefix } from "@actiwave/dsl";
import { CollectionControls, useCollectionPreferences } from "@/components/collection-controls";
import { ContentCard } from "@/components/content-card";
import { DeskStatus, TranslationRows } from "@/components/edit-language";
import { MoreMenu } from "@/components/editor-modal/shell";
import { IconPlus, IconSearch } from "@/components/icons";
import { ProjectNavigation } from "@/components/project-navigation";
import { SideSheet } from "@/components/side-sheet";
import { Tabs } from "@/components/tabs";
import { WorkPageHead } from "@/components/work-page-head";
import { ENTITY_TYPES, faceOf, lookStatus, TYPE_LABEL } from "@/lib/entity-look";
import { langName, shownText, unitsUnder } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
import { CodexLabelsDialog } from "./codex-labels";
import { EntityText } from "./entity-fields";
import { EntityLinks, Face } from "./entity-links";
import { costText, EntityMedia } from "./entity-media";
import { looksTitle } from "./look-batch";
import type { CodexView } from "./use-codex-view";

/** 改译文时名字显示成译文;没译的显示原文 */
const nameIn = (tr: TranslationDesk | null, e: CodexEntityInfo) => (tr ? shownText(tr.unitOf.get(l10nKey.entity(e.slug, "name")), e.name) : { text: e.name, translated: true });

export function CodexDesktop({ view, editSwitch }: { view: CodexView; editSwitch: ReactNode }) {
  const { desk, type, items, selected, translation: tr, faceless, locked } = view;
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [prefs, updatePrefs] = useCollectionPreferences("codex");
  const units = tr?.view?.units ?? [];
  const batch = !tr && type === "character" && faceless.length > 0;
  const batchCost = costText(useCreatorCodexEstimate(desk.projectId, faceless.map((e) => ({ entity: e.slug, slot: ANCHOR_SLOT })), {}, batch && faceless.length > 1).data);

  return (
    <main className="page cast-page">
      <WorkPageHead
        projectId={desk.projectId}
        title="人物与场景"
        tabs={<Tabs label="分类" value={type} items={ENTITY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t], count: desk.entities.filter((e) => e.type === t).length, href: view.hrefOf(t) }))} />}
        actions={
          <>
            <label className="cast-search">
              <IconSearch size={15} />
              <input type="search" aria-label={`搜索${TYPE_LABEL[type]}`} placeholder={`搜${TYPE_LABEL[type]}`} value={view.query} onChange={(e) => view.setQuery(e.target.value)} />
            </label>
            <Tabs
              label="怎么看"
              value={view.mode}
              onChange={view.setMode}
              items={[
                { value: "detail", label: "详情" },
                { value: "cards", label: "卡片" },
              ]}
            />
            {view.mode === "cards" && <CollectionControls view={prefs} onChange={updatePrefs} allowList={false} />}
            {editSwitch}
            <MoreMenu className="cast-more" label="更多" items={[{ key: "labels", label: "图鉴名称", run: () => setLabelsOpen(true) }]} />
            {!tr && (
              <button className={batch ? "btn btn-secondary" : "btn btn-primary"} type="button" onClick={view.create}>
                <IconPlus size={16} /> 添加
              </button>
            )}
            {batch && (
              <button className="btn btn-primary" type="button" onClick={view.startBatch}>
                {[looksTitle(faceless), batchCost].filter(Boolean).join(" · ")}
              </button>
            )}
          </>
        }
      />
      <ProjectNavigation id={desk.projectId} active="codex" />
      {tr && <DeskStatus desk={tr} />}
      {tr ? (
        <SideSheet open={labelsOpen} title={`图鉴名称 · ${langName(tr.lang)}`} onClose={() => setLabelsOpen(false)} width={520}>
          <TranslationRows desk={tr} units={unitsUnder(units, l10nPrefix.codexLabels)} empty={<p className="hint">图鉴名称都用播放器的默认名，没有要译的（默认名有各语言的版本）。</p>} />
        </SideSheet>
      ) : (
        labelsOpen && <CodexLabelsDialog projectId={desk.projectId} onClose={() => setLabelsOpen(false)} />
      )}

      {items.length === 0 ? (
        <div className="list-state">
          <h2>{view.query ? `没有找到叫「${view.query}」的${TYPE_LABEL[type]}` : `还没有${type === "custom" ? "自定义的设定" : TYPE_LABEL[type]}`}</h2>
          <p>{view.query ? "换一个名字试试。" : EMPTY_NOTE[type]}</p>
          {!view.query && !tr && (
            <button className="btn btn-primary" type="button" onClick={view.create}>
              添加
            </button>
          )}
        </div>
      ) : view.mode === "cards" ? (
        <div className={`card-grid cast-cards size-${prefs.size}`}>
          {items.map((e) => (
            <EntityCardItem key={e.slug} entity={e} name={nameIn(tr, e)} lang={tr?.lang} href={view.hrefOf(e.type, e.slug)} onOpen={() => view.setMode("detail")} />
          ))}
        </div>
      ) : (
        selected && (
          <div className={`cast-work type-${type}`}>
            <nav className="cast-roster" aria-label={`${TYPE_LABEL[type]}列表`}>
              {items.map((e) => {
                const status = lookStatus(e);
                const name = nameIn(tr, e);
                return (
                  <Link key={e.slug} href={view.hrefOf(e.type, e.slug)} scroll={false} aria-current={e.slug === selected.slug ? "true" : undefined}>
                    <Face entity={e} className="cast-roster-pic" />
                    <span>
                      <b lang={tr && name.translated ? tr.lang : undefined}>{name.text}</b>
                      <small className={status.tone}>{status.text}</small>
                    </span>
                  </Link>
                );
              })}
            </nav>
            <section className={`cast-card${type === "character" ? "" : " wide"}`} aria-label={selected.name}>
              <div className="cast-left">
                <EntityMedia key={selected.slug} desk={desk} entity={selected} images={view.images} locked={locked} onOpen={view.openImage} onOwn={view.pickOwn} />
                {type !== "character" && <EntityLinks key={`${selected.slug}/links`} projectId={desk.projectId} entity={selected} entities={desk.entities} hrefOf={(e) => view.hrefOf(e.type, e.slug)} />}
              </div>
              {tr ? (
                <div className="cast-text">
                  <h2 lang={nameIn(tr, selected).translated ? tr.lang : undefined}>{nameIn(tr, selected).text}</h2>
                  <h3 className="inplace-title">玩家看到的名字与资料 · {langName(tr.lang)}</h3>
                  <TranslationRows desk={tr} units={unitsUnder(units, l10nPrefix.entity(selected.slug))} empty={<p className="hint">这一项没有玩家看得到的文字。</p>} />
                  {type === "character" && <EntityLinks projectId={desk.projectId} entity={selected} entities={desk.entities} hrefOf={(e) => view.hrefOf(e.type, e.slug)} />}
                </div>
              ) : (
                <EntityText key={selected.slug} desk={desk} entity={selected} menu={view.menuOf(selected)}>
                  {type === "character" && <EntityLinks projectId={desk.projectId} entity={selected} entities={desk.entities} hrefOf={(e) => view.hrefOf(e.type, e.slug)} />}
                </EntityText>
              )}
            </section>
          </div>
        )
      )}
    </main>
  );
}

export const EMPTY_NOTE = {
  character: "先添加主角：起个名字，写几句这个人是谁、长什么样，就可以定长相了。",
  scene: "故事发生在哪里，就添加哪里。画面里的地方照着它的定场图画。",
  item: "信物、道具、会反复出现的东西放在这里。",
  custom: "官制、组织、专有名词这些不是人也不是地方的设定放在这里。",
};

function EntityCardItem({ entity, name, lang, href, onOpen }: { entity: CodexEntityInfo; name: { text: string; translated: boolean }; lang?: string; href: string; onOpen: () => void }) {
  const url = faceOf(entity);
  const status = lookStatus(entity);
  return (
    <ContentCard>
      <Link href={href} onClick={onOpen} className="proj-card-cover-wrap" aria-label={`打开${name.text}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image
          <img className="proj-card-cover" src={url} alt="" loading="lazy" />
        ) : (
          <div className="proj-card-cover fallback">
            <span>{entity.name.slice(0, 2)}</span>
          </div>
        )}
      </Link>
      <div className="proj-card-body">
        <h2 className="proj-card-title" lang={lang && name.translated ? lang : undefined}>
          {name.text}
          {!name.translated && <span className="inplace-untranslated">没译</span>}
        </h2>
        <p className="proj-card-synopsis">{entity.player?.intro || entity.profile || "还没写简介"}</p>
        <p className={`proj-card-meta cast-status ${status.tone}`}>{status.text}</p>
      </div>
    </ContentCard>
  );
}
