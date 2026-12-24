/**
 * 长卷绘制组件（改造方案 §2.4、规格 §3.2）。
 * 全部是 SVG 片段，坐标即长卷模型坐标；颜色一律读 --sc-* 变量，形状取主题枚举，
 * 同一套组件服务编辑器（包在 React Flow 节点 / 边里）与剧情回廊（StoryMapView）。
 */
import { DEFAULT_THEME, getOrnament, resolveTheme, type Glyph, type OrnamentPack, type OrnamentPaint, type ThemeSpec } from "@actiwave/theme";
import type { ChoiceDot, Gate, Orientation, Point, ScrollNode, Tier, Track } from "@actiwave/story-map";
import { createContext, useContext, useId, useMemo, type CSSProperties, type ReactNode } from "react";
import { track } from "../styles/tracking";
import {
  diamond,
  fitText,
  framePath,
  hexagon,
  meanderGlyph,
  plaquePath,
  playTriangle,
  polyline,
  roundRect,
  waveGlyph,
  type Box,
} from "./shapes";

// ---------- 主题上下文 ----------

/** 组件只关心主题的形状部分；颜色走 CSS 变量 */
export type ScrollLook = Pick<ThemeSpec, "frame" | "plaque" | "track" | "ending" | "marker" | "backdrop" | "mode" | "ornament">;

const LookContext = createContext<ScrollLook>(DEFAULT_THEME);

export const useScrollLook = () => useContext(LookContext);

/** 主题 → 内容层变量（作为 style 设在长卷容器上） */
export function scrollThemeVars(theme: ThemeSpec | null | undefined): CSSProperties {
  return resolveTheme(theme ?? DEFAULT_THEME).scroll as CSSProperties;
}

/**
 * 主题作用域：提供形状，并在容器上设置 --sc-* 变量。
 * `vars={false}` 时只提供形状（变量由外层设置，如编辑器舞台）。
 */
