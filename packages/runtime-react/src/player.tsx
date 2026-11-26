"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  checkpointFor,
  deserialize,
  emptyProgress,
  mergeProgress,
  newGame,
  normalizeGallery,
  peekNextBeat,
  recordProgress,
  seenBeatKey,
  serialize,
  transition,
  type EngineCommand,
  type EngineEvent,
  type EngineState,
  type PlayBundle,
  type PlayProgress,
  type SpriteView,
} from "@actiwave/runtime-core";
import { GalleryScreen } from "./gallery";
import { createLocalStorageSaveStorage, type SaveStorage } from "./save";
import { CLASSIC_PLAYER, derivePlayerTokens, normalizeTheme } from "@actiwave/theme";
import { compactOverrides, LayoutContext, mergeStyles, usePlayerLayout } from "./layout";
import { makePlayerStyles, SYSTEM_STYLES, type Styles } from "./player-styles";
import { LocaleContext, stringsFor, useStrings, type PlayerLocale } from "./i18n";

/**
 * 凌波播放器(ADR-028):标题画面(封面+菜单)→ 开局选角(多线)→ AVG 游戏画面 → 结束画面;
 * 剧情回廊(ADR-053)从标题菜单、结束画面、游戏内菜单进入,作品关闭回廊时三个入口都不显示。
 * 逻辑全部委托 runtime-core 纯函数状态机;本组件只做指令渲染 + 存档 port 调用 + 输入转发。
 * 样式内联自包含(不依赖宿主 css);退出语义由 onExit 注入(站内=返回页面,未来原生壳=关闭应用)。
 */
export interface ActiwavePlayerProps {
  bundle: PlayBundle;
  /** 存档存储 port;缺省 localStorage(key 含 projectId+versionTag) */
  saveStorage?: SaveStorage;
  /** 标题画面「结束游戏」/ 结束画面「返回」回调 */
  onExit?: () => void;
  /** Optional shell branding; the runtime has no knowledge of host routes or assets. */
  branding?: ReactNode;
  /** 界面语言(ADR-049);缺省 zh,作品内容本身不翻译 */
  locale?: PlayerLocale;
  /**
   * 草稿试玩的调试层(整改计划 3.1):拿到当前引擎状态,可以直接改变量跳测。
   * 只有创作端试玩页传入;已发布作品和导出 App 不传,行为不变。
   */
  debug?: (api: PlayerDebugApi) => ReactNode;
}

type VarValue = EngineState["vars"][string];

export interface PlayerDebugApi {
  state: EngineState | null;
  /** 改一个变量(复合键,同 EngineState.vars);停在选择卡时按新值重新判定选项是否可选 */
  setVar: (key: string, value: VarValue) => void;
}

type Screen = "title" | "game" | "ended" | "gallery";

/** 回看一幕:不存档、不记进度,离开这一幕即回到回廊并恢复暂离的游戏 */
interface Rewatch {
  shotId: string;
  paused: { state: EngineState | null; view: View | null };
}

type View =
  | { kind: "select"; cmd: Extract<EngineCommand, { type: "SELECT_STORYLINE" }> }
  | { kind: "beat"; cmd: Extract<EngineCommand, { type: "RENDER_BEAT" }> }
  | { kind: "choices"; cmd: Extract<EngineCommand, { type: "SHOW_CHOICES" }> }
  | { kind: "end"; cmd: Extract<EngineCommand, { type: "END" }> };

function viewOf(commands: EngineCommand[]): View | null {
  const last = commands[commands.length - 1];
  if (!last) return null;
  if (last.type === "SELECT_STORYLINE") return { kind: "select", cmd: last };
  if (last.type === "RENDER_BEAT") return { kind: "beat", cmd: last };
  if (last.type === "SHOW_CHOICES") return { kind: "choices", cmd: last };
  return { kind: "end", cmd: last };
}

