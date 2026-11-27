import type { ReactNode } from "react";
import { getOrnament, getPreset, normalizeTheme, type Glyph, type ThemeSpec, type Tile } from "@actiwave/theme";
import { OrnamentGlyph, ScrollThemeScope } from "../src/scroll";

/**
 * 纹样包图形样张（`?view=sheet&pack=tang-palace`）：把纹样包的播放器图形按播放器里的大致尺寸摆出来，
 * 同时放在暗色与亮色两套语义色下，检查图形在两种底色上都看得见。只用于目测，不进截图矩阵。
 */
const v = (name: string) => `var(--sc-${name})`;

function Cell({ title, w, h, children }: { title: string; w: number; h: number; children: ReactNode }) {
  return (
    <figure style={{ margin: 0 }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block", border: `1px dashed ${v("idle")}` }}>
        {children}
      </svg>
      <figcaption style={{ marginTop: 6, fontSize: 12, color: v("ink-dim") }}>{title}</figcaption>
    </figure>
  );
}

/** 竖直平铺一段轴身 */
function TileColumn({ tile, x, y, height }: { tile: Tile; x: number; y: number; height: number }) {
  const count = Math.ceil(height / tile.h);
  return (
    <g>
      <clipPath id={`rod-${x}-${y}`}>
        <rect x={x} y={y} width={tile.w} height={height} />
      </clipPath>
      <g clipPath={`url(#rod-${x}-${y})`}>
        {Array.from({ length: count }, (_, i) => (
          <OrnamentGlyph key={i} glyph={tile} transform={`translate(${x},${y + i * tile.h})`} />
        ))}
      </g>
    </g>
  );
}

/** 一侧端饰 + 镜像的另一侧 */
function Capped({ cap, x, y, w, h, scale }: { cap?: Glyph; x: number; y: number; w: number; h: number; scale: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={4} style={{ fill: v("accent"), stroke: v("primary"), strokeWidth: 1.4 }} />
      {cap && <OrnamentGlyph glyph={cap} transform={`translate(${x},${y + h / 2}) scale(${scale})`} />}
      {cap && <OrnamentGlyph glyph={cap} transform={`translate(${x + w},${y + h / 2}) scale(${-scale},${scale})`} />}
      <text x={x + w / 2} y={y + h / 2 + 6} textAnchor="middle" style={{ fill: v("on-accent"), fontSize: 17, letterSpacing: 4 }}>
        回去报信
      </text>
    </g>
  );
}

function Sheet({ theme, label }: { theme: ThemeSpec; label: string }) {
  const pack = getOrnament(theme.ornament);
  if (!pack) return <p>主题没有纹样包</p>;
  const plaque = pack.plaques ? Object.values(pack.plaques)[0] : undefined;
  const ending = pack.endings ? Object.values(pack.endings)[0] : undefined;
  const badge = pack.badges ? Object.values(pack.badges)[0] : undefined;
  const { rodCap, rod, endingMotif } = pack.player ?? {};
  const cornerAt = (x: number, y: number, sx: number, sy: number) =>
    pack.corner && <OrnamentGlyph glyph={pack.corner} transform={`translate(${x},${y}) scale(${sx * 1.6},${sy * 1.6})`} />;

  return (
    <ScrollThemeScope theme={theme} style={{ padding: 24, background: v("stage-bg"), color: v("ink"), fontFamily: "serif" }}>
      <h2 style={{ margin: "0 0 16px", fontSize: 16 }}>
        {pack.name} · {label}
      </h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(2, max-content)", gap: 20 }}>
        <Cell title="按钮：名牌端饰 × 2.2（button）" w={320} h={110}>
          <Capped cap={plaque?.cap} x={50} y={33} w={220} h={44} scale={2.2} />
        </Cell>
        <Cell title="新内容角标 × 1 与 × 3（badge）" w={320} h={110}>
          <text x={24} y={64} style={{ fill: v("ink"), fontSize: 28, letterSpacing: 6 }}>
            图　鉴
          </text>
          {badge && <OrnamentGlyph glyph={badge} transform="translate(150,40)" />}
          {badge && <OrnamentGlyph glyph={badge} transform="translate(240,55) scale(3)" />}
        </Cell>
        <Cell title="面板：角花 × 1.6 + 上沿中饰 × 1.6（panel）" w={320} h={220}>
          <rect x={30} y={30} width={260} height={160} style={{ fill: v("frame-mat"), stroke: v("primary"), strokeWidth: 1.2 }} />
          {cornerAt(30, 30, 1, 1)}
          {cornerAt(290, 30, -1, 1)}
          {cornerAt(30, 190, 1, -1)}
          {cornerAt(290, 190, -1, -1)}
          {pack.crest && <OrnamentGlyph glyph={pack.crest} transform="translate(160,30) scale(1.6)" />}
        </Cell>
        <Cell title="卷轴：轴头 + 平铺轴身（panel: scroll）" w={320} h={220}>
          <rect x={70} y={26} width={180} height={168} style={{ fill: v("frame-mat") }} />
          {rod && <TileColumn tile={rod} x={36} y={22} height={176} />}
          {rod && <TileColumn tile={rod} x={250} y={22} height={176} />}
          {rodCap && (
            <>
              <OrnamentGlyph glyph={rodCap} transform="translate(53,16)" />
              <OrnamentGlyph glyph={rodCap} transform="translate(53,204) scale(1,-1)" />
              <OrnamentGlyph glyph={rodCap} transform="translate(267,16)" />
              <OrnamentGlyph glyph={rodCap} transform="translate(267,204) scale(1,-1)" />
            </>
          )}
        </Cell>
        <Cell title="结局页：背景纹 × 0.4（不透明度 0.12）+ 结局章 × 2.5" w={320} h={260}>
          {endingMotif && (
            <g opacity={0.12}>
              <OrnamentGlyph glyph={endingMotif} transform="translate(160,130) scale(0.4)" />
            </g>
          )}
          {ending && <OrnamentGlyph glyph={ending} transform="translate(160,130) scale(2.5)" />}
        </Cell>
        <Cell title="结局页背景纹原尺寸局部（不透明度 1，检查路径）" w={320} h={260}>
          {endingMotif && <OrnamentGlyph glyph={endingMotif} transform="translate(160,130) scale(0.45)" />}
        </Cell>
      </div>
    </ScrollThemeScope>
  );
}

export function GraphicsSheet({ packId }: { packId: string }) {
  const culture = getPreset(packId === "tang-palace" ? "tang" : packId);
  const dark = culture ? normalizeTheme(culture.theme) : null;
  const ink = getPreset("ink")!.theme;
  const light = normalizeTheme({ ...ink, source: "custom", ornament: packId });
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 24, padding: 24, background: "#777", minHeight: "100%", boxSizing: "border-box" }}>
      {dark && <Sheet theme={dark} label="暗色（文化预设）" />}
      <Sheet theme={light} label="亮色（水墨色板 + 同一纹样包）" />
    </div>
  );
}