export function ScrollThemeScope({
  theme,
  vars = true,
  className,
  style,
  children,
}: {
  theme: ThemeSpec | null | undefined;
  vars?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const t = theme ?? DEFAULT_THEME;
  const tokens = useMemo(() => (vars ? scrollThemeVars(t) : {}), [t, vars]);
  return (
    <LookContext.Provider value={t}>
      <div className={className} style={{ ...tokens, ...style }}>
        {children}
      </div>
    </LookContext.Provider>
  );
}

/** 只提供形状、不包容器（SVG 内部或已设好变量的场合） */
export function ScrollLookProvider({ look, children }: { look: ScrollLook; children: ReactNode }) {
  return <LookContext.Provider value={look}>{children}</LookContext.Provider>;
}

const v = (name: string) => `var(--sc-${name})`;

/**
 * 长卷上的固定文案：编辑器是中文界面用缺省值；剧情回廊按播放器界面语言传入（A10，英文界面不留中文）。
 */
export interface ScrollLabels {
  ending: string;
  endingMissing: string;
  start: string;
}
export const ZH_SCROLL_LABELS: ScrollLabels = { ending: "结局", endingMissing: "结局 · 待补画面", start: "开始" };
export const ScrollLabelsContext = createContext<ScrollLabels>(ZH_SCROLL_LABELS);
export const useScrollLabels = () => useContext(ScrollLabelsContext);

// ---------- 纹样包 ----------

/**
 * 长卷当前的缩放倍数：剧情回廊（StoryMapView）随平移缩放更新，编辑器不提供（按 1）。
 * 名牌文字据此反向放大（Legible），缩小查看时仍读得清。
 */
export const ScrollZoomContext = createContext(1);

/** 名牌文字最多放大到 1.5 倍：缩放到 0.67 以下才跟着变小，免得盖住相邻的节点 */
const LEGIBLE_MAX = 1.5;

/** 以 (x, y) 为原点反向放大文字，使缩放低于 1 时文字仍保持原来的屏幕字号 */
export function Legible({ x, y, children }: { x: number; y: number; children: ReactNode }) {
  const k = useContext(ScrollZoomContext);
  const s = Math.min(LEGIBLE_MAX, Math.max(1, 1 / k));
  return <g transform={s === 1 ? undefined : `translate(${x},${y}) scale(${s.toFixed(3)}) translate(${-x},${-y})`}>{children}</g>;
}

/** 当前主题选用的纹样包（未选或不存在时为 undefined） */
export const useOrnament = (): OrnamentPack | undefined => getOrnament(useScrollLook().ornament);

/** 置灰时保留的底色，其余颜色一律换成闲置色 */
const KEEP_WHEN_MUTED = new Set<OrnamentPaint>(["stage-bg", "frame-mat", "plaque-bg"]);

/** 画一个纹样图形：路径 + 语义色；muted 时转为闲置色（缺素材、未体验、未解锁） */
export function OrnamentGlyph({ glyph, transform, muted = false }: { glyph: Glyph; transform?: string; muted?: boolean }) {
  const paint = (p: OrnamentPaint) => v(muted && !KEEP_WHEN_MUTED.has(p) ? "idle" : p);
  return (
    <g transform={transform}>
      {glyph.shapes.map((s, i) => (
        <path
          key={i}
          d={s.d}
          style={{
            fill: s.fill ? paint(s.fill) : "none",
            stroke: s.stroke ? paint(s.stroke) : undefined,
            strokeWidth: s.stroke ? (s.width ?? 1) : undefined,
            strokeLinecap: "round",
            strokeLinejoin: "round",
            opacity: s.opacity,
          }}
        />
      ))}
    </g>
  );
}

const safeId = (id: string) => `sc${id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
const FONT: CSSProperties = { fontFamily: v("font") };

// ---------- 节点状态 ----------

export type BeatMedia = "video" | "frame" | "none";

/** 节点状态：编辑视图给素材状态，玩家视图给游玩进度 */
export interface ScrollNodeStatus {
  title: string;
  thumbUrl?: string | null;
  /** 每拍素材：实心 = 视频就绪；主色空心 = 有首帧；灰色空心 = 无首帧 */
  beats?: BeatMedia[];
  /** 分镜不存在或缺首帧：灰色外框、占位图标 */
  missing?: boolean;
  /** 玩家视图：未体验（剪影 + ？）、未解锁（锁） */
  state?: "seen" | "unseen" | "locked";
  /** 名牌文字覆盖（如「未体验」「未解锁」） */
  plaqueText?: string;
  /** 当前标记文字：「当前编辑」「你在这里」 */
  marker?: string;
  /**
   * 分章画卷卷尾的章节出口（ADR-064 E6，节点画成结局形状的占位）：short 写在牌匾上（「第三章」），
   * label 写在出口下方（「前往第三章」「第四章 · 未解锁」）；没进过的章置灰加锁
   */
  exit?: { short: string; label: string; open: boolean };
}

export type FrameState = "normal" | "focus" | "missing" | "orphan" | "unseen" | "locked";

// ---------- 画框 ----------

/**
 * fit：图片铺满裁切（slice，缺省）或完整放进画框（meet，图鉴里的物品图）。
 * empty：没有图片时画框里画什么（图鉴画条目名的首字）；缺省画占位图标，未解锁画锁。
 */
export function ScrollFrame({
  box,
  thumbUrl,
  state = "normal",
  fit = "slice",
  empty,
}: {
  box: Box;
  thumbUrl?: string | null;
  state?: FrameState;
  fit?: "slice" | "meet";
  empty?: ReactNode;
}) {
  const { frame } = useScrollLook();
  const pack = useOrnament();
  const uid = safeId(useId());
  const grey = state === "missing" || state === "unseen" || state === "locked";
  const glow = state === "focus" || frame === "glow";
  const showImage = thumbUrl && state !== "locked" && state !== "missing";
  return (
    <g style={state === "orphan" ? { filter: "saturate(0.15)", opacity: 0.6 } : undefined}>
      <defs>
        <linearGradient id={`${uid}g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: v("frame-a") }} />
          <stop offset="0.55" style={{ stopColor: v("frame-b") }} />
          <stop offset="1" style={{ stopColor: v("frame-c") }} />
        </linearGradient>
        <clipPath id={`${uid}c`}>
          <path d={framePath(frame, box, 3)} />
        </clipPath>
        {state === "unseen" && (
          <filter id={`${uid}b`}>
            <feGaussianBlur stdDeviation="6" />
          </filter>
        )}
      </defs>
      {glow && (
        <path
          d={framePath(frame, box, 0)}
          style={{ fill: "none", stroke: v("glow"), strokeWidth: state === "focus" ? 10 : 6, opacity: state === "focus" ? 0.3 : 0.22, filter: "blur(4px)" }}
        />
      )}
      {frame === "hairline" && (
        <path d={framePath(frame, { x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 }, 0)} style={{ fill: "none", stroke: grey ? v("idle") : v("frame-a"), strokeWidth: 0.8 }} />
      )}
      <path
        d={framePath(frame, box, 0)}
        style={
          frame === "hairline"
            ? { fill: v("frame-mat"), stroke: grey ? v("idle") : v("frame-a"), strokeWidth: 1.2 }
            : { fill: grey ? v("frame-missing") : `url(#${uid}g)`, ...(state === "unseen" ? { stroke: v("idle"), strokeDasharray: "4 3" } : {}) }
        }
      />
      <path d={framePath(frame, box, 1)} style={{ fill: v("frame-mat") }} />
      <path d={framePath(frame, box, 2)} style={{ fill: grey ? v("frame-missing") : v("frame-lining") }} />
      {showImage ? (
        <g clipPath={`url(#${uid}c)`}>
          <image
            href={thumbUrl}
            x={box.x}
            y={box.y}
            width={box.w}
            height={box.h}
            preserveAspectRatio={`xMidYMid ${fit}`}
            filter={state === "unseen" ? `url(#${uid}b)` : undefined}
          />
          {state === "unseen" && <rect x={box.x} y={box.y} width={box.w} height={box.h} style={{ fill: v("stage-bg"), opacity: 0.55 }} />}
        </g>
      ) : state === "locked" ? (
        <LockGlyph x={box.x + box.w / 2} y={box.y + box.h / 2} />
      ) : (
        (empty ?? <PlaceholderGlyph x={box.x + box.w / 2} y={box.y + box.h / 2} />)
      )}
      {state === "unseen" && (
        <text x={box.x + box.w / 2} y={box.y + box.h / 2 + 8} textAnchor="middle" style={{ ...FONT, fontSize: 24, fontWeight: 700, fill: v("ink-dim") }}>
          ？
        </text>
      )}
      {pack && <FrameOrnaments pack={pack} box={box} muted={grey} />}
    </g>
  );
}

