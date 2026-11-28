"use client";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useS } from "../styles-context";
import { PlayerPanel } from "./panel";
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
          <PlayerPanel as="button" variant="card" key={c.storylineId} style={s.candidate} glassStyle={s.candidateGlass} bodyStyle={s.candidateBody} onClick={() => onPick(c.storylineId)}>
            {(p) => (
              <>
                <div style={p.candidatePortrait}>
                  {c.portraitUrl ? <img src={c.portraitUrl} alt={c.name} style={p.candidateImg} /> : <span style={p.candidatePlaceholder}>{c.name.slice(0, 1)}</span>}
                </div>
                <div style={p.candidateName}>{c.name}</div>
                {c.intro ? <div style={p.candidateIntro}>{c.intro}</div> : null}
              </>
            )}
          </PlayerPanel>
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