export function ActiwavePlayer({ bundle, saveStorage, onExit, branding, locale, debug }: ActiwavePlayerProps) {
  const t = useMemo(() => stringsFor(locale), [locale]);
  const storage = useMemo(
    () => saveStorage ?? createLocalStorageSaveStorage(bundle.meta.title, "draft"),
    [saveStorage, bundle.meta.title],
  );
  const [screen, setScreen] = useState<Screen>("title");
  const [state, setState] = useState<EngineState | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [hasSave, setHasSave] = useState(false);
  const [muted, setMuted] = useState(false);
  const [autoPlay, setAutoPlay] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const galleryOn = normalizeGallery(bundle.gallery).enabled;
  const [progress, setProgress] = useState<PlayProgress>(emptyProgress);
  const progressRef = useRef<PlayProgress>(progress);
  const [rewatch, setRewatch] = useState<Rewatch | null>(null);
  /** 从哪个画面进的回廊(返回时回到那里) */
  const galleryFrom = useRef<Screen>("title");

  useEffect(() => {
    void Promise.resolve(storage.load()).then((s) => setHasSave(Boolean(s)));
  }, [storage]);

  // 游玩进度:跨会话保留;读到时与本次会话已记的合并
  useEffect(() => {
    let alive = true;
    void Promise.resolve(storage.loadProgress?.() ?? null).then((stored) => {
      if (!alive || !stored) return;
      const merged = mergeProgress(progressRef.current, stored);
      progressRef.current = merged;
      setProgress(merged);
    });
    return () => {
      alive = false;
    };
  }, [storage]);

  const record = useCallback(
    (before: EngineState | null, event: EngineEvent, after: EngineState) => {
      const cur = progressRef.current;
      const next = recordProgress(cur, before, event, after, bundle);
      if (next === cur) return;
      progressRef.current = next;
      setProgress(next);
      void Promise.resolve(storage.saveProgress?.(next)).catch(() => undefined);
    },
    [bundle, storage],
  );

  const apply = useCallback(
    (next: { state: EngineState; commands: EngineCommand[] }) => {
      setState(next.state);
      setView(viewOf(next.commands));
      // 选角未完成=游戏未开始,不落盘:避免「选角画面退出→加载存档→又要选人物」,
      // 也避免误点「开始游戏」把已有真进度覆盖成选角状态
      if (next.state.phase !== "select_storyline") {
        void Promise.resolve(storage.save(serialize(next.state))).then(() => setHasSave(true));
      }
    },
    [storage],
  );

  const start = useCallback(() => {
    const next = newGame(bundle);
    apply(next);
    record(null, { type: "START" }, next.state);
    setRewatch(null);
    setScreen("game");
  }, [apply, bundle, record]);

  const load = useCallback(async () => {
    const save = await Promise.resolve(storage.load());
    const restored = save ? deserialize(save, bundle) : null;
    if (!restored) {
      setBanner(t.saveUnreadable);
      setHasSave(false);
      return;
    }
    apply(restored);
    setScreen(restored.state.phase === "ended" ? "ended" : "game");
  }, [apply, bundle, storage]);

  const endRewatch = useCallback(() => {
    if (!rewatch) return;
    setState(rewatch.paused.state);
    setView(rewatch.paused.view);
    setRewatch(null);
    setScreen("gallery");
  }, [rewatch]);

  const send = useCallback(
    (event: EngineEvent) => {
      if (!state) return;
      const next = transition(state, event, bundle);
      if (rewatch) {
        // 回看:离开这一幕(或走到结局)即结束
        if (next.state.phase === "ended" || next.state.position?.shot !== rewatch.shotId) endRewatch();
        else {
          setState(next.state);
          setView(viewOf(next.commands));
        }
        return;
      }
      apply(next);
      record(state, event, next.state);
      if (next.state.phase === "ended") setScreen("ended");
    },
    [apply, bundle, endRewatch, record, rewatch, state],
  );

  const setVar = useCallback(
    (key: string, value: VarValue) => {
      if (!state || rewatch) return;
      const next: EngineState = { ...state, vars: { ...state.vars, [key]: value } };
      if (next.phase === "choices") {
        const redrawn = deserialize(serialize(next), bundle);
        if (redrawn) {
          apply(redrawn);
          return;
        }
      }
      setState(next);
      if (next.phase !== "select_storyline") void Promise.resolve(storage.save(serialize(next))).catch(() => undefined);
    },
    [apply, bundle, rewatch, state, storage],
  );

  const openGallery = useCallback(() => {
    galleryFrom.current = screen === "gallery" ? galleryFrom.current : screen;
    setScreen("gallery");
  }, [screen]);

  /** 回廊「继续游戏」:游戏中暂离则回到游戏,否则读存档,没有存档就开始新游戏 */
  const continueFromGallery = useCallback(() => {
    if (state && view && state.phase !== "ended" && state.phase !== "select_storyline") setScreen("game");
    else if (hasSave) void load();
    else start();
  }, [hasSave, load, start, state, view]);

  const fromCheckpoint = useCallback(
    (shotId: string) => {
      const cp = checkpointFor(progressRef.current, bundle, shotId);
      const restored = cp ? deserialize(serialize(cp), bundle) : null;
      if (!restored) setBanner(t.replayUnavailable);
      return restored;
    },
    [bundle, t],
  );

  const replayFrom = useCallback(
    (shotId: string) => {
      const restored = fromCheckpoint(shotId);
      if (!restored) return;
      setRewatch(null);
      apply(restored); // 覆盖自动存档:从这一幕接着玩;已体验记录与结局保留在进度里
      setScreen("game");
    },
    [apply, fromCheckpoint],
  );

  const rewatchShot = useCallback(
    (shotId: string) => {
      const restored = fromCheckpoint(shotId);
      if (!restored) return;
      setRewatch({ shotId, paused: { state, view } });
      setState(restored.state);
      setView(viewOf(restored.commands));
      setScreen("game");
    },
    [fromCheckpoint, state, view],
  );

  // BGM:只有「拍」决定曲目(该镜没配 BGM 即停);选择卡弹出时沿用当前曲目,不中断;
  // 离开游戏(标题、剧情回廊)时停。同一曲目跨镜不重新起播。静音由 muted 控制。
  const beatBgm = view?.kind === "beat" ? (view.cmd.bgmUrl ?? null) : undefined;
  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  useEffect(() => {
    if (screen === "title" || screen === "gallery") setBgmUrl(null);
    else if (screen === "game" && beatBgm !== undefined) setBgmUrl(beatBgm);
  }, [screen, beatBgm]);
  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    if (!bgmUrl) {
      if (el.dataset.url) {
        el.pause();
        el.removeAttribute("src");
        el.load();
        delete el.dataset.url;
      }
      return;
    }
    if (el.dataset.url !== bgmUrl) {
      el.dataset.url = bgmUrl;
      el.src = bgmUrl;
      el.play().catch(() => undefined); // 自动播放策略拦截时等用户点击后自然触发
    }
  }, [bgmUrl]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);
  // 配音时压低 BGM(ADR-058 ducking):语音播放期间降到 25%,结束恢复
  const [voiceActive, setVoiceActive] = useState(false);
  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = voiceActive ? 0.25 : 1;
  }, [voiceActive]);

  const restart = useCallback(() => {
    // 只清自动存档;剧情回廊的进度保留
    void Promise.resolve(storage.clear()).then(() => setHasSave(false));
    setState(null);
    setView(null);
    setScreen("title");
  }, [storage]);

  const layout = usePlayerLayout();
  const s = usePlayerStyles(bundle.theme, layout.compact);
  const lightTheme = bundle.theme?.mode === "light";

  const gallery = (portrait: boolean) => (
    <GalleryScreen
      bundle={bundle}
      progress={progress}
      styles={s}
      current={state ? { storylineId: state.storylineId, shotId: state.position?.shot ?? state.endingShot } : undefined}
      canContinue={Boolean((state && state.phase !== "ended" && state.phase !== "select_storyline") || hasSave)}
      portrait={portrait}
      onBack={() => setScreen(galleryFrom.current === "gallery" ? "title" : galleryFrom.current)}
      onContinue={continueFromGallery}
      onRewatch={rewatchShot}
      onReplay={replayFrom}
    />
  );

  // 手机竖屏:App 内由系统锁横屏;网页上提示横过来,游戏画面不挂载(计时与视频随之停止,状态保留)
  // 系统层(规格 §2):不随主题。剧情回廊竖屏可用(规格 §8.5)
  if (layout.portraitPhone) {
    if (galleryOn && screen === "gallery") {
      return (
        <LocaleContext.Provider value={t}>
          <div style={s.root}>{gallery(true)}</div>
        </LocaleContext.Provider>
      );
    }
    return (
      <div style={SYSTEM_STYLES.rotate}>
        <div style={SYSTEM_STYLES.rotateIcon}>⤾</div>
        <p style={SYSTEM_STYLES.rotateText}>{t.rotate}</p>
        <p style={SYSTEM_STYLES.rotateHint}>{bundle.meta.title}</p>
        {galleryOn ? (
          <button type="button" style={SYSTEM_STYLES.rotateGallery} onClick={openGallery}>
            {t.galleryInPortrait}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <LocaleContext.Provider value={t}>
    <LayoutContext.Provider value={layout}>
    <StylesContext.Provider value={s}>
    <div style={s.root}>
      {branding && screen !== "game" && screen !== "gallery" && (
        <div style={SYSTEM_STYLES.branding}>
          <div style={lightTheme ? SYSTEM_STYLES.brandingPlate : undefined}>{branding}</div>
        </div>
      )}
      {/* 常驻挂载:按 bgmUrl 换源或停,避免选择卡等非拍视图卸载元素导致断曲、回来从头播 */}
      <audio ref={audioRef} loop autoPlay playsInline />
      {screen === "title" ? (
        <TitleScreen
          meta={bundle.meta}
          hasSave={hasSave}
          onStart={start}
          onLoad={() => void load()}
          onGallery={galleryOn ? openGallery : undefined}
          onExit={onExit}
        />
      ) : null}
      {screen === "gallery" && galleryOn ? gallery(false) : null}
      {screen === "game" && view ? (
        <GameScreen
          view={view}
          bundle={bundle}
          engineState={state}
          seenBeats={progress.seenBeats}
          muted={muted}
          autoPlay={autoPlay}
          onToggleAuto={() => setAutoPlay((a) => !a)}
          onToggleMute={() => setMuted((m) => !m)}
          onExit={rewatch ? endRewatch : onExit}
          onGallery={galleryOn && !rewatch ? openGallery : undefined}
          onAdvance={() => send({ type: "ADVANCE" })}
          onVoiceActive={setVoiceActive}
          onSelectOption={(optionId) => send({ type: "SELECT_OPTION", optionId })}
          onPickStoryline={(storylineId) => send({ type: "SELECT_STORYLINE", storylineId })}
        />
      ) : null}
      {screen === "ended" && view?.kind === "end" ? (
        <EndScreen cmd={view.cmd} onRestart={restart} onGallery={galleryOn ? openGallery : undefined} onExit={onExit} />
      ) : null}
      {debug ? debug({ state, setVar }) : null}
      {banner ? (
        <div style={SYSTEM_STYLES.banner} onClick={() => setBanner(null)}>
          {banner}
        </div>
      ) : null}
    </div>
    </StylesContext.Provider>
    </LayoutContext.Provider>
    </LocaleContext.Provider>
  );
}

// ---------- 标题画面 ----------

function TitleScreen({
  meta,
  hasSave,
  onStart,
  onLoad,
  onGallery,
  onExit,
}: {
  meta: PlayBundle["meta"];
  hasSave: boolean;
  onStart: () => void;
  onLoad: () => void;
  onGallery?: () => void;
  onExit?: () => void;
}) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.titleLayer }}>
      {meta.coverUrl ? (
        <img src={meta.coverUrl} alt={meta.title} style={s.cover} />
      ) : (
        <div style={s.coverFallback} />
      )}
      <div style={s.titlePanel}>
        <h1 style={s.gameTitle}>{meta.title}</h1>
        {meta.synopsis ? <p style={s.synopsis}>{meta.synopsis}</p> : null}
        <div style={s.menu}>
          <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onStart}>
            {t.start}
          </button>
          {hasSave ? (
            <button type="button" style={s.menuBtn} onClick={onLoad}>
              {t.load}
            </button>
          ) : null}
          {onGallery ? (
            <button type="button" style={s.menuBtn} onClick={onGallery}>
              {t.gallery}
            </button>
          ) : null}
          {onExit ? (
            <button type="button" style={s.menuBtn} onClick={onExit}>
              {t.exit}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------- 标题画面预览(发布页「玩家看到的标题画面」) ----------

export interface PlayerTitlePreviewProps {
  meta: PlayBundle["meta"];
  /** 作品主题;null/缺省 = 经典播放器 */
  theme?: PlayBundle["theme"] | null;
  locale?: PlayerLocale;
  branding?: ReactNode;
  className?: string;
}

/** 预览按 1280×720 渲染后等比缩放到容器宽度,与玩家在桌面上看到的一致;不可交互 */
const PREVIEW_W = 1280;
const PREVIEW_H = 720;

export function PlayerTitlePreview({ meta, theme, locale, branding, className }: PlayerTitlePreviewProps) {
  const t = useMemo(() => stringsFor(locale), [locale]);
  const base = usePlayerStyles(theme ?? undefined, false);
  // vw 按真实视口计算，预览画布是固定 1280 宽，换成等价像素
  const s = useMemo<Styles>(() => ({ ...base, titlePanel: { ...base.titlePanel, maxWidth: PREVIEW_W * 0.8 } }), [base]);
  const box = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.4);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / PREVIEW_W || 0.4);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const layout = useMemo(() => ({ compact: false, portraitPhone: false }), []);
  return (
    <div ref={box} className={className} style={{ position: "relative", aspectRatio: `${PREVIEW_W} / ${PREVIEW_H}`, overflow: "hidden" }} aria-hidden>
      <LocaleContext.Provider value={t}>
        <LayoutContext.Provider value={layout}>
          <StylesContext.Provider value={s}>
            <div
              inert
              style={{ ...s.root, position: "absolute", inset: "auto", left: 0, top: 0, width: PREVIEW_W, height: PREVIEW_H, transform: `scale(${scale})`, transformOrigin: "0 0", zIndex: 0, pointerEvents: "none" }}
            >
              <TitleScreen meta={meta} hasSave={false} onStart={noop} onLoad={noop} onExit={noop} />
              {branding ? (
                <div style={SYSTEM_STYLES.branding}>
                  <div style={theme?.mode === "light" ? SYSTEM_STYLES.brandingPlate : undefined}>{branding}</div>
                </div>
              ) : null}
            </div>
          </StylesContext.Provider>
        </LayoutContext.Provider>
      </LocaleContext.Provider>
    </div>
  );
}

