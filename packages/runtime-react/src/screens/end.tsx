"use client";
import { useState } from "react";
import { alpha, DEFAULT_THEME, endingToneInk, endingToneVars, getOrnament, type EndingToneName } from "@actiwave/theme";
import type { EchoView, EngineCommand } from "@actiwave/runtime-core";
import { fill, useStrings } from "../i18n";
import { EndingSeal, ScrollThemeScope } from "../scroll";
import { usePackArt, useS, useSkinInfo } from "../styles-context";
import { PlayerButton } from "./button";
import { EchoPanel } from "./echoes";
import { glyphPaint, PlayerGlyph } from "./glyph";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { PageBackdrop } from "./page-backdrop";
import { scriptLang } from "../styles/tracking";

/** 作品里的一个结局（结局页「结局收藏」栏） */
export interface EndingItem {
  shot: string;
  title?: string;
  reached: boolean;
}

/** 结局画面的数据（所有版式共用） */
export interface EndScreenProps {
  cmd: Extract<EngineCommand, { type: "END" }>;
  onRestart: () => void;
  onGallery?: () => void;
  onExit?: () => void;
  /** 作品的全部结局（按剧情线、图中顺序，去重）；seal 版式用 */
  endings?: EndingItem[];
  /** 结局分镜的玩家简介（shot.summary） */
  summary?: string;
  /** 跳到本次最近一张选择卡所在幕的回放点；没有可用回放点时缺省 */
  onReplayChoice?: () => void;
  /** 结局提示（shot.ending.hint，ADR-063）：还有没达成的结局时才显示 */
  hint?: string;
  /** 结局基调：结局章换点缀色 */
  tone?: EndingToneName;
  /** 跳到作者标的关键选择所在幕（shot.ending.hintShot 的回放点）；有它时替代 onReplayChoice */
  onKeyChoice?: () => void;
  /** 回响（ADR-063 C7）：有内容时两种版式都多一个「聆听回响」 */
  echoes?: EchoView[];
  /** 回响语音的音量与静音（玩家偏好） */
  voiceVolume?: number;
  muted?: boolean;
  /** 回响语音播放中：播放器据此压低背景音乐 */
  onVoiceActive?: (active: boolean) => void;
  /**
   * 结局之后还有本章结算（ADR-064 D7）：底部只剩一个「继续」（有回响时还有「聆听回响」），
   * 重新开始、剧情回廊、主菜单挪到结算页
   */
  onContinue?: () => void;
}

/** 版式拿到的：多一个打开回响面板的回调（没有回响时缺省） */
type EndLayoutProps = EndScreenProps & { onEchoes?: () => void };

/** 还有没达成的结局时才显示提示（本次达成的算已达成） */
function hintVisible(hint: string | undefined, endings: EndingItem[], current: string): boolean {
  return Boolean(hint?.trim()) && endings.filter((e) => e.reached || e.shot === current).length < endings.length;
}

/**
 * classic（现状）：居中的结局标签、标题与竖排菜单。
 * 新内容不分版式（ADR-063 补充一）：结局提示放在标题下，作者标了关键选择且玩家走到过时多一个「去关键选择处」，
 * 基调染在标签上；没有结局信息的作品与改版前一致（不显示「从关键选择重来」）。
 */
function ClassicEnd({ cmd, onRestart, onGallery, onExit, endings = [], hint, tone, onKeyChoice, onEchoes, onContinue }: EndLayoutProps) {
  const s = useS();
  const t = useStrings();
  const { tokens, theme } = useSkinInfo();
  const toneInk = endingToneInk(theme, tokens, tone);
  return (
    <div style={{ ...s.layer, ...s.endLayer }}>
      <PageBackdrop />
      <p style={toneInk ? { ...s.endLabel, color: toneInk } : s.endLabel} data-tone={tone}>
        {t.endingLabel}
      </p>
      <h1 style={s.endTitle} lang={scriptLang(cmd.title)}>{cmd.title ?? t.endingFallback}</h1>
      {hintVisible(hint, endings, cmd.endingShot) ? (
        <p style={s.endHint} data-ending-hint="">
          <span style={s.endHintLabel}>{t.endingHint}</span>
          {hint}
        </p>
      ) : null}
      {onContinue ? (
        <div style={s.menu}>
          <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} data-end-continue="" onClick={onContinue}>
            {t.continueOn}
          </button>
          {onEchoes ? (
            <button type="button" style={s.menuBtn} data-echoes="" onClick={onEchoes}>
              {t.listenEchoes}
            </button>
          ) : null}
          {/* 关键选择留在结局页、紧挨提示(结算页只接管重新开始、回廊与主菜单) */}
          {onKeyChoice ? (
            <button type="button" style={s.menuBtn} onClick={onKeyChoice}>
              {t.toKeyChoice}
            </button>
          ) : null}
        </div>
      ) : (
        <div style={s.menu}>
          <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onRestart}>
            {t.restart}
          </button>
          {onEchoes ? (
            <button type="button" style={s.menuBtn} data-echoes="" onClick={onEchoes}>
              {t.listenEchoes}
            </button>
          ) : null}
          {onKeyChoice ? (
            <button type="button" style={s.menuBtn} onClick={onKeyChoice}>
              {t.toKeyChoice}
            </button>
          ) : null}
          {onGallery ? (
            <button type="button" style={s.menuBtn} onClick={onGallery}>
              {t.gallery}
            </button>
          ) : null}
          {onExit ? (
            <button type="button" style={s.menuBtn} onClick={onExit}>
              {t.toTitle}
            </button>
          ) : null}
        </div>
      )}
    </div>
  );
}

