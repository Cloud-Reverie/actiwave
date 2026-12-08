"use client";
import { useMemo, useState } from "react";
import { CodexLabelsButton } from "./codex-labels";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexAppearances } from "@actiwave/api/react";
import { CanvasStackNav } from "@/components/canvas-stack";
import { appearancesOf, coOccurring } from "@/lib/codex-relations";
import { useFormFactor } from "@/lib/form-factor";
import { MAIN_IMAGE_SLOT_ORDER, VISUAL_SLOT_TEMPLATES } from "@actiwave/dsl";
import { ProjectNavigation } from "@/components/project-navigation";
import {
  CollectionControls,
  useCollectionPreferences,
} from "@/components/collection-controls";
import { ContentCard } from "@/components/content-card";
import { slotLabel } from "@/lib/slot-label";
const labels = {
  character: "人物",
  scene: "场景",
  item: "物品",
  custom: "自定义",
};
function imageOf(e: CodexEntityInfo) {
  return (
    e.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))
      ?.url ?? e.media.slots.find((s) => s.url)?.url
  );
}
export function CodexLibrary({
  id,
  entities,
  onEdit,
  onCreate,
}: {
  id: string;
  entities: CodexEntityInfo[];
  onEdit: (slug: string, slot?: string) => void;
  onCreate: () => void;
}) {
  const search = useSearchParams();
  const phone = useFormFactor() === "phone";
  const type = (search.get("type") ?? "character") as keyof typeof labels;
  const activeType = type in labels ? type : "character";
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"detail" | "cards">("detail");
  const [view, updateView] = useCollectionPreferences("codex");
  const items = entities.filter(
    (e) =>
      e.type === activeType &&
      (!q || e.name.toLocaleLowerCase().includes(q.toLocaleLowerCase())),
  );
  const selected =
    items.find((e) => e.slug === search.get("entity")) ?? items[0];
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
  return (
    <div className="codex-library">
      <div className="stack-page-nav">
        <CanvasStackNav variant="inline" compact={phone} />
      </div>
      <div className="editor-page-heading">
        <div>
          <div className="eyebrow">THE PEOPLE & PLACES OF YOUR STORY</div>
          <h1>人物与场景</h1>
          <p>给故事中的每一次相遇，留下清晰的轮廓。</p>
        </div>
        <div className="editor-heading-actions">
          <CodexLabelsButton projectId={id} className="btn btn-secondary btn-sm" />
          <button
            className="btn btn-primary btn-sm"
            type="button"
            onClick={onCreate}
          >
            ＋ 添加设定
          </button>
        </div>
      </div>
      <ProjectNavigation id={id} active="codex" />
      <div className="codex-toolbar">
        <nav className="card-size-switch" aria-label="设定分类">
          {Object.entries(labels).map(([t, l]) => (
            <Link
              key={t}
              href={url(t)}
              className={t === activeType ? "active" : ""}
            >
              {l}
              <small>{entities.filter((e) => e.type === t).length}</small>
            </Link>
          ))}
        </nav>
        <input
          aria-label="搜索当前分类设定"
          placeholder={`搜索${labels[activeType]}…`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="card-size-switch" role="group" aria-label="设定视图">
          <button
            className={mode === "detail" ? "active" : ""}
            type="button"
            onClick={() => setMode("detail")}
          >
            详情
          </button>
          <button
            className={mode === "cards" ? "active" : ""}
            type="button"
            onClick={() => setMode("cards")}
          >
            卡片
          </button>
        </div>
        {mode === "cards" && (
          <CollectionControls
            view={view}
            onChange={updateView}
            allowList={false}
          />
        )}
      </div>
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
                      alt={e.name}
                      loading="lazy"
                    />
                  ) : (
                    <div className="proj-card-cover fallback">
                      <span>{e.name.slice(0, 2)}</span>
                    </div>
                  )}
                </Link>
                <div className="proj-card-body">
                  <h2 className="proj-card-title">{e.name}</h2>
                  <p className="proj-card-synopsis">
                    {e.profile || "尚未填写简介"}
                  </p>
                  <p className="proj-card-meta">
                    {e.media.slots.filter((s) => s.url).length} 张已挂接图片
                  </p>
                  <div className="proj-card-actions">
                    <button
                      className="row-action"
                      type="button"
                      onClick={() => onEdit(e.slug)}
                    >
                      编辑设定
                    </button>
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
                    <strong>{e.name}</strong>
                    <small>
                      {e.media.slots.filter((s) => s.url).length} 张图片
                    </small>
                  </span>
                </Link>
              ))}
            </nav>
            <section className="entity-main">
              <div className="entity-portrait panel">
                {imageOf(selected) ? (
                  <img src={imageOf(selected)!} alt={selected.name} />
                ) : (
                  <div className="entity-portrait-empty">
                    <span>{selected.name.slice(0, 1)}</span>
                    <p>形象，正待描绘。</p>
                  </div>
                )}
                <div className="entity-portrait-caption">
                  <span>{labels[activeType]} · 主视觉</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onEdit(selected.slug, slots[0])}
                  >
                    换图 / 生成
                  </button>
                </div>
              </div>
              <section className="panel panel-pad entity-visuals">
                <div className="panel-title">
                  <h2>
                    {activeType === "character" ? "人物多视图" : "视觉参考"}
                  </h2>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => onEdit(selected.slug)}
                  >
                    管理图组 →
                  </button>
                </div>
                <div className="entity-visual-grid">
                  {slots.map((slot) => {
                    const url = selected.media.slots.find(
                      (s) => s.slot === slot,
                    )?.url;
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => onEdit(selected.slug, slot)}
                      >
                        {url ? (
                          <img src={url} alt={slotLabel(slot)} loading="lazy" />
                        ) : (
                          <span>＋</span>
                        )}
                        <small>{slotLabel(slot)}</small>
                      </button>
                    );
                  })}
                </div>
              </section>
            </section>
            <aside className="entity-details panel panel-pad">
              <div className="eyebrow">{labels[activeType]}档案</div>
              <h2>{selected.name}</h2>
              <p className="preserve-lines">
                {selected.profile ||
                  "还没有简介。描述一次相遇、一段经历，或这处场景的独特氛围。"}
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onEdit(selected.slug)}
              >
                编辑档案
              </button>
              <EntityRelations
                projectId={id}
                entity={selected}
                entities={entities}
                hrefOf={(e) => url(e.type, e.slug)}
              />
            </aside>
          </div>
        )
      )}
      <div className="editor-status">
        当前分类 {items.length} 项 · 作品共 {entities.length} 项设定
        <span>编辑后手动保存 · 图片生成结果需确认采纳</span>
      </div>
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
  if (isError) return <p className="entity-relations-note">出场信息暂时读不到,刷新后再试。</p>;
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
            还没有分镜提到它。在分镜里用 @{entity.name} 引用,这里会自动列出来。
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
                <Link href={hrefOf(c.entity)} title={`${c.entity.name}:同场 ${c.count} 个分镜`}>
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
