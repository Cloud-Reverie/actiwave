/**
 * 长卷舞台背景与只读视图（改造方案 §2.4）。
 * - ScrollBackdrop：封面虚化 → 洗色 → 主题纹理 → 内描边（规格 §3.1），HTML 层，铺满父容器。
 * - StoryMapView：不依赖 React Flow 的只读长卷，自带平移、缩放、点选；剧情回廊与样式面板预览用。
 */
import { DEFAULT_THEME, getOrnament, type Glyph, type StageLayerSet, type ThemeSpec, type Tile } from "@actiwave/theme";
import { roadsOf, scatterDecor, type SceneRole, type ScrollModel, type Tier } from "@actiwave/story-map";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import {
  ChoiceDotMark,
  GateMark,
  OrnamentGlyph,
  ScrollLookProvider,
  ScrollNodeGlyph,
  ScrollZoomContext,
  TrackLabelText,
  TrackPath,
  scrollThemeVars,
  useScrollLabels,
  useScrollLook,
  type ScrollLook,
  type ScrollNodeStatus,
} from "./parts";
import { DecorLayer, RoadPath, RoadStub, SceneryChoiceGlyph, SceneryNodeGlyph } from "./scenery";
import { StageLayers } from "./stage";

const v = (name: string) => `var(--sc-${name})`;
const FILL: CSSProperties = { position: "absolute", inset: 0, pointerEvents: "none" };

/**
 * panorama：纹样包全景位图（ADR-061 补充九），有就替代封面虚化与纹理，底部对齐铺满；洗色减半保证文字可读。
 */
export function ScrollBackdrop({
  coverUrl,
  panorama,
  look: lookProp,
  stage = "canvas",
}: {
  coverUrl?: string | null;
  panorama?: string | null;
  look?: ScrollLook;
  /** 主题背景用哪组层（ADR-068）：剧情分支画布与样式预览用 canvas，剧情回廊用 gallery */
  stage?: StageLayerSet;
}) {
  const ctx = useScrollLook();
  const look = lookProp ?? ctx;
  const { cover, blur, texture } = look.backdrop;
  const wash = panorama ? look.backdrop.wash * 0.5 : look.backdrop.wash;
  const dark = look.mode === "dark";
  return (
    <div aria-hidden style={{ ...FILL, overflow: "hidden", background: v("stage-bg"), borderRadius: "inherit" }}>
      {panorama ? (
        <div
          data-panorama
          style={{
            ...FILL,
            backgroundImage: `url("${panorama.replace(/["\\]/g, "")}")`,
            backgroundSize: "cover",
            backgroundPosition: "center bottom",
          }}
        />
      ) : coverUrl && cover > 0 && (
        <div
          style={{
            position: "absolute",
            inset: -blur * 2,
            backgroundImage: `url("${coverUrl.replace(/["\\]/g, "")}")`,
            backgroundSize: "cover",
            backgroundPosition: "center",
            filter: `blur(${blur}px) saturate(0.45) brightness(${dark ? 0.7 : 1.15})`,
            opacity: cover,
          }}
        />
      )}
      <div
        style={{
          ...FILL,
          background: `linear-gradient(180deg, color-mix(in srgb, ${v("stage-wash")} ${Math.round(wash * 100)}%, transparent), color-mix(in srgb, ${v("stage-wash")} ${Math.round(wash * 80)}%, transparent))`,
        }}
      />
      <StageLayers set={stage} ornament={look.ornament} panorama={!!panorama}>
        {!panorama && <Texture kind={texture} ornament={look.ornament} />}
      </StageLayers>
      <div style={{ ...FILL, borderRadius: "inherit", boxShadow: `inset 0 0 0 1px ${v("plaque-line")}` }} />
    </div>
  );
}

/** 纹样包纹理：平铺单元与 / 或底部对齐的整幅 */
function PackTexture({ texture }: { texture: { tile?: Tile; scene?: Glyph } }) {
  const id = `sc-tex${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <>
      {texture.tile && (
        <svg style={FILL} width="100%" height="100%">
          <defs>
            <pattern id={id} width={texture.tile.w} height={texture.tile.h} patternUnits="userSpaceOnUse">
              <OrnamentGlyph glyph={texture.tile} />
            </pattern>
          </defs>
          <rect width="100%" height="100%" style={{ fill: `url(#${id})` }} />
        </svg>
      )}
      {texture.scene && (
        <svg style={FILL} width="100%" height="100%" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMax slice">
          <OrnamentGlyph glyph={texture.scene} />
        </svg>
      )}
    </>
  );
}

