"use client";
import type { CSSProperties, ReactNode } from "react";
import type { EchoView, PlayEntity, RecapCommand } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { chapterHeading, type ChapterExploration } from "../recap";
import type { Styles } from "../styles";
import { useS } from "../styles-context";
import { PlayerButton } from "./button";
import { CATEGORY_LABEL } from "./codex";
import { RouteGem } from "./route-parts";
import { EchoAvatar, EchoVoiceButton, useVoiceToggle } from "./echoes";
import { PlayerPanel } from "./panel";
import { PlayerKitContext, usePlayerKit, useScreenLayout, type LayoutRegistry } from "./registry";
import { PageBackdrop } from "./page-backdrop";
import { scriptLang } from "../styles/tracking";

/** 章节结算页的数据（所有版式共用；ADR-064 D7、D8） */
export interface RecapScreenProps {
  cmd: RecapCommand;
  /** 挑中的评语（头像、名字、台词、配音） */
  quotes: EchoView[];
  /** 本章探索；这条线上没有归这一章的幕时不显示 */
  exploration: ChapterExploration | null;
  /** 本章第一次收录的图鉴条目；没有就不显示 */
  newCodex: PlayEntity[];
  /** 结局之后的结算：本局的结局（标题上方的标签）；no 是结局序号，作品只有一个结局时缺省 */
  ending?: { title: string; no?: number };
  /** 章名前写不写「第几章」：章节由玩家自己选先后的线不写（ADR-097） */
  numbered?: boolean;
  /** 跨章：进下一章，或去选下一章 */
  onNext?: () => void;
  /** 结局之后：重新开始 */
  onRestart?: () => void;
  onGallery?: () => void;
  onMenu: () => void;
  voiceVolume?: number;
  muted?: boolean;
  onVoiceActive?: (active: boolean) => void;
}

type QuoteRow = (props: { quote: EchoView; index: number; on: boolean; progress: number; onToggle: () => void; s: Styles }) => ReactNode;

/** 标题上方的小字：跨章是「章节结算」，结局之后是「结局之三 · 灯灭长安 · 本局到此」 */
function useKicker(ending: RecapScreenProps["ending"]): string {
  const t = useStrings();
  if (!ending) return t.recapLabel;
  const no = ending.no ? fill(t.endingNo, { n: t.lang === "zh" ? zhOrdinal(ending.no) : String(ending.no) }) : null;
  return [no, ending.title, t.recapRunEnd].filter(Boolean).join(" · ");
}
const ZH_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
const zhOrdinal = (n: number) => (n >= 1 && n <= ZH_NUM.length ? ZH_NUM[n - 1]! : String(n));

/** 正文：左栏本章事件、探索、新收入图鉴；右栏他人眼中的你（评语的一行由版式给） */
function RecapBody({ props, s, row }: { props: RecapScreenProps; s: Styles; row: QuoteRow }) {
  const t = useStrings();
  const { cmd, quotes, exploration, newCodex } = props;
  const voice = useVoiceToggle(
    quotes.map((q) => q.voice),
    { voiceVolume: props.voiceVolume, muted: props.muted, onVoiceActive: props.onVoiceActive },
  );
  const sideOnly = quotes.length === 0;
  return (
    <div style={s.recapMain}>
      <div style={sideOnly ? { ...s.recapSide, flex: 1, width: "auto" } : s.recapSide}>
        {cmd.event.trim() ? (
          <section style={s.recapBlock}>
            <span style={s.recapBlockLabel}>{t.recapEvent}</span>
            <span style={s.recapEvent} data-recap-event="" lang={scriptLang(cmd.event)}>
              {cmd.event}
            </span>
          </section>
        ) : null}
        {exploration ? (
          <section style={s.recapBlock} data-recap-explore="">
            <span style={s.recapBlockLabel}>{t.recapExplore}</span>
            <span
              style={s.recapBar}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={exploration.total}
              aria-valuenow={exploration.visited}
              aria-label={t.recapExplore}
            >
              <span style={{ ...s.recapBarFill, width: `${Math.round((exploration.visited / exploration.total) * 100)}%` }} />
            </span>
            <span style={s.recapNote}>
              {fill(t.recapScenes, { a: exploration.visited, b: exploration.total })}
              {exploration.untried > 0 ? `${t.lang === "zh" ? "　" : " · "}${fill(t.recapUntried, { n: exploration.untried })}` : ""}
            </span>
          </section>
        ) : null}
        {newCodex.length ? (
          <section style={s.recapBlock} data-recap-codex="">
            <span style={s.recapBlockLabel}>{t.recapNewCodex}</span>
            <span style={s.recapChips}>
              {newCodex.map((e) => (
                <span key={e.id} style={s.recapChip}>
                  {t[CATEGORY_LABEL[e.type]] as string} · {e.name}
                </span>
              ))}
            </span>
          </section>
        ) : null}
      </div>
      {quotes.length ? (
        <section style={s.recapQuotes}>
          <span style={s.recapBlockLabel}>{t.recapOthers}</span>
          <ul style={s.recapQuoteList}>
            {quotes.map((quote, index) => (
              <li key={`${quote.speaker}-${index}`} data-recap-quote={quote.speaker} style={{ listStyle: "none" }}>
                {row({ quote, index, on: voice.playing === index, progress: voice.progress, onToggle: () => voice.toggle(index), s })}
              </li>
            ))}
          </ul>
          {voice.element}
        </section>
      ) : null}
    </div>
  );
}

