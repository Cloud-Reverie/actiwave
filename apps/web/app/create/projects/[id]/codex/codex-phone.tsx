"use client";

/**
 * 「人物与场景」手机版(ADR-098):一条竖着的页面,上面一排头像换人,往下是大图、其他角度,文字一行一项,点一行从底部弹出来改。
 * 点图进到全屏的图片页(codex-phone-image.tsx)。页头、弹出、返回和手机版分镜用同一套零件(components/phone)。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { CodexEntityInfo } from "@actiwave/api";
import { useCreatorCodexEstimate } from "@actiwave/api/react";
import { ANCHOR_SLOT, l10nKey, l10nPrefix } from "@actiwave/dsl";
import { AssistantEntry } from "@/components/assistant/assistant-entry";
import { DeskStatus, TranslationRows, type EditLang } from "@/components/edit-language";
import type { TextModelPick } from "@/components/editor-modal/text-model";
import { IconPlus } from "@/components/icons";
import type { PhoneHistory } from "@/components/phone/history";
import { ConfirmRow, IconButton, Opt, PageBody, Row, Sheet, ShpLayers, TopBar, usePhonePage } from "@/components/phone/kit";
import { Tabs } from "@/components/tabs";
import { voiceLabel } from "@/components/voice-picker";
import type { EntityDraft } from "@/lib/entity-draft";
import { playerSummary, type PlayerDraft } from "@/lib/entity-player";
import { ENTITY_TYPES, hasLook, isSlotDrawing, lookStatus, TYPE_LABEL } from "@/lib/entity-look";
import { langName, shownText, unitsUnder } from "@/lib/localization";
import { EMPTY_NOTE } from "./codex-desktop";
import { CodexLabelsDialog } from "./codex-labels";
import { PhoneImage } from "./codex-phone-image";
import { DraftInput, ExpandButton, factSpecs, LOOK_FIELD, OrConflict, PlayerFields, PROFILE_FIELD, SaveMark, VoiceBox, type FieldSpec } from "./entity-fields";
import { Face, useEntityLinks } from "./entity-links";
import { costText, EntityMedia } from "./entity-media";
import { looksTitle } from "./look-batch";
import type { CodexDesk } from "./use-codex-desk";
import type { CodexView } from "./use-codex-view";
import { useDraft } from "./use-entity-drafts";

/** 这一类的条目多到一排头像不好找时,「更多」里能按名字找 */
const FIND_FROM = 7;

export interface CodexPhoneProps {
  view: CodexView;
  back: PhoneHistory;
  /** 作品名 */
  title: string | undefined;
  textModel: TextModelPick;
  editLang: EditLang;
}