/** 主题纹理（底纹）：纹样包追加的或内置的；播放器的选角、结算、结局页也用它（PageBackdrop） */
export function BackdropTexture({ kind, ornament }: { kind: string; ornament?: string }) {
  return <Texture kind={kind} ornament={ornament} />;
}

function Texture({ kind, ornament }: { kind: string; ornament?: string }) {
  const packTexture = getOrnament(ornament)?.textures?.[kind];
  const svg = (children: ReactNode, aspect = "xMidYMax slice") => (
    <svg style={FILL} width="100%" height="100%" viewBox="0 0 1200 700" preserveAspectRatio={aspect}>
      {children}
    </svg>
  );
  if (packTexture) return <PackTexture texture={packTexture} />;
  switch (kind) {
    case "ribbon":
      return svg(
        <g style={{ fill: "none" }}>
          <path d="M-40,560 C220,460 420,640 700,540 S1080,430 1260,520" style={{ stroke: v("primary"), strokeWidth: 70, opacity: 0.06 }} />
          <path d="M-40,610 C260,520 470,690 760,590 S1100,500 1260,580" style={{ stroke: v("frame-b"), strokeWidth: 44, opacity: 0.08 }} />
          <path d="M-40,520 C240,430 440,600 720,505 S1090,400 1260,470" style={{ stroke: v("accent"), strokeWidth: 26, opacity: 0.06 }} />
          <path d="M-40,560 C220,460 420,640 700,540 S1080,430 1260,520" style={{ stroke: v("primary"), strokeWidth: 1.2, opacity: 0.22 }} />
          <path d="M-40,140 C260,60 520,190 800,110 S1120,40 1260,90" style={{ stroke: v("frame-b"), strokeWidth: 36, opacity: 0.05 }} />
          <path d="M-40,140 C260,60 520,190 800,110 S1120,40 1260,90" style={{ stroke: v("accent"), strokeWidth: 1, opacity: 0.18 }} />
        </g>,
      );
    case "mountains":
      return svg(
        <g>
          <path d="M0,520 L120,430 L210,480 L330,380 L470,470 L560,420 L700,500 L820,400 L950,470 L1080,410 L1200,460 V700 H0Z" style={{ fill: v("ink"), opacity: 0.05 }} />
          <path d="M0,590 L150,520 L260,560 L400,490 L520,560 L660,500 L790,570 L930,510 L1060,560 L1200,520 V700 H0Z" style={{ fill: v("ink"), opacity: 0.07 }} />
          <path d="M0,650 L180,600 L320,630 L480,590 L640,640 L800,600 L980,640 L1200,610 V700 H0Z" style={{ fill: v("ink"), opacity: 0.09 }} />
        </g>,
      );
    case "grid": {
      const lines: ReactNode[] = [];
      for (let i = 0; i < 9; i++) {
        const y = 420 + Math.pow(i / 8, 1.8) * 280;
        lines.push(<path key={`h${i}`} d={`M0,${y.toFixed(1)}H1200`} />);
      }
      for (let i = -10; i <= 10; i++) lines.push(<path key={`v${i}`} d={`M${600 + i * 40},420L${600 + i * 160},700`} />);
      return svg(
        <g style={{ fill: "none", stroke: v("primary"), strokeWidth: 1, opacity: 0.16 }}>
          {lines}
          <path d="M0,420H1200" style={{ strokeWidth: 2, opacity: 0.6 }} />
        </g>,
        "xMidYMax slice",
      );
    }
    case "rain":
      return (
        <svg style={FILL} width="100%" height="100%">
          <defs>
            <pattern id="sc-rain" width="46" height="64" patternUnits="userSpaceOnUse">
              <path d="M10,0 l-6,18 M34,30 l-6,18 M22,52 l-4,12" style={{ stroke: v("ink-dim"), strokeWidth: 1, opacity: 0.22 }} />
            </pattern>
          </defs>
          <rect width="100%" height="100%" style={{ fill: "url(#sc-rain)" }} />
        </svg>
      );
    default:
      return null;
  }
}

// ---------- 只读视图 ----------

interface View {
  x: number;
  y: number;
  k: number;
}

