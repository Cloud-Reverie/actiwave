"use client";
import type { CSSProperties, ReactNode } from "react";
import type { EngineCommand } from "@actiwave/runtime-core";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { HighlightText } from "./codex-live";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { RowReveal } from "./row-reveal";
import { CONTENTS, scriptLang } from "../styles/tracking";

/** 一拍的旁白与对白（所有字幕版式共用） */
export interface SubtitleProps {
  cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }>;
  /** 现在显示第几句台词，一次只显示一句（ADR-101）；-1 是还没轮到第一句 */
  line: number;
  /** 暂停、设置页开着：还没亮的行先不亮 */
  halted?: boolean;
  /** 现在这句（没有台词时是旁白）能停留多久，毫秒；还不知道时是 null */
  availableMs?: () => number | null;
  /** 现在这句的每一行都亮了（ADR-103） */
  onShown?: () => void;
}

const unknown = () => null;

/** 三种版式只是位置与文字样式不同，内容结构一致：一句折成几行时一行一行亮出来（ADR-103） */
function Lines({ cmd, line: index, prefix, halted = false, availableMs = unknown, onShown }: SubtitleProps & { prefix: "" | "caption" | "strip" }) {
  const s = useS();
  const still = useIsPreview();
  const key = (name: string) => (prefix ? `${prefix}${name[0]!.toUpperCase()}${name.slice(1)}` : name);
  const line = cmd.dialogue[index];
  const beat = `${cmd.shot}#${cmd.beatIndex}`;
  /** 静态预览（样式面板、发布页）整句都在 */
  const para = (id: string, text: string, style: CSSProperties | undefined, children: ReactNode, main: boolean) =>
    still ? (
      <p key={id} style={style}>{children}</p>
    ) : (
      <RowReveal key={id} text={text} style={style} halted={halted} availableMs={availableMs} onDone={main ? onShown : undefined}>
        {children}
      </RowReveal>
    );
  return (
    <>
      {cmd.narration ? para(`${beat}:narration`, cmd.narration, s[key("narration")], <HighlightText text={cmd.narration} />, !line) : null}
      {line
        ? para(
            `${beat}:${index}`,
            line.text,
            s[key("dialogueLine")],
            <>
              {line.speaker !== "旁白" ? <span style={s[key("speaker")]}>{line.speaker}:</span> : null}
              <HighlightText text={line.text} />
            </>,
            true,
          )
        : null}
    </>
  );
}

/** box：底部居中，正文字号 */
function BoxSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.textbox}>
      <Lines {...props} prefix="" />
    </div>
  );
}

/** caption：大字居中，像电影字幕 */
function CaptionSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.captionBox}>
      <Lines {...props} prefix="caption" />
    </div>
  );
}

/** strip：贴底、左对齐 */
function StripSubtitle(props: SubtitleProps) {
  const s = useS();
  return (
    <div style={s.stripBox}>
      <div style={s.stripInner}>
        <Lines {...props} prefix="strip" />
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
