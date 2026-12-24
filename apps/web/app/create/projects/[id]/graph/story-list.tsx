"use client";

/**
 * 剧情 · 画布的列表看法(ADR-052、ADR-097):和图是同一份编辑副本、同一套保存,一章一张表,一幕一行。
 * 每行写这一幕讲什么、走完去哪;手机竖屏默认看它(图在手机上只看不改)。这里只读 graph,改动都回调给画布页。
 */
import { useMemo, useState, type ReactNode } from "react";
import type { ChoiceLine, ShotSummary } from "@actiwave/api";
import type { Condition, Graph } from "@actiwave/dsl";
import { IslandMenu, type IslandMenuItem } from "@/components/canvas-island";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";
import type { ListSection } from "./chapter-view";
import type { SceneNode } from "./layout-core";
import type { RouteMarks } from "./route-marks";

export interface StoryListProps {
  graph: Graph;
  sections: ListSection[];
  shots: ShotSummary[];
  choiceLines: readonly ChoiceLine[];
  /** 与 graph.edges 下标一一对应的稳定键(连线编辑面板用) */
  edgeKeys: string[];
  marks: RouteMarks | null;
  /** 本章结束那一幕走完去哪;路线上没有下一章为 null */
  endOf: (node: string) => string | null;
  /** 任何选法都走不到的幕(路径表) */
  unreached?: ReadonlySet<string>;
  phone: boolean;
  titleOf: (node: string) => string;
  chapterOf: (node: string) => string | undefined;
  guardText: (guard: Condition) => string;
  onOpen: (shot: string, rect: DOMRect) => void;
  onEdit: (shot: string) => void;
  onEditEdge: (edgeKey: string) => void;
  onConnect: (from: string, to: string) => void;
  onEndHere: (node: string) => void;
  onDelete: (node: string) => void;
  /** chapter 是章节 id;未分章、没有章节时为 null */
  onAdd: (chapter: string | null) => void;
  onRoute: (chapter: string | undefined) => void;
}