export interface StoryMapViewProps<S extends ScrollNodeStatus> {
  model: ScrollModel<S>;
  /** 设定变量与形状；不传时沿用外层的 ScrollThemeScope */
  theme?: ThemeSpec | null;
  coverUrl?: string | null;
  backdrop?: boolean;
  onSelect?: (nodeId: string) => void;
  /** 打开时居中到该节点；缺省整图入屏 */
  center?: string | null;
  /**
   * 整图入屏时缩放的下限（剧情回廊：首帧与名牌要看得清）。整图按它放不下时不再硬塞一屏，
   * 改为从 anchor 那一幕（如「你在这里」）或长卷开头看起，其余靠拖动、滚轮。
   */
  readableZoom?: number;
  anchor?: string | null;
  /** 鼠标停在看过的幕上时，在节点上方浮出大图与标题（剧情回廊横屏用；触屏不触发） */
  preview?: boolean;
  interactive?: boolean;
  minZoom?: number;
  maxZoom?: number;
  padding?: number;
  className?: string;
  style?: CSSProperties;
  /** 叠加在 SVG 坐标系里的额外内容（如回廊的图例、提示） */
  children?: ReactNode;
  ariaLabel?: string;
  /**
   * 剧情回廊的中层造型（B2a）：节点 id → 造型角色。纹样包有 player.scenery 且是横向长卷时，
   * 关键幕画建筑、过场幕画小造型、轨道画道路；否则照常画画框与轨道。
   */
  scenery?: Map<string, SceneRole>;
  /** 点缀散布的种子（B2b）：同一作品同一剧情线每次打开点缀位置一样 */
  decorSeed?: string;
}

const SCENERY_HEADROOM = 80;
const SCENERY_SIDE = 48;

/** 这个角色由回廊造型画（关键幕、过场幕；纹样包有结局殿宇时结局也是） */
function sceneryDrawn(role: SceneRole | undefined, art: { ending?: unknown }): boolean {
  return role === "key" || role === "minor" || (role === "ending" && !!art.ending);
}

const TIER_ORDER: Record<Tier, number> = { idle: 0, exit: 1, route: 2 };