/** 按钮：跨章是主菜单、剧情回廊、下一章（主；要玩家选时是「选下一章」）；结局之后是剧情回廊、重新开始（主）、主菜单 */
function RecapActions({ props, s, shaped }: { props: RecapScreenProps; s: Styles; shaped: CSSProperties }) {
  const t = useStrings();
  const normal = s.menuBtn!;
  const primary = { ...s.menuBtn, ...s.primaryBtn, ...s.recapBtn };
  const rounded = { ...normal, ...s.recapBtn };
  const btn = (key: string, label: string, run: (() => void) | undefined, main = false) =>
    run ? (
      <PlayerButton key={key} state={main ? "primary" : "normal"} roundedStyle={main ? primary : rounded} shapedStyle={shaped} data-recap-action={key} onClick={run}>
        {label}
      </PlayerButton>
    ) : null;
  const items =
    props.cmd.after !== "ending"
      ? [btn("menu", t.mainMenu, props.onMenu), btn("gallery", t.gallery, props.onGallery), btn("next", props.cmd.after === "route" ? t.pickNext : t.nextChapter, props.onNext, true)]
      : [btn("gallery", t.gallery, props.onGallery), btn("restart", t.restart, props.onRestart, true), btn("menu", t.mainMenu, props.onMenu)];
  return <div style={s.recapActions}>{items}</div>;
}

/** 走完这一章新开的去处（ADR-097）：选路页之前先提一句 */
function OpenedNote({ cmd, s }: { cmd: RecapCommand; s: Styles }) {
  const t = useStrings();
  if (!cmd.opened?.length) return null;
  const names = cmd.opened.map((o) => o.title).join(t.listSep);
  return (
    <p style={s.recapOpened} data-recap-opened="">
      <RouteGem />
      <span lang={scriptLang(names)}>{cmd.opened.length === 1 ? fill(t.routeOpened, { name: names }) : fill(t.routeOpenedMany, { n: cmd.opened.length, name: names })}</span>
    </p>
  );
}

