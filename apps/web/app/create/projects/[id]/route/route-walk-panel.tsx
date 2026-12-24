"use client";

/** 「走一遍」右边的面板(ADR-097 第三期):数值现在是多少、走过哪几章、接下来能去哪。点哪章就当玩家去了哪章 */
import { useMemo } from "react";
import type { RouteWalk, RouteWalker, WalkStep } from "@actiwave/runtime-core";
import { IslandIcon } from "@/components/icons";
import { Select } from "@/components/select";
import { Tabs } from "@/components/tabs";
import type { StopCard } from "./route-view";
import { keepSteps, lockNeed, stepDials, turnDial } from "./walk-view";

/** 几项以内并排放,再多换成下拉 */
const INLINE = 3;

export interface WalkPanelProps {
  walker: RouteWalker;
  walk: RouteWalk;
  cards: ReadonlyMap<string, StopCard>;
  titleOf: (key: string) => string;
  shotTitle: (shot: string) => string;
  onWalk: (steps: WalkStep[]) => void;
}

export function WalkPanel({ walker, walk, cards, titleOf, shotTitle, onWalk }: WalkPanelProps) {
  const { gates, reads } = walker;
  const title = (c: string) => cards.get(c)?.title ?? "开头";
  const vars = walk.state.vars;
  const kept = useMemo(() => keepSteps(walk.steps, reads), [walk.steps, reads]);
  const go = (chapter: string) => onWalk([...kept, { chapter }]);
  const next = walk.stops.filter((s) => s.state === "open" || s.state === "locked" || s.state === "unready");
  const missed = walk.stops.filter((s) => s.state === "missed");
  let walked = 0;

  return (
    <div className="route-panel-body route-walk">
      {gates.length > 0 && (
        <dl className="walk-gates">
          {gates.map((k) => (
            <div key={k}>
              <dt>{titleOf(k)}</dt>
              <dd>{typeof vars[k] === "boolean" ? (vars[k] ? "是" : "否") : String(vars[k] ?? "")}</dd>
            </div>
          ))}
        </dl>
      )}
      <ol className="walk-steps">
        {walk.steps.map((step, i) => {
          const dials = stepDials(step, reads, walked, { variable: titleOf, shot: shotTitle, chapter: title });
          const at = walked;
          walked += 1 + step.carried.length;
          const turn = (key: string, value: string) => onWalk(kept.map((s, n) => (n === i ? { ...s, mark: turnDial(step, reads, at, key, value) } : s)));
          return (
            <li key={`${i}:${step.chapter}`}>
              <i aria-hidden>{at + 1}</i>
              <div>
                <strong>{title(step.chapter)}</strong>
                {dials.map((d) => (
                  <div key={d.key} className={`walk-dial${d.options.length > INLINE || d.key === "where" ? " wide" : ""}`}>
                    <span>{d.label}</span>
                    {d.options.length > INLINE || d.key === "where" ? (
                      <Select size="sm" ariaLabel={d.label} value={d.value} onChange={(v) => turn(d.key, v)} options={d.options} />
                    ) : (
                      <Tabs label={d.label} size="sm" value={d.value} onChange={(v) => turn(d.key, v)} items={d.options} />
                    )}
                  </div>
                ))}
                {step.carried.length > 0 && <p className="route-hint">剧情从这里直接去了「{step.carried.map(title).join("」「")}」。</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {walk.dropped.length > 0 && <p className="route-hint warn">改了前面以后，「{walk.dropped.map(title).join("」「")}」走不成了，先收回。</p>}
      {walk.ending !== undefined ? (
        <p className={`route-reach ${walk.ending ? "ok" : "bad"}`}>
          <IslandIcon name={walk.ending ? "flag" : "warning"} size={16} />
          <span>{walk.ending ? `走到结局「${shotTitle(walk.ending)}」。` : "走到这里，一章都去不了，玩家会卡住。"}</span>
        </p>
      ) : (
        <section className="walk-next" aria-label="接下来">
          <h4>接下来</h4>
          {next.map((s) => {
            const card = cards.get(s.chapter);
            const open = s.state === "open";
            return (
              <div key={s.chapter} className={open ? "walk-go" : "walk-go locked"}>
                <span className="walk-pic">{card?.pictureUrl ? <img src={card.pictureUrl} alt="" /> : <IslandIcon name="image" size={16} />}</span>
                <span>
                  <strong>{title(s.chapter)}</strong>
                  {s.state === "open" && s.closes.length > 0 && <small>去了以后，另外 {s.closes.length} 章就错过了</small>}
                  {s.state === "locked" && (
                    <small>
                      {lockNeed(s.condition, vars, titleOf)}
                      {s.hidden && "，玩家看不到它"}
                    </small>
                  )}
                  {s.state === "unready" && <small>没选从哪一幕开始，玩家去不了</small>}
                </span>
                {open ? (
                  <button type="button" className="graph-btn" onClick={() => go(s.chapter)}>
                    去这里
                  </button>
                ) : (
                  <IslandIcon name="lock" size={16} />
                )}
              </div>
            );
          })}
        </section>
      )}
      {missed.length > 0 && <p className="route-hint">这一趟错过了：{missed.map((s) => title(s.chapter)).join("、")}</p>}
    </div>
  );
}

export function WalkFoot({ walk, walker, onWalk, onPlay }: Pick<WalkPanelProps, "walk" | "walker" | "onWalk"> & { onPlay: () => void }) {
  const kept = keepSteps(walk.steps, walker.reads);
  const alone = kept.length <= 1;
  return (
    <>
      <button type="button" className="graph-btn" disabled={alone} onClick={() => onWalk(kept.slice(0, -1))}>
        <IslandIcon name="undo" size={16} />
        退一步
      </button>
      <button type="button" className="graph-btn" disabled={alone} onClick={() => onWalk([])}>
        从头走
      </button>
      <button type="button" className="graph-btn primary" disabled={walk.ending !== undefined} title={walk.ending !== undefined ? "已经走到头了，退一步再试玩" : "打开试玩，之前几章当作已经这样玩过"} onClick={onPlay}>
        <IslandIcon name="play" size={16} />
        从这里试玩
      </button>
    </>
  );
}