/** 纹样包的角花（四角镜像）与上沿中饰；按标准画框 160 × 100 等比缩放 */
function FrameOrnaments({ pack, box, muted }: { pack: OrnamentPack; box: Box; muted: boolean }) {
  const k = Math.round(Math.min(box.w / 160, box.h / 100) * 1000) / 1000;
  const { x, y, w, h } = box;
  return (
    <g>
      {pack.corner &&
        (
          [
            [x, y, k, k],
            [x + w, y, -k, k],
            [x, y + h, k, -k],
            [x + w, y + h, -k, -k],
          ] as const
        ).map(([tx, ty, sx, sy], i) => <OrnamentGlyph key={i} glyph={pack.corner!} muted={muted} transform={`translate(${tx},${ty}) scale(${sx},${sy})`} />)}
      {pack.crest && <OrnamentGlyph glyph={pack.crest} muted={muted} transform={`translate(${x + w / 2},${y}) scale(${k})`} />}
    </g>
  );
}

function PlaceholderGlyph({ x, y }: { x: number; y: number }) {
  return (
    <g style={{ fill: "none", stroke: v("idle"), strokeWidth: 1.5, strokeLinejoin: "round" }}>
      <path d={roundRect({ x: x - 14, y: y - 10, w: 28, h: 20 }, 3)} />
      <path d={`M${x - 10},${y + 6}l7,-7l5,5l3,-3l5,5`} />
      <circle cx={x + 6} cy={y - 4} r={2} />
    </g>
  );
}

export function LockGlyph({ x, y }: { x: number; y: number }) {
  return (
    <g style={{ fill: "none", stroke: v("ink-dim"), strokeWidth: 1.6 }}>
      <path d={`M${x - 5},${y - 2}v-4a5,5 0 0 1 10,0v4`} />
      <path d={roundRect({ x: x - 8, y: y - 2, w: 16, h: 12 }, 2)} style={{ fill: v("ink-dim"), stroke: "none" }} />
    </g>
  );
}

// ---------- 名牌、拍点、端口 ----------

export function Plaque({
  cx,
  y,
  w,
  h = 26,
  text,
  state = "normal",
  fontSize = 13,
}: {
  cx: number;
  /** 上沿 */
  y: number;
  w: number;
  h?: number;
  text: string;
  state?: "normal" | "focus" | "muted";
  fontSize?: number;
}) {
  const { plaque: value } = useScrollLook();
  const packPlaque = useOrnament()?.plaques?.[value];
  const plaque = packPlaque?.base ?? value;
  const seal = plaque === "seal";
  const bar = plaque === "bar";
  const line = state === "focus" ? v("primary") : state === "muted" ? v("idle") : seal ? v("accent") : v("plaque-line");
  const ink = state === "muted" ? v("label-idle") : seal ? v("on-accent") : v("plaque-ink");
  const shown = fitText(text, w - (plaque === "swallowtail" || plaque === "ribbon" ? 26 : 16), fontSize);
  return (
    <g>
      {!bar && (
        <path
          d={plaquePath(plaque, cx, y, w, h)}
          style={{ fill: seal && state !== "muted" ? v("accent") : v("plaque-bg"), stroke: line, strokeWidth: state === "focus" ? 1.5 : 1 }}
        />
      )}
      {bar && (
        <>
          <rect x={cx - w / 2} y={y} width={w} height={h} style={{ fill: v("halo"), opacity: 0.75 }} />
          <path d={plaquePath(plaque, cx, y, w, h)} style={{ fill: "none", stroke: line, strokeWidth: 1.2 }} />
        </>
      )}
      {plaque === "cartouche" && (
        <path d={`M${cx + w / 2 + 3},${y + 3}v${h - 6}`} style={{ stroke: line, strokeWidth: 1.5 }} />
      )}
      {packPlaque?.cap && (
        <>
          <OrnamentGlyph glyph={packPlaque.cap} muted={state === "muted"} transform={`translate(${cx - w / 2},${y + h / 2}) scale(${h / 26})`} />
          <OrnamentGlyph glyph={packPlaque.cap} muted={state === "muted"} transform={`translate(${cx + w / 2},${y + h / 2}) scale(${-h / 26},${h / 26})`} />
        </>
      )}
      <text
        x={cx}
        y={y + h / 2}
        dy="0.36em"
        textAnchor="middle"
        style={{ ...FONT, fontSize, fontWeight: 600, letterSpacing: "0.06em", fill: ink }}
      >
        {shown}
      </text>
    </g>
  );
}