export function StoryMapView<S extends ScrollNodeStatus>(props: StoryMapViewProps<S>) {
  const { model, theme, coverUrl, backdrop = true, onSelect, center, readableZoom, anchor, preview = false, interactive = true, minZoom = 0.3, maxZoom = 2.5, padding = 32, className, style, children, ariaLabel = "剧情长卷", scenery, decorSeed = "" } = props;
  const labels = useScrollLabels();
  const outerLook = useScrollLook();
  const look: ScrollLook | null = theme === undefined ? null : (theme ?? DEFAULT_THEME);
  const art = scenery && model.orientation === "lr" ? getOrnament((look ?? outerLook).ornament)?.player?.scenery : undefined;
  const roads = useMemo(() => (art ? new Map(roadsOf(model).map((r) => [r.id, r])) : null), [art, model]);
  const decor = useMemo(
    () => (art?.decor?.length ? scatterDecor(model, art.decor, { seed: decorSeed, headroom: SCENERY_HEADROOM }) : []),
    [art, model, decorSeed],
  );
  const vars = useMemo(() => (look ? scrollThemeVars(theme ?? DEFAULT_THEME) : {}), [look, theme]);
  const box = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState<View | null>(null);
  const moved = useRef(false);
  const touched = useRef(false);
  const [hover, setHover] = useState<string | null>(null);

  const fit = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    if (!width || !height) return;
    // 造型模式：关键幕建筑高出画框（屋顶约 70），取景向上多留一截
    // 造型比画框高（顶上留天空），结局殿宇比结局章宽（两侧各留一截）
    const side = art?.ending ? SCENERY_SIDE : 0;
    const b = art
      ? { x: model.bounds.x - side, y: model.bounds.y - SCENERY_HEADROOM, w: model.bounds.w + 2 * side, h: model.bounds.h + SCENERY_HEADROOM }
      : model.bounds;
    const k = Math.min(maxZoom, Math.max(minZoom, Math.min((width - 2 * padding) / Math.max(1, b.w), (height - 2 * padding) / Math.max(1, b.h))));
    const target = center ? model.nodes.find((n) => n.id === center) : undefined;
    if (target) {
      const kk = Math.max(k, Math.min(1, maxZoom));
      setView({ k: kk, x: width / 2 - target.center.x * kk, y: height / 2 - target.center.y * kk });
    } else if (readableZoom && k < readableZoom) {
      const kk = Math.min(readableZoom, maxZoom);
      const focus = (anchor ? model.nodes.find((n) => n.id === anchor) : undefined) ?? model.nodes.find((n) => n.kind === "start");
      setView({
        k: kk,
        x: fitPan(b.x, b.w, kk, width, padding, anchor ? focus?.center.x : undefined),
        y: fitPan(b.y, b.h, kk, height, padding, focus?.center.y),
      });
    } else {
      setView({ k, x: (width - b.w * k) / 2 - b.x * k, y: (height - b.h * k) / 2 - b.y * k });
    }
  }, [model, center, readableZoom, anchor, minZoom, maxZoom, padding, art]);

  useLayoutEffect(() => {
    if (!touched.current) fit();
  }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (!touched.current) fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // 滚轮：以指针为中心缩放，与剧情分支画布（React Flow）一致；平移靠拖动（非被动监听才能阻止页面滚动）
  useEffect(() => {
    const el = box.current;
    if (!el || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const rect = el.getBoundingClientRect();
      setView((cur) => (cur ? wheelZoom(cur, e, { x: e.clientX - rect.left, y: e.clientY - rect.top }, minZoom, maxZoom) : cur));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [interactive, minZoom, maxZoom]);

  // 拖动平移、双指缩放
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; k: number; mid: { x: number; y: number }; view: View } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (!interactive) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    if (pointers.current.size === 2 && view) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const rect = box.current!.getBoundingClientRect();
      pinch.current = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: view.k, mid: { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }, view };
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    const next = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, next);
    if (pointers.current.size === 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const p = pinch.current;
      const k = clamp((p.k * Math.hypot(a.x - b.x, a.y - b.y)) / Math.max(1, p.dist), minZoom, maxZoom);
      moved.current = true;
      touched.current = true;
      setView({ k, x: p.mid.x - ((p.mid.x - p.view.x) * k) / p.view.k, y: p.mid.y - ((p.mid.y - p.view.y) * k) / p.view.k });
      return;
    }
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    if (!moved.current && Math.hypot(dx, dy) < 3) return;
    if (!moved.current) {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      setHover(null);
    }
    moved.current = true;
    touched.current = true;
    setView((cur) => (cur ? { ...cur, x: cur.x + dx, y: cur.y + dy } : cur));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const select = (id: string) => {
    if (moved.current) return;
    onSelect?.(id);
  };

  // 悬停预览：只认鼠标，拖动时收起
  const hoverNode = preview && hover && pointers.current.size === 0 ? model.nodes.find((n) => n.id === hover) : undefined;
  const hoverProps = (id: string) =>
    preview
      ? {
          onPointerEnter: (e: React.PointerEvent) => {
            if (e.pointerType === "mouse") setHover(id);
          },
          onPointerLeave: () => setHover((h) => (h === id ? null : h)),
        }
      : {};
  const onKey = (id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect?.(id);
    }
  };

  const tracks = useMemo(() => [...model.tracks].sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier]), [model.tracks]);

  const body = (
    <div
      ref={box}
      className={className}
      role="group"
      aria-label={ariaLabel}
      style={{ position: "relative", overflow: "hidden", touchAction: interactive ? "none" : undefined, ...vars, ...style }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {backdrop && <ScrollBackdrop coverUrl={coverUrl} />}
      <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, display: "block" }}>
        {view && (
          <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
            {art && decor.length > 0 && <DecorLayer placed={decor} art={art} />}
            {tracks.map((t) => {
              const road = roads?.get(t.id);
              return road ? <RoadPath key={t.id} track={t} road={road} /> : <TrackPath key={t.id} track={t} />;
            })}
            {art &&
              model.nodes.map((n) => {
                const role = scenery?.get(n.id);
                return role === "key" || role === "minor" ? <RoadStub key={`stub:${n.id}`} node={n} walked={n.onRoute} /> : null;
              })}
            {model.nodes.map((n) => (
              <g
                key={n.id}
                role={onSelect ? "button" : undefined}
                tabIndex={onSelect ? 0 : undefined}
                aria-label={n.status?.title ?? (n.kind === "start" ? labels.start : n.id)}
                style={{ cursor: onSelect ? "pointer" : undefined, outline: "none" }}
                onClick={() => select(n.id)}
                onKeyDown={onKey(n.id)}
                {...hoverProps(n.id)}
              >
                {art && sceneryDrawn(scenery?.get(n.id), art) ? (
                  <SceneryNodeGlyph node={n} role={scenery!.get(n.id)!} status={n.status} art={art} />
                ) : (
                  <ScrollNodeGlyph node={n} status={n.status} orientation={model.orientation} geometry={model.geometry} />
                )}
              </g>
            ))}
            {model.choiceDots.map((d) =>
              art ? <SceneryChoiceGlyph key={d.node} dot={d} art={art} /> : <ChoiceDotMark key={d.node} dot={d} r={model.geometry.choiceRadius} />,
            )}
            {model.gates.map((g) => (
              <GateMark key={g.edge} gate={g} />
            ))}
            {tracks.map((t) => (
              <TrackLabelText key={t.id} track={t} />
            ))}
            {children}
          </g>
        )}
      </svg>
      {view && hoverNode && <HoverPreview node={hoverNode} view={view} width={box.current?.clientWidth ?? 0} headroom={art ? SCENERY_HEADROOM : 0} />}
    </div>
  );
  return <ScrollZoomContext.Provider value={view?.k ?? 1}>{look ? <ScrollLookProvider look={look}>{body}</ScrollLookProvider> : body}</ScrollZoomContext.Provider>;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const PREVIEW_W = 288;
