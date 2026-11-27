"use client";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useS } from "../styles-context";
import { useScreenLayout, type LayoutRegistry } from "./registry";

/** 一拍的旁白与对白（所有字幕版式共用） */
export interface SubtitleProps {
  cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }>;
}

/** classic（槽位值 box）：底部居中的毛玻璃对白框 */
function ClassicSubtitle({ cmd }: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.textbox}>
      {cmd.narration ? <p style={s.narration}>{cmd.narration}</p> : null}
      {cmd.dialogue.map((line, i) => (
        <p key={i} style={s.dialogueLine}>
          {line.speaker !== "旁白" ? <span style={s.speaker}>{line.speaker}:</span> : null}
          {line.text}
        </p>
      ))}
    </div>
  );
}

export const SUBTITLE_LAYOUTS: LayoutRegistry<SubtitleProps> = { classic: ClassicSubtitle };

export function Subtitle(props: SubtitleProps) {
  const Layout = useScreenLayout("subtitle", SUBTITLE_LAYOUTS);
  return <Layout {...props} />;
}