export function CodexPhone(props: CodexPhoneProps) {
  const { view, back } = props;
  const { desk, selected, image } = view;
  const { notice } = desk;
  usePhonePage();
  return (
    <div className={`shp cast-page cast-phone${selected && image ? " full" : ""}`}>
      <ShpLayers history={back}>
        {selected && image ? <PhoneImage key={selected.slug} view={view} entity={selected} slot={image} textModel={props.textModel} /> : <PhoneCast {...props} />}
      </ShpLayers>
      {notice && (
        <div className="shp-toast" role={notice.error ? "alert" : "status"}>
          <span>{notice.text}</span>
          {notice.undo && (
            <button type="button" className="shp-link" onClick={notice.undo}>
              撤销
            </button>
          )}
          <button type="button" className="shp-link" aria-label="关闭提示" onClick={() => desk.say(null)}>
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

function PhoneCast({ view, back, title, editLang }: CodexPhoneProps) {
  const { desk, type, items, selected, translation: tr, faceless } = view;
  const { projectId } = desk;
  const router = useRouter();
  const [more, setMore] = useState(false);
  const batch = !tr && type === "character" && faceless.length > 1;
  const batchCost = costText(useCreatorCodexEstimate(projectId, faceless.map((e) => ({ entity: e.slug, slot: ANCHOR_SLOT })), {}, batch).data);
  return (
    <>
      <TopBar back="返回概览" onBack={() => router.push(`/create/projects/${projectId}`)} title="人物与场景" sub={tr ? `正在改${langName(tr.lang)}译文` : title}>
        {selected && !tr && <SaveMark draft={desk.draftOf(selected)} />}
        <AssistantEntry />
        <IconButton icon="more" label="更多" onClick={() => setMore(true)} />
      </TopBar>
      <PageBody page={`cast:${projectId}:${type}`}>
        <div className="cast-phone-body">
          <Tabs label="分类" value={type} onChange={(t) => back.replace(view.hrefOf(t))} items={ENTITY_TYPES.map((t) => ({ value: t, label: TYPE_LABEL[t], count: desk.entities.filter((e) => e.type === t).length }))} />
          {tr && <DeskStatus desk={tr} />}
          {(items.length > 0 || tr) && <Avatars view={view} onPick={(e) => back.replace(view.hrefOf(e.type, e.slug))} />}
          {batch && (
            <button type="button" className="cast-phone-batch" onClick={view.startBatch}>
              {[looksTitle(faceless), batchCost].filter(Boolean).join(" · ")}
            </button>
          )}
          {selected ? (
            <>
              <EntityMedia key={selected.slug} desk={desk} entity={selected} images={view.images} locked={view.locked} onOpen={view.openImage} onOwn={view.pickOwn} />
              {tr ? (
                <section className="cast-phone-tr">
                  <h2>玩家看到的名字与资料 · {langName(tr.lang)}</h2>
                  <TranslationRows desk={tr} units={unitsUnder(tr.view?.units ?? [], l10nPrefix.entity(selected.slug))} empty={<p className="shp-note">这一项没有玩家看得到的文字。</p>} />
                </section>
              ) : (
                <Fields key={`${selected.slug}/fields`} view={view} back={back} entity={selected} />
              )}
            </>
          ) : (
            <div className="cast-phone-empty">
              <h2>还没有{type === "custom" ? "自定义的设定" : TYPE_LABEL[type]}</h2>
              <p>{EMPTY_NOTE[type]}</p>
              {!tr && (
                <button type="button" className="shp-pri" onClick={view.create}>
                  添加{type === "custom" ? "" : TYPE_LABEL[type]}
                </button>
              )}
            </div>
          )}
        </div>
      </PageBody>
      {more && <MoreSheet view={view} back={back} editLang={editLang} onClose={() => setMore(false)} />}
    </>
  );
}

/** 一排头像,点一个换过去;还没定长相的是虚线圈 */
function Avatars({ view, onPick }: { view: CodexView; onPick: (e: CodexEntityInfo) => void }) {
  const { items, selected, translation: tr, type } = view;
  const row = useRef<HTMLDivElement>(null);
  const at = selected?.slug;
  useEffect(() => {
    row.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [at]);
  return (
    <div className="cast-avatars" ref={row} role="group" aria-label={`${TYPE_LABEL[type]}列表`}>
      {items.map((e) => {
        const name = tr ? shownText(tr.unitOf.get(l10nKey.entity(e.slug, "name")), e.name).text : e.name;
        const status = lookStatus(e);
        return (
          <button key={e.slug} type="button" aria-pressed={e.slug === at} aria-label={`${name}：${status.text}`} className={status.tone} onClick={() => onPick(e)}>
            <Face entity={e} className="cast-avatar" />
            <span>{name}</span>
          </button>
        );
      })}
      {!tr && (
        <button type="button" className="add" onClick={view.create}>
          <span className="cast-avatar">
            <IconPlus size={18} />
          </span>
          <span>添加</span>
        </button>
      )}
    </div>
  );
}

// ---------- 一行一项的文字 ----------

/** 手机上一行放不下的名字 */
const SHORT: Record<string, string> = { quote: "台词", keywords: "关键词", visualPrompt: "外观" };

interface FieldRow {
  key: string;
  label: string;
  value: string;
  empty?: string;
  /** 最多显示几行 */
  lines?: number;
  strong?: boolean;
  /** 弹出的标题;缺省 = label */
  title?: string;
  /** 这几个字段里有两边都改过的 */
  fields: string[];
  aside?: ReactNode;
  editor: ReactNode;
}

function Fields({ view, back, entity }: { view: CodexView; back: PhoneHistory; entity: CodexEntityInfo }) {
  const { desk } = view;
  const draft = useDraft(desk.draftOf(entity));
  const [open, setOpen] = useState<string | null>(null);
  const { type } = entity;
  const facts = factSpecs(type);
  const str = (field: string) => String(draft.value(field) ?? "").trim();
  const one = (f: FieldSpec, label?: string) => (
    <OrConflict key={f.field} draft={draft} field={f.field} label={f.label}>
      <label className="cast-field">
        {label && <span className="cast-field-name">{label}</span>}
        <DraftInput draft={draft} field={f.field} label={f.label} max={f.max} placeholder={f.placeholder} />
      </label>
    </OrConflict>
  );
  const factRow = (key: string): FieldRow => {
    const f = facts.find((x) => x.key === key)!;
    return { key, label: SHORT[key] ?? f.label, title: f.label, value: str(f.field), fields: [f.field], editor: one(f) };
  };
  // 两个短的放在一行:身份和年龄,位置和类型
  const pairRow = (a: string, b: string): FieldRow => {
    const pair = [a, b].map((k) => facts.find((x) => x.key === k)!);
    return { key: a, label: pair[0]!.label, title: pair.map((f) => f.label).join("和"), value: pair.map((f) => str(f.field)).filter(Boolean).join("，"), fields: pair.map((f) => f.field), editor: pair.map((f) => one(f, f.label)) };
  };
  const writing = desk.expanding(entity);
  const links = useEntityLinks(desk.projectId, entity.slug, desk.entities);

  const rows: FieldRow[] = [
    {
      key: "name", label: "名字", value: str("name"), strong: true, fields: ["name"],
      editor: (
        <OrConflict draft={draft} field="name" label="名字">
          <DraftInput draft={draft} field="name" label={`${TYPE_LABEL[type]}的名字`} max={100} placeholder="名字" />
        </OrConflict>
      ),
    },
    ...(type === "character" ? [pairRow("identity", "age")] : type === "scene" ? [pairRow("location", "kind")] : facts.map((f) => factRow(f.key))),
    {
      key: "look", label: "外观", title: LOOK_FIELD.label, value: str(LOOK_FIELD.field), lines: 4, fields: [LOOK_FIELD.field],
      editor: (
        <OrConflict draft={draft} field={LOOK_FIELD.field} label={LOOK_FIELD.label}>
          <p className="shp-note">{LOOK_FIELD.hint}。</p>
          <DraftInput draft={draft} field={LOOK_FIELD.field} label={LOOK_FIELD.label} multiline rows={6} max={LOOK_FIELD.max} placeholder={LOOK_FIELD.placeholder[type]} />
        </OrConflict>
      ),
    },
    {
      key: "profile", label: "简介", value: writing === undefined ? str(PROFILE_FIELD.field) : "AI 正在写…", lines: 2, fields: [PROFILE_FIELD.field], aside: <ExpandButton desk={desk} entity={entity} />,
      editor: (
        <OrConflict draft={draft} field={PROFILE_FIELD.field} label={PROFILE_FIELD.label}>
          <p className="shp-note">{writing === undefined ? `${PROFILE_FIELD.hint}，玩家看不到。` : "AI 正在写…"}</p>
          <DraftInput draft={draft} field={PROFILE_FIELD.field} label={PROFILE_FIELD.label} multiline rows={8} max={PROFILE_FIELD.max} placeholder={PROFILE_FIELD.placeholder[type]} shown={writing} />
        </OrConflict>
      ),
    },
    ...(type === "character"
      ? [factRow("personality"), factRow("quote"), { key: "voice", label: "音色", title: "配音音色", value: voiceLabel(draft.value("voice") as string | null), empty: "没设置", fields: ["voice"], editor: <VoiceBox desk={desk} draft={draft} /> }]
      : type === "scene"
        ? [factRow("keywords")]
        : []),
    {
      key: "player", label: "图鉴", title: "玩家在图鉴里看到的", value: playerSummary(type, draft.value("player") as PlayerDraft), fields: ["player"],
      editor: <PlayerFields desk={desk} entity={entity} draft={draft} />,
    },
    {
      key: "links", label: "出场", title: `${entity.name}出场的分镜`, value: links.isLoading ? "" : links.isError ? "暂时读不到" : links.shots.length > 0 ? `${links.shots.length} 个分镜` : "还没有", fields: [],
      editor: <Links links={links} entity={entity} onEntity={(e) => back.push(view.hrefOf(e.type, e.slug))} />,
    },
  ];
  const current = rows.find((r) => r.key === open);
  return (
    <>
      <div className="shp-list cast-phone-rows">
        {rows.map((r) => (
          <FieldLine key={r.key} row={r} draft={draft} onOpen={() => setOpen(r.key)} />
        ))}
      </div>
      {current && (
        <Sheet
          keyboard
          label={current.title ?? current.label}
          title={
            <>
              {current.title ?? current.label}
              {current.aside}
            </>
          }
          done
          onClose={() => setOpen(null)}
        >
          {current.editor}
        </Sheet>
      )}
    </>
  );
}

function FieldLine({ row, draft, onOpen }: { row: FieldRow; draft: EntityDraft; onOpen: () => void }) {
  const clash = row.fields.some((f) => draft.conflictOf(f));
  const problem = row.fields.map((f) => draft.problem(f)).find(Boolean);
  return (
    <Row
      k={row.label}
      v={
        <span className={`${row.strong ? "strong" : ""}${row.value ? "" : " none"}`} style={{ WebkitLineClamp: row.lines ?? 2 }}>
          {problem ?? (row.value || (row.empty ?? "没写"))}
        </span>
      }
      tone={clash ? "conflict" : problem ? "issue" : undefined}
      onClick={onOpen}
    />
  );
}

function Links({ links, entity, onEntity }: { links: ReturnType<typeof useEntityLinks>; entity: CodexEntityInfo; onEntity: (e: CodexEntityInfo) => void }) {
  const { shots, together } = links;
  return (
    <>
      {shots.length === 0 ? (
        <p className="shp-note">
          还没有分镜提到{entity.name}。在分镜里写 @{entity.name}，这里会自动列出来。
        </p>
      ) : (
        <div className="shp-list menu">
          {shots.map((s) => (
            <Link key={s.slug} href={s.href} className="shp-li">
              <span className="k">{s.title}</span>
              <span className="v">{s.line}</span>
            </Link>
          ))}
        </div>
      )}
      {together.length > 0 && (
        <>
          <h3 className="shp-sheet-sub">常同场</h3>
          <div className="shp-list menu">
            {together.map(({ entity: e, count }) => (
              <Row key={e.slug} lead={<Face entity={e} />} k={e.name} v={`同场 ${count} 个分镜`} onClick={() => onEntity(e)} />
            ))}
          </div>
        </>
      )}
    </>
  );
}

// ---------- 更多 ----------

function MoreSheet({ view, back, editLang, onClose }: { view: CodexView; back: PhoneHistory; editLang: EditLang; onClose: () => void }) {
  const { desk, selected, translation: tr, type, items } = view;
  const [page, setPage] = useState<"menu" | "lang" | "labels" | "find">("menu");
  if (page === "lang")
    return (
      <Sheet title="编辑语言" onClose={onClose}>
        {[null, ...editLang.targets].map((l) => (
          <Opt
            key={l ?? "source"}
            title={l ? langName(l) : `${langName(editLang.source)}（原文）`}
            note={l ? "在原来的位置改译文，图片和设置只能看" : "改原文和图片"}
            on={editLang.lang === l}
            onClick={() => {
              editLang.setLang(l);
              onClose();
            }}
          />
        ))}
      </Sheet>
    );
  if (page === "find") return <FindSheet view={view} onPick={(e) => (back.replace(view.hrefOf(e.type, e.slug)), onClose())} onClose={onClose} />;
  if (page === "labels")
    return tr ? (
      <Sheet title={`图鉴名称 · ${langName(tr.lang)}`} onClose={onClose}>
        <TranslationRows desk={tr} units={unitsUnder(tr.view?.units ?? [], l10nPrefix.codexLabels)} empty={<p className="shp-note">图鉴名称都用播放器的默认名，没有要译的（默认名有各语言的版本）。</p>} />
      </Sheet>
    ) : (
      <CodexLabelsDialog projectId={desk.projectId} onClose={onClose} />
    );
  const menu = selected && !tr ? view.menuOf(selected) : [];
  return (
    <Sheet title="更多" onClose={onClose}>
      <div className="shp-list menu">
        {items.length >= FIND_FROM && <Row k={`找一个${type === "custom" ? "设定" : TYPE_LABEL[type]}`} onClick={() => setPage("find")} />}
        {editLang.targets.length > 0 && <Row k="编辑语言" v={langName(editLang.lang ?? editLang.source)} onClick={() => setPage("lang")} />}
        <Row k="图鉴名称" v="图鉴页上的叫法" onClick={() => setPage("labels")} />
      </div>
      {selected && menu.length > 0 && (
        <>
          <h3 className="shp-sheet-sub">{selected.name}</h3>
          <div className="shp-list menu">
            {menu.map((m) =>
              m.confirm ? (
                <ConfirmRow key={m.key} label={m.label} again={m.confirm} disabled={m.disabled} onConfirm={() => (m.run(), onClose())} />
              ) : (
                <Row key={m.key} act k={m.label} disabled={Boolean(m.disabled)} onClick={() => (m.run(), onClose())} />
              ),
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

function FindSheet({ view, onPick, onClose }: { view: CodexView; onPick: (e: CodexEntityInfo) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const found = view.items.filter((e) => e.name.toLocaleLowerCase().includes(q.trim().toLocaleLowerCase()));
  return (
    <Sheet keyboard title={`找一个${view.type === "custom" ? "设定" : TYPE_LABEL[view.type]}`} onClose={onClose}>
      <input type="search" className="cast-phone-find" aria-label="名字" placeholder="写名字里的一两个字" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
      <div className="shp-list menu">
        {found.map((e) => (
          <Row key={e.slug} lead={<Face entity={e} />} k={e.name} v={lookStatus(e).text} onClick={() => onPick(e)} />
        ))}
      </div>
      {found.length === 0 && <p className="shp-note">没有这个名字。</p>}
    </Sheet>
  );
}
