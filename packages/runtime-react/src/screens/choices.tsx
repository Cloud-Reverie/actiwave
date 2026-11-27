"use client";
import { useState } from "react";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useS } from "../styles-context";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 一张选择卡（所有选项版式共用） */
export interface ChoicesProps {
  cmd: Extract<EngineCommand, { type: "SHOW_CHOICES" }>;
  onSelect: (optionId: string) => void;
}

/** classic（槽位值 card）：右下角整卡（叙述 + 竖排选项），当前画面保持可见 */
function ClassicChoices({ cmd, onSelect }: ChoicesProps) {
  const s = useS();
  // 选项悬停高亮(内联样式无 :hover,以状态记当前悬停项)
  const [hoverOptionId, setHoverOptionId] = useState<string | null>(null);
  return (
    <div style={s.choiceOverlay} onClick={(e) => e.stopPropagation()}>
      <div style={s.choiceCard}>
        {cmd.narration ? <p style={s.choiceNarration}>{cmd.narration}</p> : null}
        <div style={s.choiceBox}>
          {cmd.options.map((o) =>
            o.locked ? (
              // 条件未满足(ADR-057):置灰不可选,显示作者写的提示
              <button type="button" key={o.id} style={s.choiceBtnLocked} disabled aria-disabled="true">
                <span style={s.choiceBullet}>🔒</span>
                {o.label}
                {o.hint ? <span style={s.choiceHint}>{o.hint}</span> : null}
              </button>
            ) : (
              <button
                type="button"
                key={o.id}
                style={hoverOptionId === o.id ? s.choiceBtnHover : s.choiceBtn}
                onMouseEnter={() => setHoverOptionId(o.id)}
                onMouseLeave={() => setHoverOptionId((cur) => (cur === o.id ? null : cur))}
                onClick={() => onSelect(o.id)}
              >
                <span style={s.choiceBullet}>▸</span>
                {o.label}
              </button>
            ),
          )}
        </div>
      </div>
    </div>
  );
}

export const CHOICES_LAYOUTS: LayoutRegistry<ChoicesProps> = { classic: ClassicChoices };

export function Choices(props: ChoicesProps) {
  const Layout = useScreenLayout("choices", CHOICES_LAYOUTS);
  return <Layout {...props} />;
}