const PREVIEW_H = (PREVIEW_W * 9) / 16 + 36;

/**
 * 悬停预览：看过的幕（或剧透全开）在节点上方浮出首帧大图与标题；上方放不下就放到节点下方。
 * headroom：造型模式下建筑高出节点外框的那一截，预览要让开。
 */
function HoverPreview({ node, view, width, headroom }: { node: ScrollModel<ScrollNodeStatus>["nodes"][number]; view: View; width: number; headroom: number }) {
  const st = node.status;
  if (!st?.thumbUrl || st.exit || (st.state && st.state !== "seen")) return null;
  const { outline } = node;
  const sx = view.x + node.center.x * view.k;
  const top = view.y + (outline.y - headroom) * view.k - 10;
  const below = view.y + (outline.y + outline.h) * view.k + 10;
  return (
    <div
      data-scroll-preview
      aria-hidden
      style={{
        position: "absolute",
        left: clamp(sx - PREVIEW_W / 2, 8, Math.max(8, width - PREVIEW_W - 8)),
        top: top - PREVIEW_H >= 8 ? top - PREVIEW_H : below,
        width: PREVIEW_W,
        pointerEvents: "none",
        borderRadius: 10,
        overflow: "hidden",
        background: v("plaque-bg"),
        border: `1px solid ${v("plaque-line")}`,
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35)",
        zIndex: 2,
      }}
    >
      <img src={st.thumbUrl} alt="" style={{ display: "block", width: "100%", aspectRatio: "16 / 9", objectFit: "cover" }} />
      <div style={{ padding: "8px 12px", fontFamily: v("font"), fontSize: 14, fontWeight: 600, color: v("plaque-ink"), whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {st.plaqueText ?? st.title}
      </div>
    </div>
  );
}

/**
 * 一个方向上的平移（缩放 k 已定）：内容 [start, start + size] 放得下就居中；放不下时让 focus 尽量居中，
 * 但内容两端不离开视口边缘（留 pad），没有 focus 就从内容开头看起。
 */
export function fitPan(start: number, size: number, k: number, viewport: number, pad: number, focus?: number): number {
  if (size * k <= viewport - 2 * pad) return (viewport - size * k) / 2 - start * k;
  const head = pad - start * k;
  const tail = viewport - pad - (start + size) * k;
  return focus === undefined ? head : clamp(viewport / 2 - focus * k, tail, head);
}

/**
 * 滚轮缩放：以指针为中心，指针下的那一点缩放前后不动。步长与剧情分支画布（React Flow / d3-zoom）相同：
 * 像素模式每 100 像素约 15%，按行滚动的鼠标每格约 15%，触控板捏合（浏览器给的是 Ctrl + 滚轮）放大十倍。
 * 横向滚动不处理（画布那边同样只认纵向），横向浏览靠拖动。
 */
export function wheelZoom(
  cur: { k: number; x: number; y: number },
  e: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">,
  at: { x: number; y: number },
  minZoom: number,
  maxZoom: number,
): { k: number; x: number; y: number } {
  const step = e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002;
  const k = clamp(cur.k * Math.pow(2, -e.deltaY * step * (e.ctrlKey ? 10 : 1)), minZoom, maxZoom);
  if (k === cur.k) return cur;
  return { k, x: at.x - ((at.x - cur.x) * k) / cur.k, y: at.y - ((at.y - cur.y) * k) / cur.k };
}
