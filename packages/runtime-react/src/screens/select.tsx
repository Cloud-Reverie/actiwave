"use client";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 开局选角的数据（所有版式共用） */
export interface SelectScreenProps {
  cmd: Extract<EngineCommand, { type: "SELECT_STORYLINE" }>;
  onPick: (storylineId: string) => void;
  onExit?: () => void;
}

/** classic（现状）：居中一排候选人物卡 */
function ClassicSelect({ cmd, onPick, onExit }: SelectScreenProps) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.selectLayer }}>
      <div style={s.hud}>
        <span style={s.hint}>{t.castHint}</span>
        {onExit ? <button type="button" style={s.iconBtn} onClick={onExit}>✕</button> : null}
      </div>
      <h2 style={s.selectPrompt}>{cmd.prompt ?? t.castPrompt}</h2>
      <div style={s.candidates}>
        {cmd.candidates.map((c) => (
          <button type="button" key={c.storylineId} style={s.candidate} onClick={() => onPick(c.storylineId)}>
            <div style={s.candidatePortrait}>
              {c.portraitUrl ? <img src={c.portraitUrl} alt={c.name} style={s.candidateImg} /> : <span style={s.candidatePlaceholder}>{c.name.slice(0, 1)}</span>}
            </div>
            <div style={s.candidateName}>{c.name}</div>
            {c.intro ? <div style={s.candidateIntro}>{c.intro}</div> : null}
          </button>
        ))}
      </div>
    </div>
  );
}

export const SELECT_LAYOUTS: LayoutRegistry<SelectScreenProps> = { classic: ClassicSelect };

export function SelectScreen(props: SelectScreenProps) {
  const Layout = useScreenLayout("select", SELECT_LAYOUTS);
  return <Layout {...props} />;
}
