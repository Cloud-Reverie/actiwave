"use client";

/**
 * 章节路线上一站的设置(ADR-097):玩家看到的图和一句话、从哪里来、什么时候开、从哪一幕开始、走完去哪。
 * 改了就由页面自动存;写法上只说玩家会遇到什么,不提节点、连线这些词。
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { ShotSummary } from "@actiwave/api";
import { chapterShots, entryCandidates, type Condition, type RouteStop, type VariableDecl } from "@actiwave/dsl";
import type { OrderNote, StopCoverage, StopLoss } from "@actiwave/runtime-core";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";
import { Tabs } from "@/components/tabs";
import { problemHref } from "@/lib/play-problems";
import { AssetPickerOverlay } from "../codex/asset-picker";
import { coverFrames, type EntityName } from "../graph/chapter-view";
import { ConditionRows } from "./condition-rows";
import { reachText, shotLookup, type RouteContext, type StopCard } from "./route-view";
import { lossLines } from "./walk-view";

type StopPatch = { [K in keyof RouteStop]?: RouteStop[K] | undefined };

export interface StopPanelProps {
  projectId: string;
  stop: RouteStop;
  card: StopCard;
  cards: ReadonlyMap<string, StopCard>;
  ctx: RouteContext;
  variables: readonly VariableDecl[];
  titleOf: (key: string) => string;
  entityName: EntityName;
  cover: StopCoverage | undefined;
  /** 刚改过,够不够得到还没重新算完:先淡着放上一次的 */
  stale: boolean;
  /** 剧情里直接跳去别的章的:走到这几幕时,不回选路页 */
  jumps: ReadonlyArray<{ to: string; shots: string[] }>;
  /** 先后能自己挑,这一章却把一个数设死了 */
  notes: readonly OrderNote[];
  onPatch: (patch: StopPatch, key?: string) => void;
  onPicture: (assetId: string, url: string | null) => void;
  onLink: (from: string, to: string) => void;
  onUnlink: (from: string, to: string) => void;
  onOpenStop: (chapter: string) => void;
  /** 从这一章试玩;故事还没接完、读不出来时不能 */
  onPlayFrom: () => void;
  canPlayFrom: boolean;
  onRemove: () => void;
}

/** 名字下面那一行:「8 幕 · 2 种走完的方式」「4 幕 · 特殊章节」 */
export function stopSubtitle(stop: RouteStop, card: StopCard): string {
  if (card.scenes === 0) return "还没有分镜";
  const tail = stop.condition ? "特殊章节" : card.exits > 1 ? `${card.exits} 种走完的方式` : card.first ? "故事从这里开始" : card.ending ? "通向结局" : "";
  return `${card.scenes} 幕${tail ? ` · ${tail}` : ""}`;
}

function Block({ title, action, tone, children }: { title: string; action?: ReactNode; tone?: "gate"; children: ReactNode }) {
  return (
    <section className={`route-block${tone ? ` ${tone}` : ""}`} aria-label={title}>
      <h4>
        <span>{title}</span>
        {action}
      </h4>
      {children}
    </section>
  );
}

