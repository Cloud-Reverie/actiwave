"use client";

import { useMemo, useState } from "react";
import type { Graph, GraphNode } from "@actiwave/dsl";
import type { ShotSummary } from "@actiwave/api";
import { Select } from "@/components/select";

type ContentNode = Extract<GraphNode, { kind: "shot" | "ending" }>;

/**
 * 剧情分支的大纲视图(ADR-052):手机竖屏的默认视图,其它档位可切换。
 * 与画布共用同一份编辑副本与保存协议——这里只读 graph,改动全部回调给分支图页面。
 * 顺序:从「开始」按连线广度优先;连不到的节点放在最后「未接入」。
 */
export function OutlineView({
  graph,
  shots,
  edgeKeys,
  nodeTitle,
  onOpen,
  onEdit,
  onEditEdge,
  onConnect,
  onDelete,
  chapterOf,
}: {
  graph: Graph;
  shots: ShotSummary[];
  /** 与 graph.edges 下标一一对应的稳定键(连线编辑面板用) */
  edgeKeys: string[];
  nodeTitle: (nodeId: string) => string;
  onOpen: (shotId: string, rect: DOMRect) => void;
  onEdit: (shotId: string) => void;
  onEditEdge: (edgeKey: string) => void;
  onConnect: (from: string, to: string) => void;
  onDelete: (nodeId: string) => void;
  /** 章节(ADR-064 E2):节点所属章的色点与名字;null = 未分章;没有章节时缺省 */
  chapterOf?: Record<string, { color: string; label: string } | null>;
}) {
  const [adding, setAdding] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const intentOf = useMemo(() => new Map(shots.map((s) => [s.id, s.intent])), [shots]);

  const { start, ordered, ending, orphan } = useMemo(() => {
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const start = graph.nodes.find((n) => n.kind === "start");
    const seen = new Set<string>();
    const order: GraphNode[] = [];
    const queue = start ? [start.id] : [];
    while (queue.length) {
      const nid = queue.shift()!;
      if (seen.has(nid)) continue;
      seen.add(nid);
      const n = byId.get(nid);
      if (!n) continue;
      order.push(n);
      for (const e of graph.edges) if (e.from === nid && !seen.has(e.to)) queue.push(e.to);
    }
    const reached = order.filter((n): n is ContentNode => n.kind !== "start");
    return {
      start,
      ordered: reached.filter((n) => n.kind === "shot"),
      ending: reached.filter((n) => n.kind === "ending"),
      orphan: graph.nodes.filter(
        (n): n is ContentNode => n.kind !== "start" && !seen.has(n.id),
      ),
    };
  }, [graph]);

  const outgoing = (nid: string) =>
    graph.edges
      .map((e, i) => ({ e, key: edgeKeys[i]! }))
      .filter(({ e }) => e.from === nid);
  const targets = graph.nodes.filter((n) => n.kind !== "start");

  const card = (n: ContentNode, index: number | null) => {
    const outs = outgoing(n.id);
    const isEnding = n.kind === "ending";
    return (
      <article key={n.id} className={`outline-node${isEnding ? " ending" : ""}`}>
        <header>
          {index !== null && <span className="outline-index">{String(index + 1).padStart(2, "0")}</span>}
          <div className="outline-title">
            <strong>{nodeTitle(n.id).replace(/^结局「(.*)」$/, "$1")}</strong>
            <small>
              {isEnding ? "结局" : "分镜"}
              {intentOf.get(n.shot) ? ` · ${intentOf.get(n.shot)}` : ""}
            </small>
            {chapterOf && n.id in chapterOf && (
              <span className={`outline-chapter${chapterOf[n.id] ? "" : " loose"}`}>
                {chapterOf[n.id] && <i aria-hidden="true" style={{ background: chapterOf[n.id]!.color }} />}
                {chapterOf[n.id]?.label ?? "未分章"}
              </span>
            )}
          </div>
          <button
            type="button"
            className="graph-btn primary"
            onClick={(e) => onOpen(n.shot, e.currentTarget.getBoundingClientRect())}
          >
            打开
          </button>
          <button
            type="button"
            className="graph-btn outline-more"
            aria-label={`${nodeTitle(n.id)}更多操作`}
            aria-expanded={menu === n.id}
            onClick={() => setMenu(menu === n.id ? null : n.id)}
          >
            ⋯
          </button>
        </header>
        {menu === n.id && (
          <div className="outline-menu">
            <button type="button" className="graph-btn" onClick={() => (setMenu(null), onEdit(n.shot))}>
              改名与简介
            </button>
            <button
              type="button"
              className="graph-btn danger"
              onClick={() => (setMenu(null), onDelete(n.id))}
            >
              从分支图移除
            </button>
          </div>
        )}
        {!isEnding && (
          <ul className="outline-edges">
            {outs.map(({ e, key }) => (
              <li key={key}>
                <button type="button" onClick={() => onEditEdge(key)}>
                  <span className="outline-edge-label">
                    {e.label ? `选「${e.label}」` : e.guard ? "满足条件时" : "默认"}
                  </span>
                  <span aria-hidden>→</span>
                  <span className="outline-edge-target">{nodeTitle(e.to)}</span>
                </button>
              </li>
            ))}
            <li>
              {adding === n.id ? (
                <div className="outline-add">
                  <Select
                    value=""
                    ariaLabel="连到哪一个分镜或结局"
                    options={[
                      { value: "", label: "连到…" },
                      ...targets
                        .filter((t) => t.id !== n.id && !outs.some(({ e }) => e.to === t.id))
                        .map((t) => ({ value: t.id, label: nodeTitle(t.id) })),
                    ]}
                    onChange={(to) => {
                      if (to) onConnect(n.id, to);
                      setAdding(null);
                    }}
                  />
                  <button type="button" className="graph-btn" onClick={() => setAdding(null)}>
                    取消
                  </button>
                </div>
              ) : (
                <button type="button" className="outline-add-edge" onClick={() => setAdding(n.id)}>
                  ＋ 添加去向
                </button>
              )}
            </li>
          </ul>
        )}
      </article>
    );
  };

  return (
    <div className="outline-view">
      {start && (
        <p className="outline-start">
          <span aria-hidden>▶</span> 开始
          {outgoing(start.id).length > 0 && ` → ${outgoing(start.id).map(({ e }) => nodeTitle(e.to)).join("、")}`}
          {outgoing(start.id).length === 0 && (
            <button type="button" className="outline-add-edge" onClick={() => setAdding(start.id)}>
              ＋ 连到第一个分镜
            </button>
          )}
        </p>
      )}
      {start && adding === start.id && (
        <div className="outline-add">
          <Select
            value=""
            ariaLabel="开始后进入哪一个分镜"
            options={[
              { value: "", label: "连到…" },
              ...targets.map((t) => ({ value: t.id, label: nodeTitle(t.id) })),
            ]}
            onChange={(to) => {
              if (to) onConnect(start.id, to);
              setAdding(null);
            }}
          />
        </div>
      )}
      {ordered.map((n, i) => card(n, i))}
      {ending.length > 0 && <h3 className="outline-group">结局</h3>}
      {ending.map((n) => card(n, null))}
      {orphan.length > 0 && (
        <>
          <h3 className="outline-group">未接入(从开始走不到)</h3>
          {orphan.map((n) => card(n, null))}
        </>
      )}
      {graph.nodes.length <= 1 && (
        <p className="hint">还没有分镜。点上方「＋ 分镜」开始搭建。</p>
      )}
    </div>
  );
}