const ZH_NUM = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
/** 结局序号：中文界面用汉字（十以内），其余用数字 */
const ordinal = (n: number, zh: boolean) => (zh && n >= 1 && n <= ZH_NUM.length ? ZH_NUM[n - 1]! : String(n));

/**
 * seal：结局章（主题的 ending 形状，含纹样包结局章）+ 序号与已达成数 + 标题 + 说明 + 操作，
 * 背景铺纹样包的结局页背景纹，右侧竖排结局收藏。空状态：只有一个结局时不显示序号、已达成数与收藏栏；
 * 没有说明时不留空行；没有回放点时不显示「从关键选择重来」。
 * 结局信息（ADR-063）：还有没达成的结局时显示提示；作者标了关键选择且玩家走到过那一幕时，
 * 「去关键选择处」替代「从关键选择重来」；基调给结局章换点缀色。
 */
/**
 * 位图结局章（纹样包 player.seal，ADR-072 补充）：圆章暗、亮两张铺满容器，玻璃中心叠播放三角（达成）或问号（未达成）。
 * 容器要 position: relative 并给出宽高。
 */
function BitmapSeal({ art: [geo, urls], lit, mark }: { art: [{ size: number; glass: number }, { normal: string; lit: string }]; lit: boolean; mark: "play" | "unknown" }) {
  const { tokens } = useSkinInfo();
  const g = (geo.glass / geo.size) * 50;
  const r = g * 0.5;
  return (
    <>
      <img src={lit ? urls.lit : urls.normal} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      <svg viewBox="-50 -50 100 100" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}>
        {mark === "play" ? (
          <path d={`M${-r * 0.45},${-r * 0.8}L${r * 0.95},0L${-r * 0.45},${r * 0.8}Z`} fill={tokens.hl} stroke={alpha("#000000", 0.45)} strokeWidth={1.2} strokeLinejoin="round" />
        ) : (
          <text x={0} y={0} dy="0.36em" textAnchor="middle" style={{ fontSize: g * 0.9, fontWeight: 700, fill: tokens.inkMute }}>
            ？
          </text>
        )}
      </svg>
    </>
  );
}