const PIP = 7;
const PIP_STEP = 14;
const PIP_MAX = 10;

export function BeatPips({ cx, y, beats }: { cx: number; y: number; beats: BeatMedia[] }) {
  const shown = beats.slice(0, PIP_MAX);
  const extra = beats.length - shown.length;
  const start = cx - ((shown.length - 1) * PIP_STEP) / 2 - (extra > 0 ? 10 : 0);
  return (
    <g>
      {shown.map((b, i) => (
        <path
          key={i}
          d={diamond(start + i * PIP_STEP, y, PIP)}
          style={
            b === "video"
              ? { fill: v("pip"), stroke: v("pip"), strokeWidth: 1 }
              : { fill: v("frame-mat"), stroke: b === "frame" ? v("pip") : v("pip-empty"), strokeWidth: 1.2 }
          }
        />
      ))}
      {extra > 0 && (
        <text x={start + shown.length * PIP_STEP - 2} y={y} dy="0.35em" style={{ ...FONT, fontSize: 10, fill: v("label-idle") }}>
          +{extra}
        </text>
      )}
    </g>
  );
}

export function Port({ x, y, muted }: { x: number; y: number; muted?: boolean }) {
  return <path d={diamond(x, y, 8)} style={{ fill: muted ? v("idle") : v("port"), stroke: v("port-line"), strokeWidth: 1.5 }} />;
}

// ---------- 开始点、选项点、条件闸 ----------

export function StartMark({ cx, cy, r = 15 }: { cx: number; cy: number; r?: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} style={{ fill: v("frame-mat"), stroke: v("primary"), strokeWidth: 2 }} />
      <circle cx={cx} cy={cy} r={r * 0.73} style={{ fill: "none", stroke: v("primary"), strokeWidth: 1, opacity: 0.55 }} />
      <path d={playTriangle(cx, cy, r * 0.62)} style={{ fill: v("primary") }} />
    </g>
  );
}

const tierStroke = (tier: Tier) => (tier === "route" ? v("primary") : tier === "exit" ? v("exit") : v("idle"));

export function ChoiceDotMark({ dot, r = 11 }: { dot: ChoiceDot; r?: number }) {
  const stroke = tierStroke(dot.tier);
  return (
    <g>
      <circle cx={dot.x} cy={dot.y} r={r} style={{ fill: v("choice-bg"), stroke, strokeWidth: 1.6 }} />
      {[-4, 0, 4].map((dx) => (
        <circle key={dx} cx={dot.x + dx * (r / 11)} cy={dot.y} r={1.4} style={{ fill: stroke }} />
      ))}
    </g>
  );
}

export function GateMark({ gate }: { gate: Gate }) {
  const ty = gate.textSide === "above" ? gate.y - 17 : gate.y + 22;
  return (
    <g style={{ opacity: gate.tier === "idle" ? 0.75 : 1 }}>
      <path d={diamond(gate.x, gate.y, 25)} style={{ fill: v("gate-fill"), stroke: v("gate-line"), strokeWidth: 1.4 }} />
      <path d={diamond(gate.x, gate.y, 14)} style={{ fill: "none", stroke: v("gate-line"), strokeWidth: 1 }} />
      <text
        x={gate.textX ?? gate.x}
        y={ty}
        textAnchor="middle"
        style={{ ...FONT, fontSize: 11, fontWeight: 600, fill: v("gate-ink"), stroke: v("halo"), strokeWidth: 3.5, paintOrder: "stroke", strokeLinejoin: "round" }}
      >
        {gate.text}
      </text>
    </g>
  );
}

// ---------- 结局章 ----------

export type EndingState = "normal" | "focus" | "missing" | "locked" | "hidden";

