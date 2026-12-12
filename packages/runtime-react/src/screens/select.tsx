"use client";
import { useEffect, useRef } from "react";
import type { EngineCommand, PlayEntity } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { useIsPreview } from "../layout";
import { useS } from "../styles-context";
import { PlayerButton, PlayerPlate } from "./button";
import { PlayerPanel } from "./panel";
import { useScreenLayout, type LayoutRegistry } from "./registry";
import { CloseGlyph } from "./pack-art";
import { PageBackdrop } from "./page-backdrop";
import { scriptLang } from "../styles/tracking";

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
      <PageBackdrop />
      <div style={s.hud}>
        {/* 左侧留空占位,关闭按钮仍靠右;原来这里显示内部标签「选角」(UI 巡检 2026-12) */}
        <span style={s.hint} aria-hidden />
        {onExit ? (
          <button type="button" style={s.iconBtn} title={t.exit} aria-label={t.exit} onClick={onExit}>
            <CloseGlyph />
          </button>
        ) : null}
      </div>
      <h2 style={s.selectPrompt} lang={scriptLang(cmd.prompt)}>{cmd.prompt ?? t.castPrompt}</h2>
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

/** 选角后的身份题卡要不要出现:主角在图鉴资料里写了头衔或一句介绍才出现(没写过的作品与改版前一样直接开始) */
export function identityOf(entity: PlayEntity | undefined): PlayEntity | null {
  return entity && entity.type === "character" && (entity.player?.title || entity.player?.intro) ? entity : null;
}

/**
 * 身份题卡(ADR-063 C6):选角后亮出主角的名字、头衔与一句介绍,停住等玩家点「领取身份」再开始第一拍。
 * 内容取自主角的图鉴资料;立绘用选角卡上的那张(没有时用实体主图)。
 */
export function IdentityScreen({ entity, portraitUrl, onClaim }: { entity: PlayEntity; portraitUrl?: string; onClaim: () => void }) {
  const s = useS();
  const t = useStrings();
  const preview = useIsPreview();
  const claim = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!preview) claim.current?.querySelector<HTMLElement>("button")?.focus();
  }, [preview]);
  const img = portraitUrl ?? entity.fullFrontUrl ?? entity.portraitUrl;
  const p = entity.player;
  return (
    <div style={{ ...s.layer, ...s.identityLayer }} data-identity={entity.id}>
      <PageBackdrop />
      <h2 style={s.identityHeading}>{t.identityHeading}</h2>
      <PlayerPanel variant="card" style={s.identityPanel} glassStyle={s.identityGlass} bodyStyle={s.identityBody}>
        {(ps) => (
          <>
            {img ? (
              <div style={ps.identityPortrait}>
                <img src={img} alt={entity.name} style={ps.identityImg} />
              </div>
            ) : null}
            {p?.title ? <span style={ps.identityTitle} lang={scriptLang(p.title)}>{p.title}</span> : null}
            <PlayerPlate roundedStyle={ps.identityName!} shapedStyle={ps.identityPlate!} lang={scriptLang(entity.name)}>
              {entity.name}
            </PlayerPlate>
            {p?.intro ? <p style={ps.identityIntro}>{p.intro}</p> : null}
            <div ref={claim} style={ps.identityActions}>
              <PlayerButton state="primary" roundedStyle={{ ...ps.menuBtn, ...ps.primaryBtn, ...ps.identityBtn }} shapedStyle={ps.identityBtn!} onClick={onClaim}>
                {t.identityClaim}
              </PlayerButton>
            </div>
          </>
        )}
      </PlayerPanel>
    </div>
  );
}
