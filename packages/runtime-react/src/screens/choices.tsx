"use client";
import { useRef, useState } from "react";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { HighlightText } from "./codex-live";
import { PlayerButton, type ButtonState } from "./button";
import { useEntrance, useOptionKeys } from "./keys";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { CONTENTS, scriptLang } from "../styles/tracking";

/** 一张选择卡（所有选项版式共用） */
export interface ChoicesProps {
  cmd: Extract<EngineCommand, { type: "SHOW_CHOICES" }>;
  onSelect: (optionId: string) => void;
}

type Option = ChoicesProps["cmd"]["options"][number];

/** 悬停与键盘焦点都算「当前项」（内联样式没有 :hover / :focus-visible） */
function useActiveOption() {
  const [active, setActive] = useState<string | null>(null);
  const bind = (id: string) => ({
    onMouseEnter: () => setActive(id),
    onMouseLeave: () => setActive((cur) => (cur === id ? null : cur)),
    onFocus: () => setActive(id),
    onBlur: () => setActive((cur) => (cur === id ? null : cur)),
  });
  return { active, bind };
}

const stateOf = (o: Option, active: string | null): ButtonState => (o.locked ? "locked" : active === o.id ? "active" : "normal");

/** card（现状）：右下角整卡（叙述 + 竖排选项），当前画面保持可见 */
function CardChoices({ cmd, onSelect }: ChoicesProps) {
  const s = useS();
  const t = useStrings();
  const { active, bind } = useActiveOption();
  const box = useRef<HTMLDivElement | null>(null);
  useOptionKeys(box);
  return (
    <div style={s.choiceOverlay} onClick={(e) => e.stopPropagation()}>
      <div style={s.choiceCard}>
        {cmd.narration ? (
          <p style={s.choiceNarration}>
            <HighlightText text={cmd.narration} />
          </p>
        ) : null}
        <div ref={box} style={s.choiceBox}>
          {cmd.options.map((o) =>
            o.locked ? (
              // 条件未满足(ADR-057):置灰不可选,显示作者写的提示
              <PlayerButton key={o.id} state="locked" roundedStyle={s.choiceBtnLocked!} shapedStyle={s.cardPlate!} disabled aria-disabled="true">
                <span style={s.choiceBullet}>🔒</span>
                {o.label}
                <span style={s.choiceHint} lang={o.hint ? undefined : t.lang}>{o.hint ?? t.choiceLockedHint}</span>
              </PlayerButton>
            ) : (
              <PlayerButton
                key={o.id}
                state={stateOf(o, active)}
                roundedStyle={active === o.id ? s.choiceBtnHover! : s.choiceBtn!}
                shapedStyle={s.cardPlate!}
                {...bind(o.id)}
                onClick={() => onSelect(o.id)}
              >
                <span style={s.choiceBullet}>▸</span>
                {o.label}
              </PlayerButton>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * row（横排浮层，2～4 个）与 grid（2×2）：选项是独立的形状按钮，叙述作为无框字幕式提问压在画面上
 * （row 在选项下方、grid 在上方）。紧凑模式下 row 折成两行。
 */
function PlateChoices({ cmd, onSelect, arrangement }: ChoicesProps & { arrangement: "row" | "grid" }) {
  const s = useS();
  const t = useStrings();
  const { active, bind } = useActiveOption();
  const box = useRef<HTMLDivElement | null>(null);
  const overlay = useRef<HTMLDivElement | null>(null);
  useOptionKeys(box);
  useEntrance(overlay);
  const question = cmd.narration ? (
    <p style={s.plateQuestion}>
      <HighlightText text={cmd.narration} />
    </p>
  ) : null;
  return (
    <div ref={overlay} style={arrangement === "row" ? s.rowOverlay : s.gridOverlay} onClick={(e) => e.stopPropagation()}>
      {arrangement === "grid" ? question : null}
      <div ref={box} role="group" aria-label={cmd.narration || undefined} style={arrangement === "row" ? s.rowBox : s.gridBox}>
        {cmd.options.map((o) => {
          const state = stateOf(o, active);
          const plate = arrangement === "row" ? s.rowPlate! : s.gridPlate!;
          return o.locked ? (
            <PlayerButton key={o.id} state="locked" roundedStyle={{ ...s.choiceBtnLocked, ...plate, justifyContent: "center" }} shapedStyle={plate} disabled aria-disabled="true">
              <span>{o.label}</span>
              <span style={s.plateHint} lang={o.hint ? undefined : t.lang}>{o.hint ?? t.choiceLockedHint}</span>
            </PlayerButton>
          ) : (
            <PlayerButton
              key={o.id}
              state={state}
              roundedStyle={{ ...(state === "active" ? s.choiceBtnHover : s.choiceBtn), ...plate, justifyContent: "center" }}
              shapedStyle={plate}
              {...bind(o.id)}
              onClick={() => onSelect(o.id)}
            >
              {o.label}
            </PlayerButton>
          );
        })}
      </div>
      {arrangement === "row" ? question : null}
    </div>
  );
}

const RowChoices = (props: ChoicesProps) => <PlateChoices {...props} arrangement="row" />;
const GridChoices = (props: ChoicesProps) => <PlateChoices {...props} arrangement="grid" />;

export const CHOICES_LAYOUTS: LayoutRegistry<ChoicesProps> = { card: CardChoices, row: RowChoices, grid: GridChoices };

export function Choices(props: ChoicesProps) {
  const Layout = useScreenLayout("choices", CHOICES_LAYOUTS);
  // 选择卡里全是作品内容（问题、选项、作者写的条件提示），字距按内容的语言走（P-126）
  const lang = scriptLang([props.cmd.narration, ...props.cmd.options.map((o) => o.label)].join(""));
  return (
    <div lang={lang} style={CONTENTS}>
      <Layout {...props} />
    </div>
  );
}