export function EndingSeal({
  cx,
  cy,
  r = 18,
  state = "normal",
  title,
  subtitle,
}: {
  cx: number;
  cy: number;
  r?: number;
  state?: EndingState;
  title?: string;
  subtitle?: string;
}) {
  const { ending } = useScrollLook();
  const labels = useScrollLabels();
  subtitle ??= labels.ending;
  const uid = safeId(useId());
  const hollow = state === "missing" || state === "locked" || state === "hidden";
  const core = hollow ? v("frame-missing") : `url(#${uid}e)`;
  const line = hollow ? v("idle") : v("ending-petal-line");
  const unknown = state === "locked" || state === "hidden";
  const mark = unknown ? (
    <text x={cx} y={cy} dy="0.36em" textAnchor="middle" style={{ ...FONT, fontSize: r * 0.9, fontWeight: 700, fill: v("ink-dim") }}>
      ？
    </text>
  ) : (
    <path d={playTriangle(cx, cy, r * 0.7)} style={{ fill: hollow ? v("idle") : v("on-primary") }} />
  );
  let body: ReactNode;
  const packEnding = useOrnament()?.endings?.[ending];
  if (packEnding) {
    body = (
      <>
        <OrnamentGlyph glyph={packEnding} muted={hollow} transform={`translate(${cx},${cy}) scale(${r / 18})`} />
        <circle cx={cx} cy={cy} r={((packEnding.core ?? 11) * r) / 18} style={{ fill: core }} />
        {mark}
      </>
    );
  } else switch (ending) {
    case "seal":
      body = (
        <>
          <path d={roundRect({ x: cx - r - 3, y: cy - r - 3, w: 2 * r + 6, h: 2 * r + 6 }, 4)} style={{ fill: hollow ? v("frame-missing") : v("accent"), stroke: hollow ? v("idle") : v("accent"), strokeWidth: 1.2 }} />
          <path d={roundRect({ x: cx - r + 1, y: cy - r + 1, w: 2 * r - 2, h: 2 * r - 2 }, 2)} style={{ fill: "none", stroke: hollow ? v("idle") : v("on-accent"), strokeWidth: 1, opacity: 0.7 }} />
          {unknown ? mark : (
            <text x={cx} y={cy} dy="0.36em" textAnchor="middle" style={{ fontFamily: v("font"), fontSize: r * 1.05, fontWeight: 700, fill: hollow ? v("idle") : v("on-accent") }}>
              终
            </text>
          )}
        </>
      );
      break;
    case "hex":
      body = (
        <>
          {!hollow && <path d={hexagon(cx, cy, r + 6)} style={{ fill: "none", stroke: v("glow"), strokeWidth: 6, opacity: 0.25, filter: "blur(3px)" }} />}
          <path d={hexagon(cx, cy, r + 5)} style={{ fill: v("frame-mat"), stroke: line, strokeWidth: 1.4 }} />
          <path d={hexagon(cx, cy, r)} style={{ fill: core }} />
          {mark}
        </>
      );
      break;
    case "lantern":
      body = (
        <>
          <path d={`M${cx - 6},${cy - r - 6}h12M${cx},${cy - r - 10}v4M${cx - 6},${cy + r + 6}h12M${cx},${cy + r + 6}v5`} style={{ stroke: line, strokeWidth: 1.6 }} />
          <ellipse cx={cx} cy={cy} rx={r + 2} ry={r + 5} style={{ fill: core, stroke: line, strokeWidth: 1.2 }} />
          {[-0.5, 0.5].map((k) => (
            <path key={k} d={`M${cx + k * r},${cy - r - 3}Q${cx + k * r * 1.5},${cy} ${cx + k * r},${cy + r + 3}`} style={{ fill: "none", stroke: hollow ? v("idle") : v("on-primary"), strokeWidth: 0.8, opacity: 0.5 }} />
          ))}
          {mark}
        </>
      );
      break;
    case "medallion":
    default:
      body = (
        <>
          {Array.from({ length: 8 }, (_, i) => {
            const a = (Math.PI / 4) * i;
            return (
              <circle
                key={i}
                cx={cx + 15 * (r / 18) * Math.cos(a)}
                cy={cy + 15 * (r / 18) * Math.sin(a)}
                r={8 * (r / 18)}
                style={{ fill: hollow ? v("frame-mat") : v("ending-petal"), stroke: line, strokeWidth: 1, ...(state === "hidden" ? { strokeDasharray: "3 2" } : {}) }}
              />
            );
          })}
          <circle cx={cx} cy={cy} r={r} style={{ fill: core, stroke: hollow ? v("idle") : "none", strokeWidth: 1.2 }} />
          {mark}
        </>
      );
  }
  return (
    <g>
      <defs>
        <linearGradient id={`${uid}e`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: v("ending-core-a") }} />
          <stop offset="1" style={{ stopColor: v("ending-core-b") }} />
        </linearGradient>
      </defs>
      {state === "focus" && <circle cx={cx} cy={cy} r={r + 12} style={{ fill: v("glow"), opacity: 0.18, filter: "blur(6px)" }} />}
      {body}
      {title !== undefined && (
        <text x={cx} y={cy + r + 22} textAnchor="middle" style={{ ...FONT, fontSize: 13, fontWeight: 600, fill: hollow ? v("label-idle") : v("label"), stroke: v("halo"), strokeWidth: 4, paintOrder: "stroke" }}>
          {fitText(title, 150, 13)}
        </text>
      )}
      {subtitle && (
        <text x={cx} y={cy + r + 37} textAnchor="middle" style={{ ...FONT, fontSize: 10, letterSpacing: track("0.12em"), fill: v("label-idle"), stroke: v("halo"), strokeWidth: 3, paintOrder: "stroke" }}>
          {subtitle}
        </text>
      )}
    </g>
  );
}

