"use client";
import { useState } from "react";
import { CodexLabelsButton } from "./codex-labels";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import type { CodexEntityInfo } from "@actiwave/api";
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
    `/create/projects/${id}/codex?${new URLSearchParams({ view: "library", type: t, ...(entity ? { entity } : {}) })}`;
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
      <div className="editor-page-heading">
        <div>
          <div className="eyebrow">THE PEOPLE & PLACES OF YOUR STORY</div>
          <h1>人物与场景</h1>
          <p>给故事中的每一次相遇，留下清晰的轮廓。</p>
        </div>
        <div className="editor-heading-actions">
          <Link
            className="btn btn-secondary btn-sm"
            href={`/create/projects/${id}/codex?view=canvas`}
          >
            关系画布
          </Link>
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
              <div className="planned-panel">
                <span className="proj-pill">规划中</span>
                <h3>
                  {activeType === "scene"
                    ? "空间参考"
                    : activeType === "character"
                      ? "人物关系"
                      : "更多设定关联"}
                </h3>
                <p>
                  {activeType === "scene"
                    ? "目前可在文字档案中描述空间布局，并在资产库保存参考图。"
                    : activeType === "character"
                      ? "目前可在档案中描述人物关系，分镜中通过引用关联角色。"
                      : "在档案中记录用途与联系，通过分镜引用加入故事。"}
                </p>
                <Link href={`/create/assets`}>打开资产库 →</Link>
              </div>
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