function SealEnd({ cmd, onRestart, onGallery, onExit, endings = [], summary, onReplayChoice, hint, tone, onKeyChoice, onEchoes, onContinue }: EndLayoutProps) {
  const s = useS();
  const t = useStrings();
  const { tokens, ornament, theme } = useSkinInfo();
  const zh = t.lang === "zh";
  const motif = getOrnament(ornament)?.player?.endingMotif;
  const sealArt = usePackArt((p) => p.seal, (e) => ({ normal: e.normal, lit: e.lit }));
  const index = endings.findIndex((e) => e.shot === cmd.endingShot);
  const many = endings.length > 1;
  const reached = endings.filter((e) => e.reached || e.shot === cmd.endingShot).length;
  const showHint = hintVisible(hint, endings, cmd.endingShot);
  const replay = onKeyChoice ? { label: t.toKeyChoice, run: onKeyChoice } : onReplayChoice ? { label: t.replayChoice, run: onReplayChoice } : null;
  const label = many
    ? [index >= 0 ? fill(t.endingNo, { n: ordinal(index + 1, zh) }) : null, fill(t.endingsReached, { a: reached, b: endings.length })].filter(Boolean).join("　·　")
    : t.endingLabel;
  return (
    <div style={{ ...s.layer, ...s.endLayer, ...s.sealLayer }}>
      <PageBackdrop />
      {motif ? (
        <svg aria-hidden="true" viewBox="-640 -360 1280 720" preserveAspectRatio="xMidYMid slice" style={s.sealMotif}>
          <PlayerGlyph glyph={motif} paint={glyphPaint(tokens, { ground: "none", line: tokens.hl })} transform="translate(0,-40)" />
        </svg>
      ) : null}
      {sealArt ? (
        <div role="img" aria-label={cmd.title ?? t.endingFallback} style={s.sealMedal}>
          <BitmapSeal art={sealArt} lit mark="play" />
        </div>
      ) : (
        <ScrollThemeScope theme={theme ?? null} style={{ ...s.sealMedal, ...endingToneVars(theme ?? DEFAULT_THEME, tone) }}>
          <svg role="img" aria-label={cmd.title ?? t.endingFallback} width="100%" height="100%" viewBox="-30 -30 60 60">
            <EndingSeal cx={0} cy={0} r={18} subtitle="" />
          </svg>
        </ScrollThemeScope>
      )}
      <p style={s.sealLabel}>{label}</p>
      <h1 style={s.sealTitle} lang={scriptLang(cmd.title)}>{cmd.title ?? t.endingFallback}</h1>
      {summary ? <p style={s.sealSummary}>{summary}</p> : null}
      {showHint ? (
        <p style={s.sealHint} data-ending-hint="">
          <span style={s.sealHintLabel}>{t.endingHint}</span>
          {hint}
        </p>
      ) : null}
      {onContinue ? (
        <div style={s.sealActions}>
          {onEchoes ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} data-echoes="" onClick={onEchoes}>
              {t.listenEchoes}
            </PlayerButton>
          ) : null}
          {replay ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} onClick={replay.run}>
              {replay.label}
            </PlayerButton>
          ) : null}
          <PlayerButton state="primary" roundedStyle={{ ...s.menuBtn, ...s.primaryBtn }} shapedStyle={s.sealBtn!} data-end-continue="" onClick={onContinue}>
            {t.continueOn}
          </PlayerButton>
        </div>
      ) : (
        <div style={s.sealActions}>
          {onEchoes ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} data-echoes="" onClick={onEchoes}>
              {t.listenEchoes}
            </PlayerButton>
          ) : null}
          {onGallery ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} onClick={onGallery}>
              {t.gallery}
            </PlayerButton>
          ) : null}
          <PlayerButton state="primary" roundedStyle={{ ...s.menuBtn, ...s.primaryBtn }} shapedStyle={s.sealBtn!} onClick={onRestart}>
            {t.restart}
          </PlayerButton>
          {replay ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} onClick={replay.run}>
              {replay.label}
            </PlayerButton>
          ) : null}
          {onExit ? (
            <PlayerButton state="normal" roundedStyle={s.menuBtn!} shapedStyle={s.sealBtn!} onClick={onExit}>
              {t.toTitle}
            </PlayerButton>
          ) : null}
        </div>
      )}
      {many ? (
        // 收藏栏画的是主题的结局章（与上面的大章、回廊里的结局同一个部件）：达成的照常画，没达成的画成未解锁，序号写在下面
        <ScrollThemeScope theme={theme ?? null} style={s.sealShelf}>
          <span style={s.sealShelfTitle}>{t.endingCollection}</span>
          <div style={s.sealShelfList} aria-label={t.endingCollection} role="list">
            {endings.map((e, i) => {
              const current = e.shot === cmd.endingShot;
              const got = current || e.reached;
              const style = current ? s.sealCoinNow : e.reached ? s.sealCoinOn : s.sealCoin;
              const state = current ? t.endingThis : e.reached ? t.reached : t.notReached;
              return (
                <div key={e.shot} role="listitem" aria-label={`${fill(t.endingNo, { n: ordinal(i + 1, zh) })}${t.listSep}${state}`} data-ending-state={current ? "now" : got ? "reached" : "locked"} style={style}>
                  {sealArt ? (
                    <span aria-hidden="true" style={{ ...s.sealCoinMark, position: "relative" }}>
                      <BitmapSeal art={sealArt} lit={got} mark={got ? "play" : "unknown"} />
                    </span>
                  ) : (
                    <svg aria-hidden="true" viewBox="-30 -30 60 60" style={s.sealCoinMark}>
                      <EndingSeal cx={0} cy={0} r={18} state={got ? "normal" : "locked"} subtitle="" />
                    </svg>
                  )}
                  <span style={s.sealCoinNo}>{ordinal(i + 1, zh)}</span>
                </div>
              );
            })}
          </div>
        </ScrollThemeScope>
      ) : null}
    </div>
  );
}

export const END_LAYOUTS: LayoutRegistry<EndLayoutProps> = { classic: ClassicEnd, seal: SealEnd };

export function EndScreen(props: EndScreenProps) {
  const Layout = useScreenLayout("ending", END_LAYOUTS);
  const [echoOpen, setEchoOpen] = useState(false);
  const echoes = props.echoes ?? [];
  return (
    <>
      <Layout {...props} onEchoes={echoes.length ? () => setEchoOpen(true) : undefined} />
      {echoOpen && echoes.length ? (
        <EchoPanel echoes={echoes} voiceVolume={props.voiceVolume} muted={props.muted} onVoiceActive={props.onVoiceActive} onClose={() => setEchoOpen(false)} />
      ) : null}
    </>
  );
}