/** 一条去向:去哪、凭什么去 */
interface Way {
  key: string;
  /** 「选「跳下去」」「信任 ≥ 2 时」;无条件的没有 */
  when?: string;
  target: string;
  /** 打开章节路线以后不走的老连线 */
  asleep?: true;
  title?: string;
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

export function StoryList(props: StoryListProps) {
  const { graph, sections, phone, titleOf } = props;
  const start = graph.nodes.find((n) => n.kind === "start");
  const first = start && graph.edges.find((e) => e.from === start.id)?.to;
  const scenes = graph.nodes.filter((n): n is SceneNode => n.kind !== "start");
  const single = sections.length === 1 && sections[0]!.id === "all";
  return (
    <div className={`story-list${phone ? " phone" : ""}`}>
      {start && !first && scenes.length > 0 && (
        <div className="story-list-start" role="status">
          <IslandIcon name="warning" size={16} />
          <span>故事还没有开头，玩家一幕都看不到。</span>
          <Select
            size="sm"
            value=""
            placeholder="从哪一幕开始"
            ariaLabel="故事从哪一幕开始"
            options={scenes.map((n) => ({ value: n.id, label: titleOf(n.id) }))}
            onChange={(to) => props.onConnect(start.id, to)}
          />
        </div>
      )}
      {sections.map((s) => (
        <section key={s.id} className="story-sec" style={s.color ? { ["--band" as string]: s.color } : undefined}>
          <header>
            {s.color && <i aria-hidden />}
            <h3>{s.title}</h3>
            <small>{s.rows.length} 幕</small>
            {!phone && <span>走完去哪</span>}
          </header>
          {s.rows.length === 0 && <p className="story-sec-empty">这条线上还没有这一章的分镜。</p>}
          <ol>
            {s.rows.map((n, i) => (
              <Row key={n.id} {...props} node={n} index={i + 1} first={n.id === first} loose={s.loose.has(n.id)} up={i >= 3 && i >= s.rows.length - 2} />
            ))}
          </ol>
          {!phone && (
            <button type="button" className="story-add" onClick={() => props.onAdd(s.id === "loose" || s.id === "all" ? null : s.id)}>
              <IslandIcon name="plus" size={16} />
              {s.id === "loose" || s.id === "all" ? "加一幕" : "在这一章加一幕"}
            </button>
          )}
        </section>
      ))}
      {scenes.length === 0 && single && <p className="story-sec-empty">还没有分镜。加好第一幕以后，会自动接在「开始」后面。</p>}
    </div>
  );
}

function Row({
  node,
  index,
  first,
  loose,
  up,
  graph,
  shots,
  choiceLines,
  edgeKeys,
  marks,
  endOf,
  unreached,
  phone,
  titleOf,
  chapterOf,
  guardText,
  onOpen,
  onEdit,
  onEditEdge,
  onConnect,
  onEndHere,
  onDelete,
  onRoute,
}: StoryListProps & { node: SceneNode; index: number; first: boolean; loose: boolean; up: boolean }) {
  const [picking, setPicking] = useState(false);
  const shot = useMemo(() => shots.find((s) => s.id === node.shot), [shots, node.shot]);
  const title = shot?.title || node.shot;
  const ending = node.kind === "ending";
  const end = marks?.ends.get(node.id);
  const endText = end && endOf(node.id);
  const open = (e: React.MouseEvent<HTMLButtonElement>) => onOpen(node.shot, e.currentTarget.getBoundingClientRect());

  const ways: Way[] = [
    ...choiceLines
      .filter((l) => l.fromShot === node.shot)
      .map((l): Way => {
        const to = graph.nodes.find((n) => n.kind !== "start" && n.shot === l.toShot);
        return { key: l.optionId, when: l.revisit ? `问「${l.label}」再回来` : `选「${l.label}」`, target: to ? titleOf(to.id) : "不在这条线上的分镜", title: "选项在分镜里改", onClick: open };
      }),
    ...graph.edges.flatMap((e, i): Way[] =>
      e.from !== node.id
        ? []
        : [
            {
              key: edgeKeys[i]!,
              ...(e.label ? { when: `选「${e.label}」` } : e.guard ? { when: `${guardText(e.guard)} 时` } : {}),
              target: titleOf(e.to),
              ...(marks?.asleep.has(i) ? { asleep: true as const, title: "打开了章节路线，玩家不走这条；关掉路线以后照旧走" } : {}),
              onClick: () => onEditEdge(edgeKeys[i]!),
            },
          ],
    ),
  ];

  const tags: ReactNode[] = [
    first ? <Tag key="first" tone="start" icon="entry" text="故事开头" /> : marks?.starts.has(node.id) ? <Tag key="start" tone="start" icon="entry" text="本章开头" /> : null,
    end ? <Tag key="end" tone="end" icon="flag" text="本章结束" /> : null,
    ending ? <Tag key="ending" tone="ending" text="结局" /> : null,
    !shot ? <Tag key="gone" tone="warn" text="分镜不存在" /> : loose ? <Tag key="loose" tone="warn" text="未接入" /> : unreached?.has(node.id) ? <Tag key="never" tone="warn" text="走不到" /> : null,
  ];

  const canEnd = !ending && marks !== null && (end !== undefined || marks.open.has(node.id));
  const items: IslandMenuItem[] = [
    { key: "edit", label: "改名与简介", icon: "rename", onSelect: () => onEdit(node.shot) },
    ...(phone && !ending && !end ? [{ key: "link", label: "再接一个去向", icon: "plus" as const, onSelect: () => setPicking(true) }] : []),
    ...(canEnd ? [{ key: "end", label: "本章在这里结束", icon: "flag" as const, ...(end ? { current: true } : {}), onSelect: () => (end ? setPicking(true) : onEndHere(node.id)) }] : []),
    { key: "remove", label: "从画布移除", icon: "close", danger: true, onSelect: () => onDelete(node.id) },
  ];

  const mine = chapterOf(node.id);
  const targets = graph.nodes
    .filter((n) => n.kind !== "start" && n.id !== node.id && !graph.edges.some((e, i) => e.from === node.id && e.to === n.id && !marks?.asleep.has(i)))
    // 要接着播的多半是本章的幕,排在前面;结束的幕要接着往下走,只能接本章的
    .filter((n) => !end || chapterOf(n.id) === mine)
    .sort((a, b) => Number(chapterOf(b.id) === mine) - Number(chapterOf(a.id) === mine));
  const picker = picking && (
    <span className="story-pick">
      <Select
        size="sm"
        value=""
        placeholder={end ? "接着播本章的哪一幕" : "接到哪一幕"}
        ariaLabel={`「${title}」走完接到哪一幕`}
        options={targets.map((n) => ({ value: n.id, label: titleOf(n.id) }))}
        onChange={(to) => {
          onConnect(node.id, to);
          setPicking(false);
        }}
      />
      <button type="button" className="route-text-btn" onClick={() => setPicking(false)}>
        取消
      </button>
      {targets.length === 0 && <small>本章没有别的幕可接</small>}
    </span>
  );

  const pic = <span className="story-pic">{shot?.thumbUrl ? <img src={shot.thumbUrl} alt="" loading="lazy" /> : <IslandIcon name="image" size={18} />}</span>;
  const text = (
    <span className="story-text">
      <span>
        <strong>{title}</strong>
        {tags}
      </span>
      <small>{shot?.intent || "还没写这一幕讲什么"}</small>
    </span>
  );
  const menu = <IslandMenu icon="more" ariaLabel={`「${title}」更多操作`} chevron={false} align="end" direction={up ? "up" : "down"} items={items} />;
  const nowhere = !ending && !end && ways.length === 0;
  const chip = (w: Way) => (
    <button key={w.key} type="button" className={`story-way${w.asleep ? " asleep" : ""}`} title={w.title ?? "改这条去向"} onClick={w.onClick}>
      {(w.when || phone) && <em>{w.when ?? "接着"}</em>}
      <IslandIcon name="arrow" size={14} />
      <b>{w.target}</b>
      {phone && <IslandIcon name="next" size={14} className="story-way-go" />}
    </button>
  );
  const endChip = end && (
    <button type="button" className={`story-way ${endText ? "route" : "bad"}`} title="在「章节路线」里接" onClick={() => onRoute(end.chapter)}>
      <IslandIcon name={endText ? "route" : "warning"} size={14} />
      <b>{endText ?? "走到这里没有地方可去"}</b>
      {phone && <IslandIcon name="next" size={14} className="story-way-go" />}
    </button>
  );
  const nothing = nowhere && (
    <button type="button" className="story-way bad" onClick={() => setPicking(true)}>
      <IslandIcon name="warning" size={14} />
      <b>还没接下一幕</b>
      {phone && <IslandIcon name="next" size={14} className="story-way-go" />}
    </button>
  );
  const shown = (
    <>
      {ways.map(chip)}
      {endChip}
      {!picking && nothing}
      {picker}
    </>
  );

  if (phone)
    return (
      <li id={`story-row-${node.id}`} className="story-row">
        <div>
          <button type="button" className="story-head" onClick={open} aria-label={`打开「${title}」`}>
            {pic}
            {text}
          </button>
          {menu}
        </div>
        {!ending && <div className="story-ways">{shown}</div>}
      </li>
    );
  return (
    <li id={`story-row-${node.id}`} className="story-row">
      <span className="story-index">{index}</span>
      {pic}
      {text}
      <div className="story-ways">
        {ending ? <span className="story-over">故事到这里结束</span> : shown}
        {!ending && !end && !picking && !nowhere && (
          <button type="button" className="story-plus" aria-label={`给「${title}」再接一个去向`} title="再接一个去向" onClick={() => setPicking(true)}>
            <IslandIcon name="plus" size={14} />
          </button>
        )}
      </div>
      <button type="button" className="graph-btn" onClick={open}>
        打开
      </button>
      {menu}
    </li>
  );
}

export function Tag({ tone, icon, text }: { tone: "start" | "end" | "ending" | "warn"; icon?: "entry" | "flag"; text: ReactNode }) {
  return (
    <span className={`story-tag ${tone}`}>
      {icon && <IslandIcon name={icon} size={12} />}
      {text}
    </span>
  );
}
