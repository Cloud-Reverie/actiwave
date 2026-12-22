"use client";

/**
 * @ 引用补全输入框:输入 @ 弹出项目资产弹层(人物/场景/物品分列;存在自定义实体时追加「其它」列),
 * 继续输入按名字过滤,点击条目把 @半截词 补全为 @完整名+空格。仅鼠标选择,Esc/失焦关闭。
 * 激活规则与 dsl 的 MENTION_RE 同源:光标前最近一个 @,且中间无空白/断点标点。
 */
import { useEffect, useRef, useState } from "react";
import type { CodexEntityInfo } from "@actiwave/api";
import { MAIN_IMAGE_SLOT_ORDER } from "@actiwave/dsl";

/** 主图 URL:按展示优先级取首个命中槽(ADR-021;与 codex 卡面同规则) */
export const mainImageOf = (e: CodexEntityInfo): string | null =>
  e.media.slots.find((s) => s.url && MAIN_IMAGE_SLOT_ORDER.includes(s.slot))?.url ??
  e.media.slots.find((s) => s.url)?.url ??
  null;

const TOKEN_CHARS = /^[^\s@,,。;:!?()【】""''\n\r]*$/;

/** 光标处的激活引用段:返回 @ 下标与已输入过滤词;不在引用态返回 null */
export function activeMention(value: string, caret: number): { at: number; query: string } | null {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0) return null;
  const query = before.slice(at + 1);
  if (!TOKEN_CHARS.test(query)) return null;
  return { at, query };
}

const GROUPS: { type: CodexEntityInfo["type"]; label: string }[] = [
  { type: "character", label: "人物" },
  { type: "scene", label: "场景" },
  { type: "item", label: "物品" },
  { type: "custom", label: "其它" },
];

/** 缩略图占位字(无主图时用类型色圆 + 字标兜底) */
const THUMB_CHAR: Record<CodexEntityInfo["type"], string> = {
  character: "人",
  scene: "景",
  item: "物",
  custom: "它",
};

function MentionPopover({
  entities,
  query,
  onPick,
}: {
  entities: CodexEntityInfo[];
  query: string;
  onPick: (name: string) => void;
}) {
  const groups = GROUPS.map((g) => ({
    ...g,
    items: entities.filter((e) => e.type === g.type && e.name.includes(query)),
  })).filter((g) => g.items.length > 0);
  return (
    <div
      className="mention-popover"
      role="listbox"
      style={{ gridTemplateColumns: `repeat(${Math.max(groups.length, 1)}, minmax(0, 1fr))` }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {groups.length === 0 && <p className="mention-popover-empty">无匹配的资产</p>}
      {groups.map((g) => (
        <div key={g.type} className={`mention-popover-col t-${g.type}`}>
          <p className="mention-popover-head">{g.label}</p>
          {g.items.map((e) => (
            <button key={e.slug} type="button" role="option" onClick={() => onPick(e.name)} title={e.name}>
              {mainImageOf(e) ? (
                // eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管
                <img className="mention-thumb img" src={mainImageOf(e)!} alt={e.name} />
              ) : (
                <span className={`mention-thumb t-${e.type}`}>{THUMB_CHAR[e.type]}</span>
              )}
              <span className="mention-name">{e.name}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

type FieldProps = {
  entities: CodexEntityInfo[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  maxLength?: number;
};

function useMentionField<T extends HTMLInputElement | HTMLTextAreaElement>({ entities, value, onChange }: FieldProps) {
  const ref = useRef<T | null>(null);
  const [menu, setMenu] = useState<{ at: number; query: string } | null>(null);
  const pendingCaret = useRef<number | null>(null);

  // 外部 value 变化(含补全写入)后恢复光标到补全点
  useEffect(() => {
    const el = ref.current;
    if (el && pendingCaret.current !== null) {
      el.focus();
      el.setSelectionRange(pendingCaret.current, pendingCaret.current);
      pendingCaret.current = null;
    }
  }, [value]);

  const handleInput = (el: T) => {
    onChange(el.value);
    setMenu(activeMention(el.value, el.selectionStart ?? el.value.length));
  };

  const pick = (name: string) => {
    const el = ref.current;
    if (!el || !menu) return;
    const caret = el.selectionStart ?? el.value.length;
    const next = `${el.value.slice(0, menu.at)}@${name} ${el.value.slice(caret)}`;
    pendingCaret.current = menu.at + name.length + 2;
    onChange(next);
    setMenu(null);
  };

  const popover =
    menu && entities.length > 0 ? (
      <MentionPopover entities={entities} query={menu.query} onPick={pick} />
    ) : null;

  return { ref, menu, handleInput, pick, popover, close: () => setMenu(null) };
}

/** 单行输入(@ 补全),如对白的说话人/台词 */
export function MentionInput(props: FieldProps) {
  const f = useMentionField<HTMLInputElement>(props);
  return (
    <div className="mention-box">
      <input
        ref={f.ref}
        value={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        onChange={(e) => f.handleInput(e.currentTarget)}
        onBlur={f.close}
        onKeyDown={(e) => {
          if (e.key === "Escape") f.close();
        }}
      />
      {f.popover}
    </div>
  );
}

/** 多行输入(@ 补全),如情节描述 */
export function MentionTextarea(props: FieldProps & { rows?: number; className?: string; readOnly?: boolean; ariaLabel?: string }) {
  const f = useMentionField<HTMLTextAreaElement>(props);
  return (
    <div className="mention-box">
      <textarea
        ref={f.ref}
        className={props.className ?? "graph-panel-textarea"}
        rows={props.rows}
        value={props.value}
        placeholder={props.placeholder}
        maxLength={props.maxLength}
        readOnly={props.readOnly}
        aria-label={props.ariaLabel}
        onChange={(e) => f.handleInput(e.currentTarget)}
        onBlur={f.close}
        onKeyDown={(e) => {
          if (e.key === "Escape") f.close();
        }}
      />
      {f.popover}
    </div>
  );
}
