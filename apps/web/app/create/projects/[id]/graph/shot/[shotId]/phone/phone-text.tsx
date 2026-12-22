"use client";

/**
 * 全屏写文字(方案第 6 期):一次只写一处,页头 ↑ ↓ 换到上一项、下一项,不用收起键盘。
 * - 和电脑上一样每次输入就是一次改动,停手自动保存;不合规的(台词清空)留在框里说明原因,离开时退回已存的;
 * - 带 @ 的地方,键盘上面一排设定,点一下插进光标处;打了 @ 之后按打的字筛;
 * - 台词那一排是说话人;译文写完(完成、换一项、返回)才存。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CodexEntityInfo } from "@actiwave/api";
import { activeMention } from "@/components/mention-field";
import { entityThumbUrl } from "../board-images";
import { useBuffer, useEditorEnv } from "../editor-kit";
import { IconButton, Layer } from "./phone-kit";

export interface TextFieldSpec {
  key: string;
  name: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  /** 应用一次改动;返回不合规的原因 */
  commit?: (next: string) => string | null;
  /** 离开这一项时才存(译文) */
  save?: (next: string) => void;
  /** 键盘上面放一排设定 */
  mention?: boolean;
  /** 键盘上面放一排说话人 */
  speaker?: { value: string; pick: (name: string) => void };
  /** 键盘上面放几个点一下就插进去的词(译文里的 @ 引用) */
  inserts?: ReadonlyArray<{ label: string; text: string }>;
  /** 写字框上面的一段(译文的原文) */
  lead?: ReactNode;
  /** 写字框下面的一行(字数、模型) */
  foot?: ReactNode;
  readOnly?: boolean;
}

/** 键盘弹出时能看见的那一块(iOS 的键盘不缩页面,要自己量) */
function useVisibleBox(): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const measure = () => setBox({ top: Math.round(vv.offsetTop), height: Math.round(vv.height) });
    measure();
    vv.addEventListener("resize", measure);
    vv.addEventListener("scroll", measure);
    return () => {
      vv.removeEventListener("resize", measure);
      vv.removeEventListener("scroll", measure);
    };
  }, []);
  return box;
}

export function TextPage({ fields, start, where, onClose }: { fields: readonly TextFieldSpec[]; start: string; where: string; onClose: () => void }) {
  const [key, setKey] = useState(start);
  const index = Math.max(0, fields.findIndex((f) => f.key === key));
  const field = fields[index];
  // 这一处在别处删掉了:没有可写的就收起
  const gone = !field;
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (!field) return null;
  return (
    <Layer onClose={onClose}>
      <TextEditor field={field} index={index} count={fields.length} where={where} onStep={(d) => setKey(fields[index + d]?.key ?? field.key)} onClose={onClose} />
    </Layer>
  );
}

