"use client";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { CodexLabelsButton } from "./codex-labels";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexAppearances } from "@actiwave/api/react";
import { useAssistantFocus } from "@/lib/assistant-focus";
import { appearancesOf, coOccurring } from "@/lib/codex-relations";
import { entityFacts, l10nKey, l10nPrefix, MAIN_IMAGE_SLOT_ORDER, VISUAL_SLOT_TEMPLATES } from "@actiwave/dsl";
import { DeskStatus, TranslationRows } from "@/components/edit-language";
import { SideSheet } from "@/components/side-sheet";
import { langName, shownText, unitsUnder } from "@/lib/localization";
import type { TranslationDesk } from "@/lib/translation-desk";
import { ProjectNavigation } from "@/components/project-navigation";
import { WorkPageHead } from "@/components/work-page-head";
import { IconPlus } from "@/components/icons";
import {
  CollectionControls,
  useCollectionPreferences,
} from "@/components/collection-controls";
import { ContentCard } from "@/components/content-card";
import { slotLabel } from "@/lib/slot-label";
import { Tabs } from "@/components/tabs";
import { ANCHOR_SLOT } from "./anchor-section";
const labels = {
  character: "人物",
  scene: "场景",
  item: "物品",
  custom: "自定义",
};
function imageOf(e: CodexEntityInfo) {
  return (
    e.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))
      ?.url ?? e.media.slots.find((s) => s.url)?.url ?? e.media.anchor?.url
  );
}
/** 角色栏每行名字下的两行:头衔/类别 + 一句介绍(图鉴资料);都没填时退回图片数,一张图都没有的人物写有没有定长相 */
function rosterLines(e: CodexEntityInfo): string[] {
  // 没填头衔时用结构化设定的第一项(人物身份、场景位置)
  const lines = [e.player?.title?.trim() || entityFacts(e)[0]?.value, e.player?.intro].map((v) => v?.trim()).filter((v): v is string => Boolean(v));
  if (lines.length) return lines;
  const images = e.media.slots.filter((s) => s.url).length;
  if (images || e.type !== "character") return [`${images} 张图片`];
  return [e.media.anchor?.url ? "定好长相了" : "还没定长相"];
}
export function CodexLibrary({
  id,
  entities,
  onEdit,
  onCreate,
  editSwitch = null,
  translation = null,
  sourceLang = "zh",
}: {
  id: string;
  entities: CodexEntityInfo[];
  onEdit: (slug: string, slot?: string) => void;
  onCreate: () => void;
  /** 页头「编辑语言」(ADR-074 第 6 期);作品没加别的语言时为空 */
  editSwitch?: ReactNode;
  /** 切到译文语言时的译文工作台:名字、头衔、简介原位改译文,图片与结构只读;看原文时为 null */
  translation?: TranslationDesk | null;
  sourceLang?: string;
}) {
  const tr = translation;
  const units = tr?.view?.units ?? [];
  /** 这种语言下显示的名字(没译显示原文) */
  const nameOf = (e: CodexEntityInfo) => (tr ? shownText(tr.unitOf.get(l10nKey.entity(e.slug, "name")), e.name) : { text: e.name, translated: true });
  const [labelsOpen, setLabelsOpen] = useState(false);
  const search = useSearchParams();
  const type = (search.get("type") ?? "character") as keyof typeof labels;
  const activeType = type in labels ? type : "character";
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"detail" | "cards">("detail");
  const [view, updateView] = useCollectionPreferences("codex");
  const items = entities.filter(
    (e) =>
      e.type === activeType &&
      (!q ||
        e.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()) ||
        (tr ? nameOf(e).text.toLocaleLowerCase().includes(q.toLocaleLowerCase()) : false)),
  );
  const selected =
    items.find((e) => e.slug === search.get("entity")) ?? items[0];
  // 小秘书的「当前」:详情视图里打开着的这一条,和正在改的译文语言
  useAssistantFocus({
    selected: mode === "detail" && selected ? [{ kind: "entity", id: selected.slug, label: selected.name }] : [],
    language: tr?.lang ?? null,
  });
  const url = (t: string, entity?: string) =>
    `/create/projects/${id}/codex?${new URLSearchParams({ type: t, ...(entity ? { entity } : {}) })}`;
  const slots = selected
    ? [
        ...(
          VISUAL_SLOT_TEMPLATES[selected.type] ?? VISUAL_SLOT_TEMPLATES.custom
        ).map((s) => s.slot),
        ...selected.media.slots.map((s) => s.slot),
      ].filter((s, i, a) => a.indexOf(s) === i)
    : [];
  // 一张图都没有的人物:主按钮就是定长相,不让人在「换图」「管理图组」里找
  const needsLook = !tr && selected?.type === "character" && !imageOf(selected);
  return (
    <div className="codex-library">
      <WorkPageHead
        projectId={id}
        title="人物与场景"
        tabs={
          <Tabs
            label="设定分类"
            value={activeType}
            items={Object.entries(labels).map(([t, l]) => ({ value: t, label: l, count: entities.filter((e) => e.type === t).length, href: url(t) }))}
          />
        }
        actions={
          <>
            <input className="codex-search" type="search" aria-label="搜索当前分类设定" placeholder={`搜索${labels[activeType]}…`} value={q} onChange={(e) => setQ(e.target.value)} />
            <Tabs
              label="设定视图"
              value={mode}
              onChange={setMode}
              items={[
                { value: "detail", label: "详情" },
                { value: "cards", label: "卡片" },
              ]}
            />
            {mode === "cards" && <CollectionControls view={view} onChange={updateView} allowList={false} />}
            {editSwitch}
            {tr ? (
              <button className="btn btn-secondary" type="button" onClick={() => setLabelsOpen(true)} title="图鉴名称与分类名的译文">
                图鉴名称
              </button>
            ) : (
              <>
                <CodexLabelsButton projectId={id} className="btn btn-secondary" />
                <button className="btn btn-primary" type="button" onClick={onCreate}>
                  <IconPlus size={16} /> 添加设定
                </button>
              </>
            )}
          </>
        }
      />
      <ProjectNavigation id={id} active="codex" />
      {tr ? <DeskStatus desk={tr} /> : null}
      {tr ? (
        <SideSheet open={labelsOpen} title={`图鉴名称 · ${langName(tr.lang)}`} onClose={() => setLabelsOpen(false)} width={520}>
          <TranslationRows desk={tr} units={unitsUnder(units, l10nPrefix.codexLabels)} empty={<p className="hint">图鉴名称都用播放器的默认名，没有要译的（默认名有各语言的版本）。</p>} />
        </SideSheet>
      ) : null}
      {!items.length ? (
        <div className="list-state">
          <h2>
            {q ? "没有找到匹配的设定" : `添加第一个${labels[activeType]}`}
          </h2>
          <p>
            {q
              ? "换一个名称试试。"
              : "从名字、经历或氛围开始，让这个世界变得具体。"}
          </p>
          <button className="btn btn-primary" type="button" onClick={onCreate}>
            添加设定
          </button>
        </div>
      ) : mode === "cards" ? (
        <div className="codex-card-scroll">
          <div className={`card-grid size-${view.size}`}>
            {items.map((e) => (
              <ContentCard key={e.slug}>
                <Link
                  href={url(activeType, e.slug)}
                  onClick={() => setMode("detail")}
                  className="proj-card-cover-wrap"
                >
                  {imageOf(e) ? (
                    <img
                      className="proj-card-cover"
                      src={imageOf(e)!}
                      alt={nameOf(e).text}
                      loading="lazy"
                    />
                  ) : (
                    <div className="proj-card-cover fallback">
                      <span>{e.name.slice(0, 2)}</span>
                    </div>
                  )}
                </Link>
                <div className="proj-card-body">
                  <h2 className="proj-card-title" lang={tr && nameOf(e).translated ? tr.lang : undefined}>
                    {nameOf(e).text}
                    {!nameOf(e).translated ? <span className="inplace-untranslated">没译</span> : null}
                  </h2>
                  <p className="proj-card-synopsis">
                    {e.player?.intro || e.profile || "尚未填写简介"}
                  </p>
                  <p className="proj-card-meta">
                    {e.media.slots.filter((s) => s.url).length} 张已挂接图片
                  </p>
                  <div className="proj-card-actions">
                    {tr ? null : (
                      <button
                        className="row-action"
                        type="button"
                        onClick={() => onEdit(e.slug)}
                      >
                        编辑设定
                      </button>
                    )}
                    <Link
                      className="row-action"
                      href={url(activeType, e.slug)}
                      onClick={() => setMode("detail")}
                    >
                      查看详情 →
                    </Link>
                  </div>
                </div>
              </ContentCard>
            ))}
          </div>
        </div>
      ) : (
        selected && (
          <div className="entity-workspace">
            <nav
              className="entity-roster"
              aria-label={`${labels[activeType]}列表`}
            >
              {items.map((e) => (
                <Link
                  key={e.slug}
                  href={url(activeType, e.slug)}
                  className={e.slug === selected.slug ? "active" : ""}
                >
                  {imageOf(e) ? (
                    <img src={imageOf(e)!} alt="" />
                  ) : (
                    <span className="entity-roster-avatar">
                      {e.name.slice(0, 1)}
                    </span>
                  )}
                  <span>
                    <strong lang={tr && nameOf(e).translated ? tr.lang : undefined}>{nameOf(e).text}</strong>
                    {rosterLines(e).map((line, i) => (
                      <small key={i}>{line}</small>
                    ))}
                  </span>
                </Link>
              ))}
            </nav>
            <section className={`entity-stage panel type-${selected.type}`}>
              <div className="entity-media">
                <div className="entity-hero-image">
                  {imageOf(selected) ? (
                    <img src={imageOf(selected)!} alt={selected.name} />
                  ) : (
                    <div className="entity-portrait-empty">
                      <span>{selected.name.slice(0, 1)}</span>
                      <p>形象，正待描绘。</p>
                      {needsLook && (
                        <button type="button" className="btn btn-primary" onClick={() => onEdit(selected.slug, ANCHOR_SLOT)}>
                          定长相
                        </button>
                      )}
                    </div>
                  )}
                  {tr || needsLook ? null : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm entity-hero-swap"
                      onClick={() => onEdit(selected.slug, slots[0])}
                    >
                      换图 / 生成
                    </button>
                  )}
                </div>
                <div className="entity-visuals">
                  <div className="entity-visuals-head">
                    <h3>{activeType === "character" ? "人物多视图" : "视觉参考"}</h3>
                    {tr ? null : (
                      <button type="button" className="row-action" onClick={() => onEdit(selected.slug)}>
                        管理图组 →
                      </button>
                    )}
                  </div>
                  <div className="entity-visual-grid">
                    {slots.map((slot) => {
                      const url = selected.media.slots.find((s) => s.slot === slot)?.url;
                      return (
                        <button
                          key={slot}
                          type="button"
                          disabled={Boolean(tr)}
                          title={tr ? `图片切回${langName(sourceLang)}再改` : slotLabel(slot)}
                          onClick={() => onEdit(selected.slug, slot)}
                        >
                          {url ? <img src={url} alt={slotLabel(slot)} loading="lazy" /> : <span>＋</span>}
                          <small>{slotLabel(slot)}</small>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="entity-details">
                <header className="entity-details-head">
                  <div>
                    <div className="eyebrow">{labels[activeType]}档案{tr ? ` · ${langName(tr.lang)}` : ""}</div>
                    <h2 lang={tr && nameOf(selected).translated ? tr.lang : undefined}>{nameOf(selected).text}</h2>
                  </div>
                  {tr ? null : (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onEdit(selected.slug)}>
                      编辑档案
                    </button>
                  )}
                </header>
                {tr ? (
                  <>
                    <h3 className="inplace-title">玩家看到的名字与资料</h3>
                    <TranslationRows
                      desk={tr}
                      units={unitsUnder(units, l10nPrefix.entity(selected.slug))}
                      empty={<p className="hint">这一项没有玩家看得到的文字。</p>}
                    />
                  </>
                ) : (
                  <EntityFacts entity={selected} entities={entities} hrefOf={(e) => url(e.type, e.slug)} />
                )}
                <EntityRelations
                  projectId={id}
                  entity={selected}
                  entities={entities}
                  hrefOf={(e) => url(e.type, e.slug)}
                />
              </div>
            </section>
          </div>
        )
      )}
      <div className="editor-status">
        当前分类 {items.length} 项 · 作品共 {entities.length} 项设定
        <span>{tr ? `正在改${langName(tr.lang)}译文，逐条保存 · 图片与设定结构切回${langName(sourceLang)}再改` : "编辑后手动保存 · 图片生成结果需确认采纳"}</span>
      </div>
    </div>
  );
}

/**
 * 详情面板的档案:图鉴资料(头衔、一句介绍、别称、相关条目、图鉴介绍)+ 给作者与 AI 看的简介。
 * 图鉴资料平时只在编辑面板里能看到,这里摊开显示(只读),改仍走「编辑档案」。
 */
function EntityFacts({
  entity,
  entities,
  hrefOf,
}: {
  entity: CodexEntityInfo;
  entities: CodexEntityInfo[];
  hrefOf: (e: CodexEntityInfo) => string;
}) {
  const p = entity.player ?? {};
  const titleLabel = entity.type === "character" ? "头衔" : "类别";
  const related = (p.related ?? [])
    .map((slug) => entities.find((e) => e.slug === slug))
    .filter((e): e is CodexEntityInfo => e !== undefined);
  const hasPlayer = Boolean(p.title || p.intro || p.bio || p.aliases?.length || related.length);
  // 身份和头衔写成一样时只显示头衔
  const facts = entityFacts(entity).filter(({ field, value }) => !(field.key === "identity" && value === p.title?.trim()));
  return (
    <div className="entity-facts">
      {p.intro ? <p className="entity-intro">{p.intro}</p> : null}
      <dl>
        {p.title ? (
          <>
            <dt>{titleLabel}</dt>
            <dd>{p.title}</dd>
          </>
        ) : null}
        {facts.map(({ field, value }) => (
          <Fragment key={field.key}>
            <dt>{field.label}</dt>
            <dd className={field.key === "quote" ? "entity-facts-quote" : undefined}>{value}</dd>
          </Fragment>
        ))}
        {p.aliases?.length ? (
          <>
            <dt>别称</dt>
            <dd>{p.aliases.join("、")}</dd>
          </>
        ) : null}
        {related.length ? (
          <>
            <dt>相关</dt>
            <dd className="entity-facts-chips">
              {related.map((e) => (
                <Link key={e.slug} href={hrefOf(e)}>
                  {e.name}
                </Link>
              ))}
            </dd>
          </>
        ) : null}
        <dt>简介</dt>
        <dd className="preserve-lines">
          {entity.profile || "还没有简介。描述一次相遇、一段经历，或这处场景的独特氛围。"}
        </dd>
        {p.bio ? (
          <>
            <dt>图鉴介绍</dt>
            <dd className="preserve-lines">{p.bio}</dd>
          </>
        ) : null}
      </dl>
      {p.visible === false ? (
        <p className="entity-facts-note">不放进图鉴：玩家在图鉴和字幕里看不到它。</p>
      ) : !hasPlayer ? (
        <p className="entity-facts-note">
          还没填图鉴资料（{titleLabel}、一句介绍、别称…）。在「编辑档案」里补上，玩家的图鉴和出场卡会用到。
        </p>
      ) : null}
    </div>
  );
}

/** 详情面板的「出场 / 常同场」:从分镜里的引用自动派生(只读;手写关系以后再加) */
function EntityRelations({
  projectId,
  entity,
  entities,
  hrefOf,
}: {
  projectId: string;
  entity: CodexEntityInfo;
  entities: CodexEntityInfo[];
  hrefOf: (e: CodexEntityInfo) => string;
}) {
  const { data, isLoading, isError } = useCreatorCodexAppearances(projectId);
  const appear = useMemo(() => appearancesOf(data, entity.slug), [data, entity.slug]);
  const together = useMemo(
    () =>
      coOccurring(data, entity.slug)
        .map((c) => ({ ...c, entity: entities.find((e) => e.slug === c.slug) }))
        .filter((c): c is typeof c & { entity: CodexEntityInfo } => c.entity !== undefined),
    [data, entity.slug, entities],
  );
  const shotHref = (shot: string, line?: string) =>
    `/create/projects/${projectId}/graph/shot/${encodeURIComponent(shot)}${line ? `?storyline=${encodeURIComponent(line)}` : ""}`;
  if (isError) return <p className="entity-relations-note">出场信息暂时读不到，刷新后再试。</p>;
  return (
    <div className="entity-relations" aria-busy={isLoading}>
      <section aria-labelledby="entity-appear-title">
        <h3 id="entity-appear-title">
          出场
          {appear.total > 0 && <small>{appear.total} 个分镜</small>}
        </h3>
        {isLoading ? (
          <p className="entity-relations-note">读取中…</p>
        ) : appear.total === 0 ? (
          <p className="entity-relations-note">
            还没有分镜提到它。在分镜里用 @{entity.name} 引用，这里会自动列出来。
          </p>
        ) : (
          appear.groups.map((g) => (
            <div key={g.line?.slug ?? "-"} className="entity-appear-group">
              <div className="entity-appear-line">{g.line?.title ?? "未接入剧情线"}</div>
              <ul>
                {g.shots.map((s) => (
                  <li key={s.slug}>
                    <Link href={shotHref(s.slug, g.line?.slug)}>{s.title || s.slug}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>
      <section aria-labelledby="entity-together-title">
        <h3 id="entity-together-title">常同场</h3>
        {isLoading ? null : together.length === 0 ? (
          <p className="entity-relations-note">还没有和其它设定出现在同一个分镜里。</p>
        ) : (
          <ul className="entity-together">
            {together.map((c) => (
              <li key={c.slug}>
                <Link href={hrefOf(c.entity)} title={`${c.entity.name}：同场 ${c.count} 个分镜`}>
                  {imageOf(c.entity) ? (
                    <img src={imageOf(c.entity)!} alt="" loading="lazy" />
                  ) : (
                    <span className="entity-roster-avatar">{c.entity.name.slice(0, 1)}</span>
                  )}
                  <span>
                    <strong>{c.entity.name}</strong>
                    <small>
                      {labels[c.entity.type as keyof typeof labels] ?? "设定"} · 同场 {c.count}
                    </small>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
