"use client";

/** 编辑弹层里的版式零件(分镜页和「人物与场景」共用):低频设置列表、中栏的一块、两边都改过时的选择框 */
import { useState, type ReactNode } from "react";

export interface LowRow {
  key: string;
  label: string;
  value: ReactNode;
  /** 点开后的编辑;缺省 = 只读,不带箭头、点不开 */
  editor?: ReactNode;
  /** 有待处理问题 */
  issue?: boolean;
  /** 有冲突 */
  conflict?: boolean;
}

/** 低频设置:一行一项,点开就地修改,一次只展开一项 */
export function LowList({ rows, title = "设置" }: { rows: readonly LowRow[]; title?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="shc-sec">
      <h4 className="shc-sec-title">{title}</h4>
      <ul className="shc-low">
        {rows.map((r) => {
          const expanded = open === r.key && r.editor !== undefined;
          return (
            <li key={r.key} className={expanded ? "open" : undefined}>
              {r.editor !== undefined ? (
                <button type="button" className="shc-low-row" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.key)}>
                  <span className="shc-low-label">{r.label}</span>
                  <span className="shc-low-value">{r.value}</span>
                  {(r.issue || r.conflict) && <span className={`shc-low-dot${r.conflict ? " conflict" : ""}`} aria-label={r.conflict ? "有冲突" : "有待处理问题"} />}
                  <span className="shc-low-chev" aria-hidden>
                    ›
                  </span>
                </button>
              ) : (
                <div className="shc-low-row static">
                  <span className="shc-low-label">{r.label}</span>
                  <span className="shc-low-value">{r.value}</span>
                </div>
              )}
              {expanded && <div className="shc-low-editor">{r.editor}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 中栏的一块 */
export function Section({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`shc-sec${className ? ` ${className}` : ""}`}>
      <div className="shc-sec-head">
        <h4 className="shc-sec-title">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** 同一个字段在别处也改了:并排显示两个值,选一个 */
export function ConflictChoice({ label, mine, theirs, onMine, onTheirs }: { label: string; mine: string; theirs: string; onMine: () => void; onTheirs: () => void }) {
  return (
    <div className="shc-conflict" role="alert">
      <span className="shc-conflict-tag">「{label}」在别处也改了</span>
      <p className="shc-conflict-note">另一个标签页或 AI 小秘书改了同一处。别的字段已经自动合并，只有这一处要你选。</p>
      <div className="shc-conflict-pair">
        <div>
          <span className="shc-conflict-who">你这里的</span>
          <p className="shc-conflict-value">{mine}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onMine}>
            用这个
          </button>
        </div>
        <div>
          <span className="shc-conflict-who">别处改成的</span>
          <p className="shc-conflict-value">{theirs}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onTheirs}>
            用这个
          </button>
        </div>
      </div>
    </div>
  );
}