export function StopPanel({ projectId, stop, card, cards, ctx, variables, titleOf, entityName, cover, stale, jumps, notes, onPatch, onPicture, onLink, onUnlink, onOpenStop, onPlayFrom, canPlayFrom, onRemove }: StopPanelProps) {
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState(false);
  const shotOf = shotLookup(ctx.shots);
  const shotTitle = (id: string) => ctx.shots.find((s: ShotSummary) => s.id === id)?.title || id;
  const name = (chapter: string) => cards.get(chapter)?.title ?? "已删除的章";
  const frames = coverFrames(stop.chapter, ctx.shots);
  const scenes = chapterShots(ctx.graph, stop.chapter, shotOf);
  const likely = entryCandidates(ctx.graph, stop.chapter, shotOf);
  // 没有别的连线接进来的几幕排前面:多半就是开头
  const entries = [...likely, ...scenes.filter((s) => !likely.includes(s))];
  const reach = stop.condition ? reachText(cover, titleOf) : null;
  const linkable = [...cards.values()].filter((c) => c.chapter !== stop.chapter && !c.first && !card.after.includes(c.chapter));
  const setCondition = (condition: Condition | undefined) =>
    onPatch(condition ? { condition } : { condition: undefined, lockedDisplay: undefined, lockedHint: undefined }, "condition");

  return (
    <div className="route-panel-body">
      <section className="route-look" aria-label="玩家看到的图和一句话">
        <span className="route-look-pic">{card.pictureUrl ? <img src={card.pictureUrl} alt="" /> : <IslandIcon name="image" size={22} />}</span>
        <div>
          <h4>玩家看到的图和一句话</h4>
          <p className={stop.teaser ? undefined : "muted"}>{stop.teaser || "还没写，选路页上只有名字和图。"}</p>
        </div>
        <button type="button" className="route-icon-btn framed" aria-label="改图和一句话" aria-expanded={editing} onClick={() => setEditing((v) => !v)}>
          <IslandIcon name={editing ? "check" : "rename"} size={16} />
        </button>
        {editing && (
          <div className="route-look-edit">
            <label>
              一句话
              <textarea
                className="graph-panel-textarea"
                rows={2}
                maxLength={60}
                autoFocus
                value={stop.teaser ?? ""}
                placeholder="让玩家想去看看，比如：珊瑚底下压着两艘失踪多年的船。"
                onChange={(e) => onPatch({ teaser: e.target.value.replace(/\n/g, "") || undefined }, `teaser:${stop.chapter}`)}
              />
              <small>{(stop.teaser ?? "").length}/60</small>
            </label>
            {frames.length > 0 && (
              <div className="route-frames" role="group" aria-label="用本章某一幕的画面">
                {frames.map((f) => (
                  <button key={f.id} type="button" aria-pressed={stop.picture?.assetId === f.thumbAsset} title={f.title || f.id} onClick={() => onPicture(f.thumbAsset, f.thumbUrl)}>
                    <img src={f.thumbUrl} alt={f.title || f.id} loading="lazy" />
                  </button>
                ))}
              </div>
            )}
            <div className="route-row">
              <button type="button" className="graph-btn" onClick={() => setPicking(true)}>
                从资产库选
              </button>
              {stop.picture && (
                <button type="button" className="graph-btn" onClick={() => onPatch({ picture: undefined })}>
                  恢复自动取图
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <Block title="从哪里能来">
        {card.first ? (
          <p className="route-hint">故事从这一章开始，不用选。</p>
        ) : card.before.length === 0 ? (
          <p className="route-hint warn">还没有哪一章接到这里。在图上从别的章右边的圆点拉过来，或打开那一章，在「走完以后能去」里加上它。</p>
        ) : (
          <div className="route-chips">
            {card.before.map((c) => (
              <button key={c} type="button" className="route-chip" onClick={() => onOpenStop(c)}>
                {name(c)}
              </button>
            ))}
            {card.before.length < 2 ? (
              <span>走完以后</span>
            ) : (
              <Select
                size="sm"
                ariaLabel="走完几处才能来"
                value={stop.open === "all" || (stop.open ?? 1) >= card.before.length ? "all" : String(stop.open ?? 1)}
                onChange={(v) => onPatch({ open: v === "all" ? "all" : v === "1" ? undefined : Number(v) })}
                options={[
                  { value: "1", label: "走完任意 1 处就开" },
                  ...Array.from({ length: Math.max(0, card.before.length - 2) }, (_, i) => ({ value: String(i + 2), label: `走完任意 ${i + 2} 处才开` })),
                  { value: "all", label: `走完全部 ${card.before.length} 处才开` },
                ]}
              />
            )}
          </div>
        )}
      </Block>

      {!card.first && (
        <Block title="开启条件" {...(stop.condition ? { tone: "gate" as const } : {})}>
          <ConditionRows value={stop.condition} variables={variables} chapters={ctx.chapters.filter((c) => c.id !== stop.chapter)} titleOf={titleOf} entityName={entityName} onChange={setCondition} />
          {!stop.condition && <p className="route-hint">不加条件，走到这一步就能去。</p>}
          {reach && (
            <p className={`route-reach ${reach.tone}${stale ? " stale" : ""}`} aria-busy={stale}>
              <IslandIcon name={reach.tone === "ok" ? "check" : reach.tone === "bad" ? "warning" : "info"} size={16} />
              <span>{reach.text}</span>
            </p>
          )}
        </Block>
      )}

      {stop.condition && (
        <Block title="条件没到的时候">
          <Tabs<"disable" | "hide">
            label="条件没到的时候"
            size="sm"
            stretch
            value={stop.lockedDisplay ?? "disable"}
            onChange={(v) => onPatch({ lockedDisplay: v === "hide" ? "hide" : undefined })}
            items={[
              { value: "disable", label: "显示，但锁着" },
              { value: "hide", label: "完全不显示" },
            ]}
          />
          {stop.lockedDisplay === "hide" ? (
            <p className="route-hint">玩家不知道有这一章，条件到了才出现。</p>
          ) : (
            <label className="route-field">
              锁着时给玩家的提示
              <input
                maxLength={60}
                value={stop.lockedHint ?? ""}
                placeholder="不写就显示「现在还去不了」"
                onChange={(e) => onPatch({ lockedHint: e.target.value || undefined }, `hint:${stop.chapter}`)}
              />
            </label>
          )}
        </Block>
      )}

      <Block title="本章从哪一幕开始">
        {scenes.length === 0 ? (
          <p className="route-hint warn">这条线上还没有归这一章的分镜。先到「画布」里加，或在分镜的信息里选这一章。</p>
        ) : (
          <Select value={card.entry ?? ""} ariaLabel="本章从哪一幕开始" placeholder="选一幕" onChange={(entry) => onPatch({ entry })} options={entries.map((s) => ({ value: s, label: shotTitle(s) }))} />
        )}
      </Block>

      <Block title="走完以后能去">
        {card.after.length > 0 && (
          <div className="route-chips">
            {card.after.map((c) => (
              <span key={c} className="route-chip with-x">
                <button type="button" onClick={() => onOpenStop(c)}>
                  {name(c)}
                </button>
                <button type="button" aria-label={`不再接到「${name(c)}」`} onClick={() => onUnlink(stop.chapter, c)}>
                  <IslandIcon name="close" size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {card.after.length === 0 && (
          <p className={`route-hint${card.exits > 0 ? " warn" : ""}`}>{card.exits > 0 ? "走完还没有地方可去，玩家会卡在这里。" : card.ending ? "这一章走到结局，不用再接。" : "还没接到别的章。"}</p>
        )}
        {linkable.length > 0 && (
          <Select value="" placeholder="接到…" ariaLabel="再接一章" onChange={(to) => onLink(stop.chapter, to)} options={linkable.map((c) => ({ value: c.chapter, label: c.title }))} />
        )}
        {jumps.map((j) => (
          <p key={j.to} className="route-hint">
            {j.shots.map((s) => `「${shotTitle(s)}」`).join("")}里有剧情直接去「{name(j.to)}」，走到那里不会回选路页。
          </p>
        ))}
      </Block>

      {cover?.loss && <LossBlock projectId={projectId} loss={cover.loss} stale={stale} titleOf={titleOf} shotTitle={shotTitle} chapterTitle={name} chapterOf={(s) => shotOf(s)?.chapter} onOpenStop={onOpenStop} />}

      {notes.map((n) => (
        <p key={n.title} className="route-hint warn">
          {n.title}。{n.detail}{" "}
          <Link className="text-link" href={problemHref(projectId, n.target)}>
            {n.action}
          </Link>
        </p>
      ))}

      <div className="route-row route-stop-actions">
        <button type="button" className="graph-btn" disabled={!canPlayFrom} title={canPlayFrom ? undefined : "故事还没接完，先看左下角差在哪"} onClick={onPlayFrom}>
          <IslandIcon name="play" size={16} />
          {card.first ? "从头试玩" : "从这一章试玩"}
        </button>
        {!card.first && (
          <button type="button" className="graph-btn danger" onClick={onRemove}>
            移出路线
          </button>
        )}
      </div>
      {picking && (
        <AssetPickerOverlay
          projectId={projectId}
          title={`给「${card.title}」挑一张图`}
          hint="玩家挑下一章时看到的图，横的更合适。也可以把图片直接拖进来上传。"
          onClose={() => setPicking(false)}
          onPick={(file) => {
            setPicking(false);
            onPicture(file.assetId, file.url);
          }}
        />
      )}
    </div>
  );
}

/** 玩家不来这里,后面会少什么:每种选法都算过,自动找出来的 */
function LossBlock({ projectId, loss, stale, titleOf, shotTitle, chapterTitle, chapterOf, onOpenStop }: {
  projectId: string;
  loss: StopLoss;
  stale: boolean;
  titleOf: (key: string) => string;
  shotTitle: (shot: string) => string;
  chapterTitle: (chapter: string) => string;
  chapterOf: (shot: string) => string | undefined;
  onOpenStop: (chapter: string) => void;
}) {
  const lines = lossLines(loss, { shot: shotTitle, chapter: chapterTitle, chapterOf });
  const helps = loss.helps.map(titleOf).join("、");
  return (
    <section className={`route-loss${stale ? " stale" : ""}`} aria-label="玩家不来这里，后面会少什么" aria-busy={stale}>
      <h4>玩家不来这里，后面会少什么</h4>
      {loss.must ? (
        <p className="route-hint">谁都会经过这一章，错不过。</p>
      ) : lines.length === 0 ? (
        <p className="route-hint">什么也不少。{helps ? `这一章会改「${helps}」，后面用得到，不过别的章也补得上。` : "玩家不来，后面的剧情和选项都一样。"}</p>
      ) : (
        <>
          <ul>
            {lines.map((l) => {
              const target = l.target;
              return (
                <li key={`${l.icon}${l.title}${l.text}`}>
                  <IslandIcon name={l.icon} size={16} />
                  <div>
                    {"shot" in target ? (
                      <Link href={`/create/projects/${projectId}/graph/shot/${encodeURIComponent(target.shot)}`}>{l.title}</Link>
                    ) : (
                      <button type="button" onClick={() => onOpenStop(target.chapter)}>
                        {l.title}
                      </button>
                    )}
                    <p>{l.text}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="route-hint">按后面用到的变量自动找出来，不用自己记。</p>
        </>
      )}
    </section>
  );
}