function TextEditor({ field, index, count, where, onStep, onClose }: { field: TextFieldSpec; index: number; count: number; where: string; onStep: (d: -1 | 1) => void; onClose: () => void }) {
  const env = useEditorEnv();
  const box = useVisibleBox();
  const area = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const nextCaret = useRef<number | null>(null);
  const buf = useBuffer(field.value, (next) => (field.commit ? field.commit(next) : null));
  const { local, update, revert } = buf;

  // 离开时才存的(译文):换一项、完成、返回都算离开
  const leaving = useRef<() => void>(() => {});
  leaving.current = () => {
    if (field.save && local !== field.value) field.save(local);
  };
  useEffect(() => () => leaving.current(), []);

  // 打开就把光标放在末尾、弹出键盘;换一项时键盘不收
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const end = el.value.length;
    el.setSelectionRange(end, end);
    setCaret(end);
    el.scrollTop = 0;
  }, [field.key]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el || nextCaret.current === null) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(nextCaret.current, nextCaret.current);
    setCaret(nextCaret.current);
    nextCaret.current = null;
  }, [local]);

  const step = (d: -1 | 1) => {
    leaving.current();
    revert();
    onStep(d);
  };
  const insert = (text: string, from: number, to: number) => {
    nextCaret.current = from + text.length;
    update(local.slice(0, from) + text + local.slice(to));
  };
  const token = field.mention && !field.readOnly ? activeMention(local, caret) : null;

  return (
    <div className="shp-text" role="dialog" aria-modal="true" aria-label={field.name} style={box ? { top: box.top, height: box.height } : undefined}>
      <header className="shp-top">
        <IconButton icon="up" label="上一项" disabled={index <= 0} onClick={() => step(-1)} />
        <IconButton icon="down" label="下一项" disabled={index >= count - 1} onClick={() => step(1)} />
        <div className="shp-tt center">
          <h1>{field.name}</h1>
          <p>
            {where}
            {count > 1 && ` · 第 ${index + 1} 项，共 ${count} 项`}
          </p>
        </div>
        <button type="button" className="shp-link strong shp-text-done" onClick={onClose}>
          完成
        </button>
      </header>
      <div className="shp-text-body">
        {field.lead}
        <textarea
          ref={area}
          value={local}
          aria-label={field.name}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          readOnly={field.readOnly}
          onChange={(e) => {
            update(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onBlur={revert}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
            }
          }}
        />
        {buf.error && (
          <p className="shc-issue issue" role="alert">
            {buf.error}。现在离开会留着原来的内容
          </p>
        )}
      </div>
      {field.foot && <div className="shp-text-foot">{field.foot}</div>}
      {field.speaker && !token ? (
        <SpeakerChips entities={env.entities} value={field.speaker.value} onPick={field.speaker.pick} />
      ) : field.mention && !field.readOnly ? (
        <MentionChips entities={env.entities} query={token?.query ?? ""} onPick={(name) => insert(`@${name} `, token ? token.at : caret, caret)} />
      ) : null}
      {field.inserts && field.inserts.length > 0 && (
        <div className="shp-chips">
          {field.inserts.map((i) => (
            <button key={i.label} type="button" className="shp-sm" onPointerDown={keepKeyboard} onClick={() => insert(i.text, caret, caret)}>
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 点键盘上面的按钮不让输入框失去焦点(键盘不收) */
const keepKeyboard = (e: React.SyntheticEvent) => e.preventDefault();

function EntityChip({ entity, on, onPick }: { entity: CodexEntityInfo; on?: boolean; onPick: () => void }) {
  const image = entityThumbUrl(entity);
  return (
    <button type="button" className={`shp-sm entity${image ? "" : " bare"}${on ? " on" : ""}`} aria-pressed={on} onPointerDown={keepKeyboard} onMouseDown={keepKeyboard} onClick={onPick}>
      {/* eslint-disable-next-line @next/next/no-img-element -- 素材直出,不走 next/image */}
      {image && <img src={image} alt="" />}
      {entity.name}
    </button>
  );
}

function MentionChips({ entities, query, onPick }: { entities: readonly CodexEntityInfo[]; query: string; onPick: (name: string) => void }) {
  const list = useMemo(() => entities.filter((e) => e.name.includes(query)), [entities, query]);
  return (
    <div className="shp-chips" role="group" aria-label="插入设定">
      <span className="shp-chips-lead" aria-hidden>
        @
      </span>
      {list.map((e) => (
        <EntityChip key={e.slug} entity={e} onPick={() => onPick(e.name)} />
      ))}
      {list.length === 0 && <span className="shp-note">{entities.length ? "没有这个名字的设定" : "还没有设定，先到人物与场景里加"}</span>}
    </div>
  );
}

const speakerName = (s: string) => s.replace(/^@/, "").trim();

/** 旁白、人物,加上现在这个不在设定集里的说话人 */
function SpeakerChips({ entities, value, onPick }: { entities: readonly CodexEntityInfo[]; value: string; onPick: (name: string) => void }) {
  const now = speakerName(value);
  const people = entities.filter((e) => e.type === "character");
  const known = now === "旁白" || people.some((e) => e.name === now || e.slug === now);
  return (
    <div className="shp-chips" role="group" aria-label="谁说的">
      {!known && now && (
        <button type="button" className="shp-sm on" aria-pressed onPointerDown={keepKeyboard} onMouseDown={keepKeyboard}>
          {now}
        </button>
      )}
      <button type="button" className={`shp-sm${now === "旁白" ? " on" : ""}`} aria-pressed={now === "旁白"} onPointerDown={keepKeyboard} onMouseDown={keepKeyboard} onClick={() => onPick("旁白")}>
        旁白
      </button>
      {people.map((e) => (
        <EntityChip key={e.slug} entity={e} on={now === e.name || now === e.slug} onPick={() => onPick(e.name)} />
      ))}
    </div>
  );
}