// ---------- 轨道 ----------

interface Stroke {
  color: string;
  width: number;
  dash?: string;
  opacity?: number;
  blur?: number;
}

/** 主题轨道样式 × 档位 → 由下到上的描边层 */
export function trackStrokes(style: ScrollLook["track"]["style"], tier: Tier, orphan: boolean): Stroke[] {
  if (orphan) return [{ color: v("idle"), width: 1.4, dash: "4 4", opacity: 0.8 }];
  const exit = { color: v("exit"), width: 1.6 };
  const idle = { color: v("idle"), width: 1.4 };
  switch (style) {
    case "glow":
      return tier === "route"
        ? [{ color: v("glow"), width: 10, opacity: 0.3, blur: 3 }, { color: v("primary"), width: 2.6 }]
        : tier === "exit"
          ? [{ color: v("glow"), width: 5, opacity: 0.18, blur: 2 }, { ...exit, width: 1.8 }]
          : [idle];
    case "ink":
      return tier === "route"
        ? [{ color: v("primary"), width: 3.4, opacity: 0.92 }]
        : tier === "exit"
          ? [{ ...exit, width: 2 }]
          : [{ ...idle, width: 1.2, opacity: 0.85 }];
    case "dashed":
      return tier === "route"
        ? [{ color: v("glow"), width: 8, opacity: 0.18, blur: 2 }, { color: v("primary"), width: 2.6, dash: "9 5" }]
        : tier === "exit"
          ? [{ ...exit, dash: "6 5" }]
          : [{ ...idle, dash: "4 5" }];
    case "double":
    case "pixel":
    default:
      return tier === "route"
        ? [{ color: v("glow"), width: 10, opacity: 0.22, blur: 3 }, { color: v("primary"), width: 4.4 }, { color: v("track-core"), width: 1.4 }]
        : tier === "exit"
          ? [exit]
          : [idle];
  }
}

export function TrackPath({ track, emphasis = false }: { track: Track; emphasis?: boolean }) {
  const { track: look } = useScrollLook();
  const d = look.style === "pixel" ? polyline(track.points) : track.path;
  const layers = trackStrokes(look.style, track.tier, track.orphan);
  const square = look.style === "pixel";
  return (
    <g>
      {emphasis && <path d={d} style={{ fill: "none", stroke: v("primary"), strokeWidth: 7, opacity: 0.25 }} />}
      {layers.map((s, i) => (
        <path
          key={i}
          d={d}
          style={{
            fill: "none",
            stroke: s.color,
            strokeWidth: s.width,
            strokeDasharray: s.dash,
            opacity: s.opacity,
            filter: s.blur ? `blur(${s.blur}px)` : undefined,
            strokeLinecap: square ? "square" : "round",
            strokeLinejoin: square ? "miter" : "round",
          }}
        />
      ))}
      {look.meander && track.meander && track.tier === "idle" && !track.orphan && (
        <MeanderMark track={track} />
      )}
    </g>
  );
}

function MeanderMark({ track }: { track: Track }) {
  const m = track.meander!;
  const packMark = useOrnament()?.trackMark;
  // 所在段的方向
  let vertical = false;
  for (let i = 1; i < track.points.length; i++) {
    const a = track.points[i - 1]!;
    const b = track.points[i]!;
    if (Math.abs(a.x - b.x) < 0.5 && Math.min(a.y, b.y) <= m.y && m.y <= Math.max(a.y, b.y)) vertical = true;
  }
  if (packMark) return <OrnamentGlyph glyph={packMark} transform={`translate(${m.x},${m.y})${vertical ? " rotate(90)" : ""}`} />;
  return (
    <g>
      <path d={vertical ? `M${m.x},${m.y - 10}V${m.y + 10}` : `M${m.x - 10},${m.y}H${m.x + 10}`} style={{ stroke: v("stage-bg"), strokeWidth: 4 }} />
      <path d={meanderGlyph(m.x, m.y, vertical)} style={{ fill: "none", stroke: v("idle"), strokeWidth: 1.4, strokeLinejoin: "miter" }} />
    </g>
  );
}

export function TrackLabelText({ track }: { track: Track }) {
  if (!track.label) return null;
  const { text, x, y, anchor } = track.label;
  const strong = track.tier === "route";
  return (
    <text
      x={x}
      y={y}
      textAnchor={anchor}
      style={{
        ...FONT,
        fontSize: 12,
        fontWeight: strong ? 600 : 500,
        fill: strong ? v("label") : v("label-idle"),
        stroke: v("halo"),
        strokeWidth: 4,
        strokeLinejoin: "round",
        paintOrder: "stroke",
      }}
    >
      {fitText(text, 140, 12)}
    </text>
  );
}

