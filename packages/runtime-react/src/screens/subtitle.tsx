"use client";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useS } from "../styles-context";
import { HighlightText } from "./codex-live";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { CONTENTS, scriptLang } from "../styles/tracking";

/** 一拍的旁白与对白（所有字幕版式共用） */
export interface SubtitleProps {
  cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }>;
  /** 现在显示第几句台词，一次只显示一句（ADR-101）；-1 是还没轮到第一句 */
  line: number;
}

/** 三种版式只是容器与文字样式不同，内容结构一致 */
function Lines({ cmd, line: index, prefix }: SubtitleProps & { prefix: "" | "caption" | "strip" }) {
  const s = useS();
  const key = (name: string) => (prefix ? `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}` : name);
  const line = cmd.dialogue[index];
  return (
    <>
      {cmd.narration ? (
        <p style={s[key("narration")]}>
          <HighlightText text={cmd.narration} />
        </p>
      ) : null}
      {line ? (
        <p style={s[key("dialogueLine")]}>
          {line.speaker !== "旁白" ? <span style={s[key("speaker")]}>{line.speaker}:</span> : null}
          <HighlightText text={line.text} />
        </p>
      ) : null}
    </>
  );
}

/** box（现状）：底部居中的毛玻璃对白框 */
function BoxSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.textbox}>
      <Lines {...props} prefix="" />
    </div>
  );
}

/** caption：无框，大字居中压在画面上，强制描边与光晕（ADR-061 护栏） */
function CaptionSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.captionBox}>
      <Lines {...props} prefix="caption" />
    </div>
  );
}

/** strip：贴底的通栏横条，左对齐；上沿淡入与文字底分开，文字不落在淡入段上（P-120） */
function StripSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.stripBox}>
      <div style={s.stripFade} />
      <div style={s.stripBody}>
        <div style={s.stripInner}>
          <Lines {...props} prefix="strip" />
        </div>
      </div>
    </div>
  );
}

export const SUBTITLE_LAYOUTS: LayoutRegistry<SubtitleProps> = { box: BoxSubtitle, caption: CaptionSubtitle, strip: StripSubtitle };

export function Subtitle(props: SubtitleProps) {
  const Layout = useScreenLayout("subtitle", SUBTITLE_LAYOUTS);
  // 视频里还没人开口：不留一个空的字幕框
  if (!props.cmd.narration && !props.cmd.dialogue[props.line]) return null;
  // 字幕全是作品内容（按整拍的文字认语言，换句时字距不变），字距按内容的语言走（P-126）；字距写在外框上，lang 要落在外框之上
  const lang = scriptLang([props.cmd.narration ?? "", ...props.cmd.dialogue.map((d) => d.text)].join(""));
  return (
    <div lang={lang} style={CONTENTS}>
      <Layout {...props} />
    </div>
  );
}
