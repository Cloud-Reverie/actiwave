"use client";

/** 从任意一章开始试玩(ADR-097 第三期):先说好玩家之前怎么走过来的,数值照那样走自动填好,也能自己改 */
import { useMemo, useState } from "react";
import { varKeyOf, type VariableDecl, type VarValue } from "@actiwave/dsl";
import { enterChapter, type Arrival, type EngineState, type PlayBundle, type RouteWalker } from "@actiwave/runtime-core";
import { IslandIcon } from "@/components/icons";
import { Modal } from "@/components/modal";
import { Select } from "@/components/select";
import type { StopCard } from "./route-view";
import { arrivalNote } from "./walk-view";

type Way = "short" | "full" | "mine";

export function PlayFromDialog({ chapter, walker, bundle, cards, variables, titleOf, onPlay, onClose }: {
  chapter: string;
  walker: RouteWalker;
  bundle: PlayBundle;
  cards: ReadonlyMap<string, StopCard>;
  variables: readonly VariableDecl[];
  titleOf: (key: string) => string;
  onPlay: (state: EngineState) => void;
  onClose: () => void;
}) {
  const title = (c: string) => cards.get(c)?.title ?? "开头";
  const short = useMemo(() => walker.shortest(chapter), [walker, chapter]);
  const full = useMemo(() => walker.fullest(chapter), [walker, chapter]);
  const [way, setWay] = useState<Way>("short");
  const [through, setThrough] = useState<string[]>([]);
  /** 自己改过的数值;换一条路就按那条路重新填 */
  const [typed, setTyped] = useState<Record<string, VarValue>>({});
  const mine = useMemo(() => walker.arrive(chapter, through), [walker, chapter, through]);
  const arrival: Arrival | null = way === "short" ? short : way === "full" ? full : mine.arrival;
  const chapters = way === "mine" ? mine.chapters : (arrival?.chapters ?? []);
  const switchTo = (next: Way) => {
    setWay(next);
    setTyped({});
  };
  const put = (next: string[]) => {
    setThrough(next);
    setTyped({});
  };
  const count = (a: Arrival | null) => (a ? a.chapters.length - 1 : 0);
  const start = () => {
    const state = arrival && enterChapter({ ...arrival.state, vars: { ...arrival.state.vars, ...typed } }, bundle, chapter)?.state;
    if (state) onPlay(state);
  };

  return (
    <Modal title={`从「${title(chapter)}」开始试玩`} width={700} titleClassName="play-from-title" onClose={onClose}>
      {!short ? (
        <p className="route-hint">玩家现在怎么走都到不了这一章，所以还不知道来之前该是什么样子。先把它接上，或放宽开启条件。</p>
      ) : (
        <div className="play-from">
          <section aria-label="当作玩家之前这样走过来">
            <h5>当作玩家之前这样走过来</h5>
            <div className="play-from-ways" role="group" aria-label="之前怎么走">
              {(
                [
                  ["short", "最短的一条", count(short) === 0 ? "从开头直接过来" : `只去了 ${count(short)} 处`],
                  ["full", "能去的都去了", `${full!.chapters.length} 章全走过`],
                  ["mine", "自己挑", "一章一章点"],
                ] as const
              ).map(([key, label, note]) => (
                <button key={key} type="button" aria-pressed={way === key} onClick={() => switchTo(key)}>
                  <strong>{label}</strong>
                  <small>{note}</small>
                </button>
              ))}
            </div>
            <div className="play-from-path">
              {chapters.map((c) => (
                <span key={c}>
                  <b>
                    {cards.get(c)?.pictureUrl && <img src={cards.get(c)!.pictureUrl} alt="" />}
                    {title(c)}
                  </b>
                  <IslandIcon name="next" size={16} />
                </span>
              ))}
              <em className={arrival ? undefined : "far"}>{title(chapter)}</em>
            </div>
            {way === "mine" && (
              <div className="route-chips">
                {mine.next.length > 0 && <span>先再去：</span>}
                {mine.next.map((c) => (
                  <button key={c} type="button" className="route-chip" onClick={() => put([...mine.chapters.slice(1), c])}>
                    {title(c)}
                  </button>
                ))}
                {mine.chapters.length > 1 && (
                  <button type="button" className="route-text-btn" onClick={() => put(mine.chapters.slice(1, -1))}>
                    退一步
                  </button>
                )}
                {!arrival && <span className="warn">这样走，「{title(chapter)}」还没开。</span>}
              </div>
            )}
          </section>
          {arrival && walker.reads.length > 0 && (
            <section aria-label="到这一章时的数值">
              <h5>到这一章时的数值</h5>
              <div className="play-from-vars">
                {walker.reads.map((k) => {
                  const decl = variables.find((v) => varKeyOf(v.entity, v.key) === k);
                  const value = typed[k] ?? arrival.state.vars[k];
                  const put = (v: VarValue) => setTyped((t) => ({ ...t, [k]: v }));
                  return (
                    <div key={k}>
                      <span>
                        <strong>{titleOf(k)}</strong>
                        <small>{arrivalNote(arrival.vars[k])}</small>
                      </span>
                      {typeof value === "boolean" ? (
                        <Select size="sm" ariaLabel={titleOf(k)} value={value ? "yes" : "no"} onChange={(v) => put(v === "yes")} options={[{ value: "yes", label: "是" }, { value: "no", label: "否" }]} />
                      ) : typeof value === "number" ? (
                        <input type="number" aria-label={titleOf(k)} value={value} min={decl?.min} max={decl?.max} onChange={(e) => put(Math.min(decl?.max ?? Infinity, Math.max(decl?.min ?? -Infinity, Number(e.target.value) || 0)))} />
                      ) : (
                        <input aria-label={titleOf(k)} value={String(value ?? "")} maxLength={100} onChange={(e) => put(e.target.value)} />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}
      <footer className="play-from-foot">
        <span>试玩不会算进探索进度</span>
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          取消
        </button>
        <button type="button" className="btn btn-primary" disabled={!arrival} onClick={start}>
          <IslandIcon name="play" size={16} />
          开始试玩
        </button>
      </footer>
    </Modal>
  );
}