// ---------- 当前标记 ----------

/** 画框上方的当前标记；(cx, bottom) 为标记底边中点 */
export function CurrentMarker({ cx, bottom, text }: { cx: number; bottom: number; text: string }) {
  const { marker } = useScrollLook();
  const packMarker = useOrnament()?.markers?.[marker];
  const tw = Math.max(36, text.length * 12);
  const total = tw + 24;
  const x0 = cx - total / 2;
  const y = bottom - 8;
  let glyph: ReactNode;
  if (packMarker) glyph = <OrnamentGlyph glyph={packMarker} transform={`translate(${x0 + 8},${y - 1})`} />;
  else switch (marker) {
    case "seal":
      glyph = (
        <>
          <rect x={x0} y={y - 9} width={16} height={16} rx={2} style={{ fill: v("accent") }} />
          <text x={x0 + 8} y={y - 1} dy="0.36em" textAnchor="middle" style={{ ...FONT, fontSize: 11, fontWeight: 700, fill: v("on-accent") }}>
            此
          </text>
        </>
      );
      break;
    case "cursor":
      glyph = <rect x={x0 + 4} y={y - 9} width={8} height={16} style={{ fill: v("primary") }} />;
      break;
    case "dot":
      glyph = (
        <>
          <circle cx={x0 + 8} cy={y - 1} r={8} style={{ fill: v("glow"), opacity: 0.3, filter: "blur(2px)" }} />
          <circle cx={x0 + 8} cy={y - 1} r={4} style={{ fill: v("primary") }} />
        </>
      );
      break;
    case "logo":
    default:
      glyph = <path d={waveGlyph(x0, y - 8, 18)} style={{ fill: "none", stroke: v("primary"), strokeWidth: 2, strokeLinecap: "round" }} />;
  }
  return (
    <g>
      {glyph}
      <text
        x={x0 + 24}
        y={y}
        dy="0.3em"
        style={{ ...FONT, fontSize: 12, fontWeight: 600, fill: v("primary"), stroke: v("halo"), strokeWidth: 3.5, paintOrder: "stroke" }}
      >
        {text}
      </text>
    </g>
  );
}

// ---------- 整个节点 ----------

const PLAQUE_H = 26;

/**
 * 一个节点的全部图形（画框 + 名牌 + 拍点 + 端口 + 当前标记，或开始点、结局章）。
 * 坐标为长卷模型坐标；编辑器在 React Flow 节点里用 `<g transform>` 平移到节点原点。
 */
export function ScrollNodeGlyph({
  node,
  status,
  orientation,
  geometry,
  plaqueFont,
}: {
  node: ScrollNode<unknown>;
  status?: ScrollNodeStatus;
  orientation: Orientation;
  geometry: { startRadius: number; endingRadius: number };
  plaqueFont?: number;
}) {
  const labels = useScrollLabels();
  const { rect, center } = node;
  if (node.kind === "start") return <StartMark cx={center.x} cy={center.y} r={geometry.startRadius} />;
  if (status?.exit) return <ChapterExitGlyph node={node} exit={status.exit} />;
  if (node.kind === "ending") {
    const state: EndingState = status?.state === "locked" ? "locked" : status?.state === "unseen" ? "hidden" : status?.missing || !status?.thumbUrl ? "missing" : node.focus ? "focus" : "normal";
    return (
      <g style={!node.reachable ? { filter: "saturate(0.15)", opacity: 0.6 } : undefined}>
        <EndingSeal
          cx={center.x}
          cy={center.y}
          r={geometry.endingRadius}
          state={state}
          title={status?.plaqueText ?? status?.title ?? ""}
          subtitle={state === "missing" && status?.state === undefined ? labels.endingMissing : labels.ending}
        />
        {status?.marker && <CurrentMarker cx={center.x} bottom={rect.y - 6} text={status.marker} />}
      </g>
    );
  }
  const frameState: FrameState =
    status?.state === "locked" ? "locked" : status?.state === "unseen" ? "unseen" : status?.missing ? "missing" : !node.reachable ? "orphan" : node.focus ? "focus" : "normal";
  const muted = frameState === "missing" || frameState === "locked" || frameState === "unseen";
  const plaqueW = rect.w - 32;
  const plaqueY = rect.y + rect.h - PLAQUE_H / 2;
  const fontSize = plaqueFont ?? (orientation === "tb" ? 11 : 13);
  const lr = orientation === "lr";
  return (
    <g>
      <ScrollFrame box={rect} thumbUrl={status?.thumbUrl} state={frameState} />
      <Legible x={center.x} y={plaqueY}>
        <Plaque
          cx={center.x}
          y={plaqueY}
          w={plaqueW}
          h={orientation === "tb" ? 22 : PLAQUE_H}
          fontSize={fontSize}
          text={status?.plaqueText ?? status?.title ?? ""}
          state={node.focus ? "focus" : muted ? "muted" : "normal"}
        />
      </Legible>
      {status?.beats && status.beats.length > 0 && <BeatPips cx={center.x} y={plaqueY + PLAQUE_H + 9} beats={status.beats} />}
      {lr ? (
        <>
          <Port x={rect.x} y={center.y} muted={muted} />
          <Port x={rect.x + rect.w} y={center.y} muted={muted} />
        </>
      ) : (
        <Port x={center.x} y={rect.y} muted={muted} />
      )}
      {status?.marker && (lr ? (
        <CurrentMarker cx={center.x} bottom={rect.y - 6} text={status.marker} />
      ) : (
        <g>
          <rect x={rect.x + 6} y={rect.y + 6} width={status.marker.length * 11 + 12} height={18} rx={9} style={{ fill: v("primary") }} />
          <text x={rect.x + 12} y={rect.y + 15} dy="0.35em" style={{ ...FONT, fontSize: 11, fontWeight: 600, fill: v("on-primary") }}>
            {status.marker}
          </text>
        </g>
      ))}
    </g>
  );
}