/** classic：毛玻璃面板（主题换了面板底板就跟着换），评语同回响的排法 */
function ClassicRecap(props: RecapScreenProps) {
  const s = useS();
  const t = useStrings();
  const kicker = useKicker(props.ending);
  const heading = chapterHeading(t, props.cmd.index, props.cmd.title, props.numbered);
  const row: QuoteRow = ({ quote, on, progress, onToggle, s: ps }) => (
    <div style={ps.recapQuote}>
      <EchoAvatar echo={quote} styles={ps} />
      <div style={ps.echoMain}>
        <span style={ps.echoName} lang={scriptLang(quote.name)}>{quote.name}</span>
        <EchoVoiceButton echo={quote} on={on} progress={progress} onToggle={onToggle} styles={ps} />
        <p style={ps.echoText}>{quote.text}</p>
      </div>
    </div>
  );
  return (
    <div style={{ ...s.layer, ...s.recapLayer }} data-recap={props.cmd.after}>
      <PageBackdrop />
      <PlayerPanel role="region" aria-label={heading} style={s.recapPanel} glassStyle={s.recapGlass} bodyStyle={s.recapBody}>
        {(ps) => (
          <>
            <header style={ps.recapHead}>
              <p style={ps.recapKicker}>{kicker}</p>
              <h1 style={ps.recapTitle}>{heading}</h1>
              {props.cmd.epigraph ? <p style={ps.recapEpigraph} lang={scriptLang(props.cmd.epigraph)}>{props.cmd.epigraph}</p> : null}
            </header>
            <RecapBody props={props} s={ps} row={row} />
            <OpenedNote cmd={props.cmd} s={ps} />
            <RecapActions props={props} s={ps} shaped={ps.recapShapedBtn!} />
          </>
        )}
      </PlayerPanel>
    </div>
  );
}

/** 标题两侧的点缀：一道线、两粒珠（右侧镜像） */
function Flourish({ flip, style }: { flip?: boolean; style?: CSSProperties }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 120 14" style={{ ...style, ...(flip ? { transform: "scaleX(-1)" } : null) }}>
      <path d="M0,7H96" stroke="currentColor" strokeWidth="1" opacity="0.7" />
      <circle cx="104" cy="7" r="3" fill="currentColor" opacity="0.6" />
      <circle cx="114" cy="7" r="4.5" fill="currentColor" />
    </svg>
  );
}

/** scroll（唐·宫阙）：卷轴纸面，标题两侧点缀，人物与气泡左右交替，形状按钮 */
function ScrollRecap(props: RecapScreenProps) {
  const s = useS();
  const t = useStrings();
  const kit = usePlayerKit();
  const kicker = useKicker(props.ending);
  const heading = chapterHeading(t, props.cmd.index, props.cmd.title, props.numbered);
  const row: QuoteRow = ({ quote, index, on, progress, onToggle, s: ps }) => (
    <div style={{ ...ps.recapScrollQuote, flexDirection: index % 2 ? "row-reverse" : "row" }}>
      <div style={ps.recapScrollWho}>
        <EchoAvatar echo={quote} styles={ps} />
        <span style={ps.recapScrollName}>{quote.name}</span>
      </div>
      <div style={ps.recapBubble}>
        <p style={ps.recapBubbleText}>{quote.text}</p>
        <EchoVoiceButton echo={quote} on={on} progress={progress} onToggle={onToggle} styles={ps} />
      </div>
    </div>
  );
  return (
    <div style={{ ...s.layer, ...s.recapLayer }} data-recap={props.cmd.after}>
      <PageBackdrop />
      <PlayerKitContext.Provider value={{ ...kit, panel: "scroll" }}>
        <PlayerPanel role="region" aria-label={heading} style={s.recapPanel} glassStyle={s.recapGlass} bodyStyle={s.recapBody}>
          {(ps) => (
            <>
              <header style={ps.recapHead}>
                <p style={ps.recapKicker}>{kicker}</p>
                <div style={{ ...ps.recapTitleRow, color: ps.recapEvent?.color }}>
                  <Flourish style={ps.recapFlourish} />
                  <h1 style={{ ...ps.recapTitle, color: ps.recapPanel?.color }}>{heading}</h1>
                  <Flourish flip style={ps.recapFlourish} />
                </div>
                {props.cmd.epigraph ? <p style={ps.recapEpigraph} lang={scriptLang(props.cmd.epigraph)}>{props.cmd.epigraph}</p> : null}
              </header>
              <RecapBody props={props} s={ps} row={row} />
            <OpenedNote cmd={props.cmd} s={ps} />
              <RecapActions props={props} s={ps} shaped={ps.recapShapedBtn!} />
            </>
          )}
        </PlayerPanel>
      </PlayerKitContext.Provider>
    </div>
  );
}

export const RECAP_LAYOUTS: LayoutRegistry<RecapScreenProps> = { classic: ClassicRecap, scroll: ScrollRecap };

export function RecapScreen(props: RecapScreenProps) {
  const Layout = useScreenLayout("recap", RECAP_LAYOUTS);
  return <Layout {...props} />;
}