const noop = () => undefined;

// ---------- 游戏画面(选角 / 拍 / 选择卡) ----------

function GameScreen({
  view,
  bundle,
  muted,
  autoPlay,
  onToggleAuto,
  onToggleMute,
  onExit,
  onGallery,
  onAdvance,
  onVoiceActive,
  onSelectOption,
  onPickStoryline,
  engineState,
  seenBeats,
}: {
  view: View;
  bundle: PlayBundle;
  engineState: EngineState | null;
  /** 看完过的拍(游玩进度);这些拍的视频不必播完,点击即可跳过(整改计划阶段 4) */
  seenBeats: string[];
  muted: boolean;
  autoPlay: boolean;
  onToggleAuto: () => void;
  onToggleMute: () => void;
  onExit?: () => void;
  onGallery?: () => void;
  onAdvance: () => void;
  /** 配音开始/结束(父级据此压低 BGM) */
  onVoiceActive?: (active: boolean) => void;
  onSelectOption: (optionId: string) => void;
  onPickStoryline: (storylineId: string) => void;
}) {
  const s = useS();
  const t = useStrings();
  // 拍视频状态与自动播放(hooks 置顶:select 分支 early return 前后 hooks 数量须稳定):
  // 视频拍播完自动接续;无视频拍按分镜时长定时走(上限 8s);选择卡永远停下等玩家。
  const beatCmd = view.kind === "beat" && view.cmd.type === "RENDER_BEAT" ? view.cmd : null;
  const beatVideo = beatCmd?.videoUrl;
  const videoKey = beatVideo ?? "";
  const [videoDone, setVideoDone] = useState(!beatVideo);
  // 受限 autoplay 环境(嵌入式浏览器/iOS 低电量等)会把无手势自动播放强制暂停在 0 帧,
  // 届时放行点击推进(自动连播停住,降级手动模式);正常环境视频 500ms 内已起播,不会触发。
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setVideoDone(!beatVideo);
    setStalled(false);
  }, [videoKey]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍即重置

  // ---- 视频双缓冲(A/B 槽):当前拍显示在 active 槽,下一拍 fetch 为 Blob 预载到另一槽,交叉淡化换拍 ----
  // 播放一律靠 autoPlay 属性原生触发(本环境的 Chromium 对无手势 JS play() 会强制暂停),翻转后以 load() kick。
  const videoRefs = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null]);
  const blobMap = useRef<Map<string, string>>(new Map()); // 原始 url → objectURL
  const blobFetching = useRef<Set<string>>(new Set());
  const [blobTick, setBlobTick] = useState(0);
  const [buffer, setBuffer] = useState<{
    slots: [{ url: string } | null, { url: string } | null];
    active: 0 | 1;
    /** 想切到但尚未就绪的槽(就绪后翻 active;期间旧画面继续显示,不落黑底) */
    pending?: 0 | 1;
  }>({ slots: [null, null], active: 0 });
  const srcOf = (url: string) => blobMap.current.get(url) ?? url;

  // 新拍到来:把当前拍视频安排进槽。命中预载槽 → 就绪立即切,未就绪挂 pending;
  // 未预载 → 占用非活跃槽(旧画面保持显示)并 pending,等 onCanPlay。
  useEffect(() => {
    if (!beatVideo) return;
    setBuffer((b) => {
      if (b.slots[b.active]?.url === beatVideo) return b; // 同拍重渲染
      const other = (b.active === 0 ? 1 : 0) as 0 | 1;
      if (b.slots[other]?.url === beatVideo) {
        const el = videoRefs.current[other];
        return el && el.readyState >= 2 ? { slots: b.slots, active: other, pending: undefined } : { ...b, pending: other };
      }
      const slots: [{ url: string } | null, { url: string } | null] = [...b.slots];
      slots[other] = { url: beatVideo };
      return { slots, active: b.active, pending: other };
    });
  }, [videoKey]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍即安排

  // 预载下一拍(fetch 为 Blob,换拍即秒开)/背景图(引擎纯读路由;选择卡与结局处 peek 为 null)
  useEffect(() => {
    if (!beatCmd || !engineState) return;
    const next = peekNextBeat(engineState, bundle);
    const nextUrl = next?.videoUrl;
    const cancelled = { v: false };
    if (nextUrl && !blobMap.current.has(nextUrl) && !blobFetching.current.has(nextUrl)) {
      blobFetching.current.add(nextUrl);
      fetch(nextUrl)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((blob) => {
          if (cancelled.v) return;
          blobMap.current.set(nextUrl, URL.createObjectURL(blob));
          setBlobTick((x) => x + 1);
        })
        .catch(() => undefined) // 预载失败:换拍时回退原 url 网络加载
        .finally(() => blobFetching.current.delete(nextUrl));
    }
    if (next?.bgUrl) {
      const img = new Image();
      img.src = next.bgUrl; // 预热浏览器缓存
    }
    return () => {
      cancelled.v = true;
    };
  }, [videoKey, engineState]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍/状态变化即预取

  // Blob 就绪后无需改槽:槽内统一存原始 url(kick/翻转匹配才稳定),
  // 渲染层 src={srcOf(slot.url)} 在 blobTick 驱动的重渲染中自动升级为 blob 秒载。

  // pending 槽就绪 → 翻转 active(交叉淡化由 opacity transition 完成)
  const handleCanPlay = (i: 0 | 1) => {
    setBuffer((b) => {
      if (b.pending !== i) return b;
      return { slots: b.slots, active: i, pending: undefined };
    });
  };

  // 翻转/换拍后 kick:对承载当前拍却还没播的 active 槽置 autoplay 并 load() 重载,原生自动开播。
  // (React 对已挂载元素的 autoPlay property 更新不写 DOM,必须手动置位;load 算法末尾按 flag 自动播放)
  useEffect(() => {
    if (view.kind !== "beat") return; // choices 等待时保持停帧
    const el = videoRefs.current[buffer.active];
    const url = buffer.slots[buffer.active]?.url;
    if (!el || !url || url !== beatVideo) return;
    if (!el.paused || el.currentTime > 0.1 || el.ended) return; // 已在播/已播过
    el.autoplay = true;
    el.load();
    // 停摆看门狗:起播被环境拒绝(仍停 0 帧)则放行点击,避免受限政策下卡死在这一拍
    const watchdog = setTimeout(() => {
      if (el.paused && el.currentTime < 0.05) setStalled(true);
    }, 500);
    return () => clearTimeout(watchdog);
  });
  // 非活跃槽暂停(画面冻结在最后帧)
  useEffect(() => {
    const other = (buffer.active === 0 ? 1 : 0) as 0 | 1;
    const el = videoRefs.current[other];
    if (el && !el.paused) el.pause();
  });

  // ---- 逐行配音(ADR-058):换拍后按顺序播本拍有配音的行;播完(或失败)才算本拍语音结束 ----
  const voiceRef = useRef<HTMLAudioElement | null>(null);
  const voiceQueue = (beatCmd?.voices ?? []).filter((v): v is NonNullable<typeof v> => !!v);
  const voiceKey = beatCmd ? `${beatCmd.shot}#${beatCmd.beatIndex}#${voiceQueue.map((v) => v.url).join("|")}` : "";
  const [voiceDone, setVoiceDone] = useState(true);
  useEffect(() => {
    const el = voiceRef.current;
    if (!el || voiceQueue.length === 0) {
      setVoiceDone(true);
      return;
    }
    setVoiceDone(false);
    let index = 0;
    let dead = false;
    const finish = () => {
      if (dead) return;
      onVoiceActive?.(false);
      setVoiceDone(true);
    };
    const playNext = () => {
      if (dead) return;
      const v = voiceQueue[index++];
      if (!v) return finish();
      el.src = v.url;
      onVoiceActive?.(true);
      // 受限环境拒绝无手势播放时不卡住:跳过语音,按原节奏推进
      el.play().catch(finish);
    };
    el.onended = playNext;
    el.onerror = playNext;
    playNext();
    return () => {
      dead = true;
      el.onended = null;
      el.onerror = null;
      el.pause();
      onVoiceActive?.(false);
    };
  }, [voiceKey]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍或配音变化才重排
  useEffect(() => {
    if (voiceRef.current) voiceRef.current.muted = muted;
  }, [muted]);

  useEffect(() => {
    if (!autoPlay || !beatCmd) return;
    if (beatVideo && !videoDone) return; // 视频未播完,等 onEnded
    if (!voiceDone) return; // 配音没念完,等它
    const beat = bundle.shots[beatCmd.shot]?.beats[beatCmd.beatIndex];
    // 有配音的拍:念完留 600ms 呼吸;视频拍仅留淡入间隙,衔接靠预载
    const waitMs = voiceQueue.length > 0 ? 600 : beatVideo ? 120 : Math.min(beat?.durationMs ?? 3000, 8000);
    const timer = setTimeout(onAdvance, waitMs);
    return () => clearTimeout(timer);
  }); // 无 deps:每次渲染重排计时,view/state 变化自然重置
  // 画面保留:选择卡弹出时沿用当前拍画面(视频停在最后一帧),不黑屏
  const lastBeatRef = useRef<{ bgUrl?: string; sprites: SpriteView[]; videoUrl?: string; transition: BeatTransition } | null>(null);
  if (beatCmd) lastBeatRef.current = { bgUrl: beatCmd.bgUrl, sprites: beatCmd.sprites, videoUrl: beatCmd.videoUrl, transition: beatCmd.transition };
  const stageTransition: BeatTransition = (beatCmd ?? lastBeatRef.current)?.transition ?? "fade";
  // 视频拍 → 图片拍:视频层不立即卸载,停在最后一帧淡出(硬切除外)
  const currentVideo = (beatCmd ?? lastBeatRef.current)?.videoUrl;
  const prevVideoRef = useRef<string | undefined>(undefined);
  const [videoLinger, setVideoLinger] = useState(false);
  useEffect(() => {
    const prev = prevVideoRef.current;
    prevVideoRef.current = currentVideo;
    if (!prev || currentVideo || stageTransition === "cut") return;
    setVideoLinger(true);
    const timer = setTimeout(() => setVideoLinger(false), FADE_MS + 50);
    return () => clearTimeout(timer);
  }, [currentVideo]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在视频有无变化时触发
  // 黑场:换拍时整屏先黑,再渐亮
  const beatKey = beatCmd ? `${beatCmd.shot}#${beatCmd.beatIndex}` : null;
  const [blackout, setBlackout] = useState<"off" | "on" | "fading">("off");
  const firstBeatRef = useRef(true);
  useEffect(() => {
    if (!beatKey) return;
    if (firstBeatRef.current) {
      firstBeatRef.current = false; // 开局/读档首拍不做过渡
      return;
    }
    if (stageTransition !== "black") return;
    setBlackout("on");
    let cancelled = false;
    afterPaint(() => !cancelled && setBlackout("fading"));
    const timer = setTimeout(() => setBlackout("off"), BLACK_MS + 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [beatKey]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍即触发
  // 选项悬停高亮(内联样式无 :hover,以状态记当前悬停项)
  const [hoverOptionId, setHoverOptionId] = useState<string | null>(null);

  if (view.kind === "select") {
    return (
      <div style={{ ...s.layer, ...s.selectLayer }}>
        <div style={s.hud}>
          <span style={s.hint}>{t.castHint}</span>
          {onExit ? <button type="button" style={s.iconBtn} onClick={onExit}>✕</button> : null}
        </div>
        <h2 style={s.selectPrompt}>{view.cmd.prompt ?? t.castPrompt}</h2>
        <div style={s.candidates}>
          {view.cmd.candidates.map((c) => (
            <button type="button" key={c.storylineId} style={s.candidate} onClick={() => onPickStoryline(c.storylineId)}>
              <div style={s.candidatePortrait}>
                {c.portraitUrl ? <img src={c.portraitUrl} alt={c.name} style={s.candidateImg} /> : <span style={s.candidatePlaceholder}>{c.name.slice(0, 1)}</span>}
              </div>
              <div style={s.candidateName}>{c.name}</div>
              {c.intro ? <div style={s.candidateIntro}>{c.intro}</div> : null}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const { cmd } = view; // beat | choices
  // 看过的拍(离开这一拍时才记进度,所以第一遍看的时候不会被当成看过)
  const seenBefore = !!beatCmd && seenBeats.includes(seenBeatKey(beatCmd.shot, beatCmd.beatIndex));
  const clickable = view.kind === "beat" && (view.cmd.type !== "RENDER_BEAT" || !view.cmd.videoUrl || videoDone || stalled || seenBefore);
  // 画面统一来源:拍渲染时为当前拍;选择卡等待时沿用刚播完的拍(视频停在最后一帧,不黑屏)
  const visual = beatCmd ?? lastBeatRef.current;
  const visualVideo = visual?.videoUrl;
  return (
    <div style={{ ...s.layer, ...(clickable ? s.clickable : {}) }} onClick={clickable ? onAdvance : undefined}>
      <audio ref={voiceRef} playsInline />
      {/* 背景层:始终在视频层之下(视频首帧未出时露出背景而非黑屏);换图按拍的过渡方式 */}
      {visual?.bgUrl ? <Backdrop url={visual.bgUrl} mode={stageTransition} style={s.bg ?? {}} /> : <div style={s.bgFallback} />}
      {/* 拍视频层(双缓冲 A/B 槽):active 槽显示当前拍(autoPlay 属性原生播放);
          另一槽持有下一拍 Blob 预载。交换经 opacity 交叉淡化;未就绪期间旧槽停在最后一帧。 */}
      {visualVideo || videoLinger ? (
        <div style={{ ...s.videoStage, opacity: visualVideo ? 1 : 0, transition: `opacity ${FADE_MS}ms ease` }}>
        {buffer.slots.map((slot, i) => {
            if (!slot) return null;
            const isActive = i === buffer.active;
            return (
              <video
                key={i}
                ref={(el) => {
                  videoRefs.current[i] = el;
                  // React 不写 muted attribute(只写 property),而 Chromium autoplay 政策按
                  // attribute 判定:缺失时视为有声自动播放,播放开始后会被浏览器强制暂停。
                  el?.setAttribute("muted", "");
                }}
                autoPlay={isActive}
                src={srcOf(slot.url)}
                muted
                playsInline
                preload="auto"
                style={{ ...s.bgVideo, opacity: isActive ? 1 : 0, zIndex: isActive ? 2 : 1 }}
                onCanPlay={() => handleCanPlay(i as 0 | 1)}
                onEnded={() => {
                  if (isActive && slot.url === visualVideo) setVideoDone(true);
                }}
                onError={() => {
                  if (isActive && slot.url === visualVideo) setVideoDone(true); // 加载失败也放行,不卡玩家
                }}
              />
            );
          })}
        </div>
      ) : null}
      {/* 立绘层(有拍视频时不叠加,避免与视频人物重复) */}
      {!visualVideo && visual?.sprites && visual.sprites.length > 0 ? (
        <div style={s.sprites}>
          {visual.sprites.map((sp) =>
            sp.url ? (
              <FadeInImg key={sp.entityId} src={sp.url} alt={sp.name} style={s.sprite ?? {}} instant={stageTransition === "cut"} />
            ) : (
              <div key={sp.entityId} style={s.spritePlaceholder}>{sp.name}</div>
            ),
          )}
        </div>
      ) : null}
      {blackout !== "off" ? (
        <div
          style={{ ...s.blackCover, opacity: blackout === "on" ? 1 : 0, transition: blackout === "on" ? "none" : `opacity ${BLACK_MS}ms ease` }}
        />
      ) : null}
      {/* HUD */}
      <div style={s.hud}>
        <span style={s.hint}>{stalled ? t.tapToContinue : beatVideo && !videoDone && seenBefore ? t.seenSkip : clickable ? (autoPlay && cmd.type === "RENDER_BEAT" ? t.autoPlaying : t.tapToContinue) : beatVideo ? t.videoPlaying : ""}</span>
        {/* 控制按钮的点击不能冒泡到画面层,否则被当成「点击继续」跳过一拍 */}
        <span onClick={(e) => e.stopPropagation()}>
          {/* 文字开关而非 ⏭/⏵ 图标:⏭ 惯常表示「跳过」,玩家会误按(创作者体验报告第六节) */}
          <button
            type="button"
            style={{ ...s.iconBtn, ...s.textBtn, ...(autoPlay ? s.iconBtnActive : {}) }}
            title={autoPlay ? t.autoOn : t.autoOff}
            aria-label={autoPlay ? t.autoOn : t.autoOff}
            aria-pressed={autoPlay}
            onClick={onToggleAuto}
          >
            {t.autoShort}
          </button>
          <button type="button" style={s.iconBtn} onClick={onToggleMute}>{muted ? "🔇" : "🔊"}</button>
          {onGallery ? (
            <button type="button" style={s.iconBtn} title={t.galleryOpen} aria-label={t.galleryOpen} onClick={onGallery}>
              <GalleryIcon />
            </button>
          ) : null}
          {onExit ? <button type="button" style={s.iconBtn} onClick={onExit}>✕</button> : null}
        </span>
      </div>
      {/* 文本框 */}
      {cmd.type === "RENDER_BEAT" ? (
        <div style={s.textbox}>
          {cmd.narration ? <p style={s.narration}>{cmd.narration}</p> : null}
          {cmd.dialogue.map((line, i) => (
            <p key={i} style={s.dialogueLine}>
              {line.speaker !== "旁白" ? <span style={s.speaker}>{line.speaker}:</span> : null}
              {line.text}
            </p>
          ))}
        </div>
      ) : null}
      {/* 选择卡:右下角整卡(叙述+选项小卡片),当前画面保持可见(视频停最后一帧),沉浸不黑屏 */}
      {cmd.type === "SHOW_CHOICES" ? (
        <div style={s.choiceOverlay} onClick={(e) => e.stopPropagation()}>
          <div style={s.choiceCard}>
            {cmd.narration ? <p style={s.choiceNarration}>{cmd.narration}</p> : null}
            <div style={s.choiceBox}>
              {cmd.options.map((o) =>
                o.locked ? (
                  // 条件未满足(ADR-057):置灰不可选,显示作者写的提示
                  <button type="button" key={o.id} style={s.choiceBtnLocked} disabled aria-disabled="true">
                    <span style={s.choiceBullet}>🔒</span>
                    {o.label}
                    {o.hint ? <span style={s.choiceHint}>{o.hint}</span> : null}
                  </button>
                ) : (
                  <button
                    type="button"
                    key={o.id}
                    style={hoverOptionId === o.id ? s.choiceBtnHover : s.choiceBtn}
                    onMouseEnter={() => setHoverOptionId(o.id)}
                    onMouseLeave={() => setHoverOptionId((cur) => (cur === o.id ? null : cur))}
                    onClick={() => onSelectOption(o.id)}
                  >
                    <span style={s.choiceBullet}>▸</span>
                    {o.label}
                  </button>
                ),
              )}
            </div>
          </div>
        </div>
      ) : null}
      <span style={s.brand}>· {bundle.meta.title} ·</span>
    </div>
  );
}

// ---------- 结束画面 ----------

function EndScreen({
  cmd,
  onRestart,
  onGallery,
  onExit,
}: {
  cmd: Extract<EngineCommand, { type: "END" }>;
  onRestart: () => void;
  onGallery?: () => void;
  onExit?: () => void;
}) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.endLayer }}>
      <p style={s.endLabel}>{t.endingLabel}</p>
      <h1 style={s.endTitle}>{cmd.title ?? t.endingFallback}</h1>
      <div style={s.menu}>
        <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onRestart}>
          {t.restart}
        </button>
        {onGallery ? (
          <button type="button" style={s.menuBtn} onClick={onGallery}>
            {t.gallery}
          </button>
        ) : null}
        {onExit ? (
          <button type="button" style={s.menuBtn} onClick={onExit}>
            {t.back}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** 游戏内菜单的回廊图标:一段展开的长卷 */
function GalleryIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden style={{ display: "block", margin: "auto" }}>
      <path d="M2,4h3v8H2zM11,4h3v8h-3zM5,8h6" style={{ fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinejoin: "round" }} />
    </svg>
  );
}

// ---------- 样式(内联自包含) ----------

type BeatTransition = Extract<EngineCommand, { type: "RENDER_BEAT" }>["transition"];

// ---------- 画面过渡(拍的 transition:fade 交叉淡化 / cut 硬切 / black 黑场,黑场由舞台层盖黑处理) ----------

const FADE_MS = 500;
const BLACK_MS = 600;

/**
 * 背景图层:换图时新图在旧图之上加载,加载完成后淡入,淡入结束再移除旧图(不闪黑、不露底)。
 * 首次挂载直接显示(开局/读档不做过渡);cut/black 直接替换(black 的渐亮由舞台盖黑完成)。
 */
function Backdrop({ url, mode, style }: { url: string; mode: BeatTransition; style: React.CSSProperties }) {
  const seq = useRef(0);
  const [layers, setLayers] = useState<{ id: number; url: string; shown: boolean }[]>(() => [{ id: 0, url, shown: true }]);
  useEffect(() => {
    setLayers((ls) => {
      const top = ls[ls.length - 1];
      if (top?.url === url) return ls;
      const id = ++seq.current;
      if (mode !== "fade") return [{ id, url, shown: true }];
      return [...ls.filter((l) => l.shown).slice(-1), { id, url, shown: false }];
    });
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在换图时安排
  // 缓存命中时 onLoad 早于首帧绘制:隔两帧再显示,保证透明起点被画出、过渡真的发生;
  // 淡入结束(transitionend)后清掉旧层;后台标签页里它可能不触发,计时器兜底
  const settle = (id: number) => setLayers((ls) => (ls[ls.length - 1]?.id === id && ls.length > 1 ? ls.filter((l) => l.id === id) : ls));
  const reveal = (id: number) =>
    afterPaint(() => {
      setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, shown: true } : l)));
      setTimeout(() => settle(id), FADE_MS + 400);
    });
  return (
    <>
      {layers.map((l) => (
        <img
          key={l.id}
          src={l.url}
          alt=""
          style={{ ...style, opacity: l.shown ? 1 : 0, transition: `opacity ${FADE_MS}ms ease` }}
          onLoad={() => !l.shown && reveal(l.id)}
          onError={() => !l.shown && reveal(l.id)}
          onTransitionEnd={() => l.shown && settle(l.id)}
        />
      ))}
    </>
  );
}

/**
 * 两帧之后执行:让元素的初始状态先被绘制,CSS 过渡才会生效。
 * 页面在后台时 requestAnimationFrame 不运行,用计时器兜底,两者先到者执行一次。
 */
function afterPaint(fn: () => void) {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => requestAnimationFrame(run));
  setTimeout(run, 60);
}

/** 立绘:进场淡入(加载完成后开始);硬切时直接显示 */
function FadeInImg({ src, alt, style, instant }: { src: string; alt: string; style: React.CSSProperties; instant: boolean }) {
  const [shown, setShown] = useState(instant);
  return (
    <img
      src={src}
      alt={alt}
      style={{ ...style, opacity: shown ? 1 : 0, transition: instant ? "none" : "opacity 300ms ease" }}
      onLoad={() => !shown && afterPaint(() => setShown(true))}
      onError={() => !shown && afterPaint(() => setShown(true))}
    />
  );
}

/** 当前主题与布局下的样式表（ActiwavePlayer 计算后经 context 下发） */
const StylesContext = createContext<Styles>(makePlayerStyles(CLASSIC_PLAYER));

function useS(): Styles {
  return useContext(StylesContext);
}

/** 主题 + 布局 → 样式表；紧凑模式只叠加尺寸覆盖 */
function usePlayerStyles(theme: PlayBundle["theme"], compact: boolean): Styles {
  const base = useMemo(() => makePlayerStyles(derivePlayerTokens(theme ? normalizeTheme(theme) : null)), [theme]);
  return useMemo(() => (compact ? mergeStyles(base, compactOverrides) : base), [base, compact]);
}