// ---------- 章节出口（ADR-064 E6） ----------

/** 纹样包出口造型的缩放（设计约 170 宽 → 105 左右） */
const EXIT_SCALE = 0.62;
/** 造型落地点在节点中心下方多少：轨道从中心进来，出口立在轨道尽头 */
const EXIT_BASE = 40;

/**
 * 出口占的外框（命中与取景用）：纹样包造型约 140 × 140，通用出口是一枚胶囊加下方文字。
 * 回廊据此放大出口节点的 outline 与长卷 bounds。
 */
export function chapterExitBox(center: Point, pack: boolean): Box {
  return pack
    ? { x: center.x - 70, y: center.y + EXIT_BASE - 112, w: 140, h: 140 }
    : { x: center.x - 64, y: center.y - 24, w: 128, h: 72 };
}

/** 卷尾出口：纹样包有出口造型时画造型（牌匾写章序），没有时画通用胶囊；下方写去向；没进过的章置灰加锁 */
export function ChapterExitGlyph({ node, exit }: { node: ScrollNode<unknown>; exit: NonNullable<ScrollNodeStatus["exit"]> }) {
  const art = useOrnament()?.player?.scenery?.exit;
  const { center, outline } = node;
  const muted = !exit.open;
  const hit = <rect x={outline.x} y={outline.y} width={outline.w} height={outline.h} style={{ fill: "transparent" }} />;
  const labelStyle: CSSProperties = {
    ...FONT,
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: track(2),
    fill: muted ? v("label-idle") : v("label"),
    stroke: v("halo"),
    strokeWidth: 3.5,
    paintOrder: "stroke",
    strokeLinejoin: "round",
  };
  if (art) {
    const by = center.y + EXIT_BASE;
    const k = EXIT_SCALE;
    const p = art.plaque;
    const px = center.x + (p.x + p.w / 2) * k;
    const py = by + (p.y + p.h / 2) * k;
    return (
      <g data-chapter-exit={exit.open ? "open" : "locked"} style={muted ? { opacity: 0.7 } : undefined}>
        {hit}
        <OrnamentGlyph glyph={art} muted={muted} transform={`translate(${center.x},${by}) scale(${k})`} />
        {muted ? (
          <LockGlyph x={px} y={py - 3} />
        ) : (
          <text x={px} y={py} dy="0.35em" textAnchor="middle" style={{ ...FONT, fontSize: Math.min(13, p.h * k * 0.62), fontWeight: 600, letterSpacing: 1, fill: v(art.ink) }}>
            {exit.short}
          </text>
        )}
        <text x={center.x} y={by + 20} textAnchor="middle" style={labelStyle}>
          {exit.label}
        </text>
      </g>
    );
  }
  const w = 112;
  const h = 34;
  const x = center.x - w / 2;
  const y = center.y - h / 2;
  return (
    <g data-chapter-exit={exit.open ? "open" : "locked"}>
      {hit}
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={h / 2}
        style={{ fill: v("plaque-bg"), stroke: muted ? v("idle") : v("primary"), strokeWidth: 1.5, strokeDasharray: muted ? "5 4" : undefined }}
      />
      {muted ? <LockGlyph x={x + 22} y={center.y - 2} /> : null}
      <text x={muted ? center.x + 8 : center.x - 8} y={center.y} dy="0.35em" textAnchor="middle" style={{ ...FONT, fontSize: 14, fontWeight: 600, letterSpacing: 1, fill: muted ? v("label-idle") : v("plaque-ink") }}>
        {exit.short}
      </text>
      {muted ? null : <path d={`M${x + w - 34},${center.y}h16m-5,-5l5,5l-5,5`} style={{ fill: "none", stroke: v("primary"), strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }} />}
      <text x={center.x} y={y + h + 18} textAnchor="middle" style={labelStyle}>
        {exit.label}
      </text>
    </g>
  );
}
