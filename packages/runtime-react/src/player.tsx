"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  deserialize,
  newGame,
  peekNextBeat,
  serialize,
  transition,
  type EngineCommand,
  type EngineState,
  type PlayBundle,
  type SpriteView,
} from "@actiwave/runtime-core";
import { createLocalStorageSaveStorage, type SaveStorage } from "./save";
import { compactOverrides, LayoutContext, mergeStyles, safe, useLayout, usePlayerLayout } from "./layout";
import { LocaleContext, stringsFor, useStrings, type PlayerLocale } from "./i18n";

/**
 * 凌波播放器(ADR-028):标题画面(封面+菜单)→ 开局选角(多线)→ AVG 游戏画面 → 结束画面。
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
}

type Screen = "title" | "game" | "ended";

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

export function ActiwavePlayer({ bundle, saveStorage, onExit, branding, locale }: ActiwavePlayerProps) {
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

  useEffect(() => {
    void Promise.resolve(storage.load()).then((s) => setHasSave(Boolean(s)));
  }, [storage]);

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
    apply(newGame(bundle));
    setScreen("game");
  }, [apply, bundle]);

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

  const send = useCallback(
    (event: Parameters<typeof transition>[1]) => {
      if (!state) return;
      const next = transition(state, event, bundle);
      apply(next);
      if (next.state.phase === "ended") setScreen("ended");
    },
    [apply, bundle, state],
  );

  // BGM:bgmUrl 变化时切曲(静音由 muted 控制)
  const bgmUrl = view?.kind === "beat" ? view.cmd.bgmUrl : undefined;
  useEffect(() => {
    const el = audioRef.current;
    if (!el || !bgmUrl) return;
    if (el.dataset.url !== bgmUrl) {
      el.dataset.url = bgmUrl;
      el.src = bgmUrl;
      el.play().catch(() => undefined); // 自动播放策略拦截时等用户点击后自然触发
    }
  }, [bgmUrl]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = muted;
  }, [muted]);

  const restart = useCallback(() => {
    void Promise.resolve(storage.clear()).then(() => setHasSave(false));
    setState(null);
    setView(null);
    setScreen("title");
  }, [storage]);

  const layout = usePlayerLayout();
  const s = layout.compact ? compactStyles : styles;

  // 手机竖屏:App 内由系统锁横屏;网页上提示横过来,游戏画面不挂载(计时与视频随之停止,状态保留)
  if (layout.portraitPhone) {
    return (
      <div style={{ ...s.root, ...s.rotate }}>
        <div style={s.rotateIcon}>⤾</div>
        <p style={s.rotateText}>{t.rotate}</p>
        <p style={s.rotateHint}>{bundle.meta.title}</p>
      </div>
    );
  }

  return (
    <LocaleContext.Provider value={t}>
    <LayoutContext.Provider value={layout}>
    <div style={s.root}>
      {branding && screen !== "game" && <div style={{position:"absolute",left:safe.left("clamp(18px,2.5vw,44px)"),bottom:safe.bottom("16px"),zIndex:30,opacity:.85}}>{branding}</div>}
      {bgmUrl ? <audio ref={audioRef} loop autoPlay playsInline /> : null}
      {screen === "title" ? (
        <TitleScreen
          bundle={bundle}
          hasSave={hasSave}
          onStart={start}
          onLoad={() => void load()}
          onExit={onExit}
        />
      ) : null}
      {screen === "game" && view ? (
        <GameScreen
          view={view}
          bundle={bundle}
          engineState={state}
          muted={muted}
          autoPlay={autoPlay}
          onToggleAuto={() => setAutoPlay((a) => !a)}
          onToggleMute={() => setMuted((m) => !m)}
          onExit={onExit}
          onAdvance={() => send({ type: "ADVANCE" })}
          onSelectOption={(optionId) => send({ type: "SELECT_OPTION", optionId })}
          onPickStoryline={(storylineId) => send({ type: "SELECT_STORYLINE", storylineId })}
        />
      ) : null}
      {screen === "ended" && view?.kind === "end" ? (
        <EndScreen cmd={view.cmd} onRestart={restart} onExit={onExit} />
      ) : null}
      {banner ? (
        <div style={s.banner} onClick={() => setBanner(null)}>
          {banner}
        </div>
      ) : null}
    </div>
    </LayoutContext.Provider>
    </LocaleContext.Provider>
  );
}

// ---------- 标题画面 ----------

function TitleScreen({
  bundle,
  hasSave,
  onStart,
  onLoad,
  onExit,
}: {
  bundle: PlayBundle;
  hasSave: boolean;
  onStart: () => void;
  onLoad: () => void;
  onExit?: () => void;
}) {
  const s = useS();
  const t = useStrings();
  return (
    <div style={{ ...s.layer, ...s.titleLayer }}>
      {bundle.meta.coverUrl ? (
        <img src={bundle.meta.coverUrl} alt={bundle.meta.title} style={s.cover} />
      ) : (
        <div style={s.coverFallback} />
      )}
      <div style={s.titlePanel}>
        <h1 style={s.gameTitle}>{bundle.meta.title}</h1>
        {bundle.meta.synopsis ? <p style={s.synopsis}>{bundle.meta.synopsis}</p> : null}
        <div style={s.menu}>
          <button type="button" style={{ ...s.menuBtn, ...s.primaryBtn }} onClick={onStart}>
            {t.start}
          </button>
          {hasSave ? (
            <button type="button" style={s.menuBtn} onClick={onLoad}>
              {t.load}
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

// ---------- 游戏画面(选角 / 拍 / 选择卡) ----------

function GameScreen({
  view,
  bundle,
  muted,
  autoPlay,
  onToggleAuto,
  onToggleMute,
  onExit,
  onAdvance,
  onSelectOption,
  onPickStoryline,
  engineState,
}: {
  view: View;
  bundle: PlayBundle;
  engineState: EngineState | null;
  muted: boolean;
  autoPlay: boolean;
  onToggleAuto: () => void;
  onToggleMute: () => void;
  onExit?: () => void;
  onAdvance: () => void;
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

  useEffect(() => {
    if (!autoPlay || !beatCmd) return;
    if (beatVideo && !videoDone) return; // 视频未播完,等 onEnded
    const beat = bundle.shots[beatCmd.shot]?.beats[beatCmd.beatIndex];
    const waitMs = beatVideo ? 120 : Math.min(beat?.durationMs ?? 3000, 8000); // 视频拍仅留淡入间隙,衔接靠预载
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
  const clickable = view.kind === "beat" && (view.cmd.type !== "RENDER_BEAT" || !view.cmd.videoUrl || videoDone || stalled);
  // 画面统一来源:拍渲染时为当前拍;选择卡等待时沿用刚播完的拍(视频停在最后一帧,不黑屏)
  const visual = beatCmd ?? lastBeatRef.current;
  const visualVideo = visual?.videoUrl;
  return (
    <div style={{ ...s.layer, ...(clickable ? s.clickable : {}) }} onClick={clickable ? onAdvance : undefined}>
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
        <span style={s.hint}>{stalled ? t.tapToContinue : clickable ? (autoPlay && cmd.type === "RENDER_BEAT" ? t.autoPlaying : t.tapToContinue) : beatVideo ? t.videoPlaying : ""}</span>
        {/* 控制按钮的点击不能冒泡到画面层,否则被当成「点击继续」跳过一拍 */}
        <span onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            style={{ ...s.iconBtn, ...(autoPlay ? s.iconBtnActive : {}) }}
            title={autoPlay ? t.autoOn : t.autoOff}
            onClick={onToggleAuto}
          >
            {autoPlay ? "⏭" : "⏵"}
          </button>
          <button type="button" style={s.iconBtn} onClick={onToggleMute}>{muted ? "🔇" : "🔊"}</button>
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
              {cmd.options.map((o) => (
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
              ))}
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
  onExit,
}: {
  cmd: Extract<EngineCommand, { type: "END" }>;
  onRestart: () => void;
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
        {onExit ? (
          <button type="button" style={s.menuBtn} onClick={onExit}>
            {t.back}
          </button>
        ) : null}
      </div>
    </div>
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

const INK = "#e8ecf1";
const ACCENT = "#7dd3fc";

const styles: Record<string, React.CSSProperties> = {
  root: { position: "fixed", inset: 0, background: "#070d16", color: INK, fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif', userSelect: "none", zIndex: 1000 },
  layer: { position: "absolute", inset: 0, display: "flex", flexDirection: "column", overflow: "hidden" },
  clickable: { cursor: "pointer" },

  // 标题画面
  titleLayer: { alignItems: "center", justifyContent: "center", padding: `${safe.top("0px")} ${safe.right("0px")} ${safe.bottom("0px")} ${safe.left("0px")}`, background: "linear-gradient(160deg,#101a2e 0%,#0a1120 55%,#070d16 100%)" },
  cover: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.55, filter: "saturate(0.9)" },
  coverFallback: { position: "absolute", inset: 0, background: "radial-gradient(ellipse at 30% 20%,rgba(125,211,252,.18),transparent 55%)" },
  titlePanel: { position: "relative", textAlign: "center", padding: "32px 40px", background: "rgba(8,10,16,.55)", borderRadius: 16, backdropFilter: "blur(6px)", maxWidth: "80vw" },
  gameTitle: { margin: "0 0 12px", fontSize: 40, letterSpacing: 6 },
  synopsis: { margin: "0 0 24px", color: "rgba(232,236,241,.75)", maxWidth: 460, lineHeight: 1.8 },
  menu: { display: "flex", flexDirection: "column", gap: 12, alignItems: "center" },
  menuBtn: { minWidth: 220, padding: "12px 24px", fontSize: 16, letterSpacing: 4, color: INK, background: "rgba(255,255,255,.08)", border: "1px solid rgba(255,255,255,.25)", borderRadius: 10, cursor: "pointer" },
  primaryBtn: { background: `linear-gradient(90deg,rgba(125,211,252,.25),rgba(125,211,252,.08))`, borderColor: ACCENT },

  // 游戏画面
  bg: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" },
  videoStage: { position: "absolute", inset: 0 },
  blackCover: { position: "absolute", inset: 0, background: "#000", zIndex: 4, pointerEvents: "none" },
  // 透明底:首帧出来前露出下面的背景图;A/B 槽翻转靠 opacity 过渡交叉淡化
  bgVideo: { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", transition: "opacity 400ms ease" },
  bgFallback: { position: "absolute", inset: 0, background: "linear-gradient(180deg,#141e30,#070d16)" },
  sprites: { position: "absolute", inset: "0 0 22vh", display: "flex", alignItems: "flex-end", justifyContent: "center", gap: "4vw", pointerEvents: "none" },
  sprite: { height: "68%", maxWidth: "34%", objectFit: "contain", filter: "drop-shadow(0 8px 24px rgba(0,0,0,.6))" },
  spritePlaceholder: { padding: "12px 20px", background: "rgba(255,255,255,.1)", borderRadius: 12, fontSize: 18 },
  hud: { position: "absolute", top: safe.top("12px"), left: safe.left("16px"), right: safe.right("16px"), display: "flex", justifyContent: "space-between", alignItems: "center", zIndex: 5 },
  hint: { fontSize: 13, color: "rgba(232,236,241,.55)", letterSpacing: 2 },
  iconBtn: { marginLeft: 8, width: 34, height: 34, borderRadius: 8, border: "1px solid rgba(255,255,255,.25)", background: "rgba(8,10,16,.5)", color: INK, cursor: "pointer", fontSize: 14 },
  iconBtnActive: { borderColor: ACCENT, color: ACCENT, background: "rgba(125,211,252,.15)" },
  brand: { position: "absolute", bottom: safe.bottom("8px"), left: 0, right: 0, textAlign: "center", fontSize: 11, color: "rgba(232,236,241,.3)", letterSpacing: 2, zIndex: 5 },

  // z 层序:视频槽 z=2/1,文本框与底部水印必须压在视频上(否则拍级视频盖住字幕),低于 HUD(5)/选择卡(6)
  textbox: { position: "absolute", left: "50%", transform: "translateX(-50%)", bottom: safe.bottom("4vh"), width: "min(860px,90vw)", padding: "18px 26px", background: "rgba(8,10,16,.78)", border: "1px solid rgba(255,255,255,.14)", borderRadius: 14, backdropFilter: "blur(4px)", lineHeight: 1.9, zIndex: 5 },
  narration: { margin: "0 0 8px", color: "rgba(232,236,241,.85)" },
  dialogueLine: { margin: "2px 0" },
  speaker: { color: ACCENT, marginRight: 10, fontWeight: 600 },

  choiceOverlay: { position: "absolute", right: safe.right("clamp(24px, 1.5vw, 64px)"), bottom: safe.bottom("12vh"), width: "clamp(430px, 22vw, 860px)", maxWidth: "86vw", zIndex: 6 },
  choiceCard: { padding: "clamp(14px, 1vw, 30px)", background: "rgba(8,10,16,.88)", border: "1px solid rgba(255,255,255,.18)", borderRadius: "clamp(14px, .8vw, 24px)", backdropFilter: "blur(10px)", boxShadow: "0 12px 40px rgba(0,0,0,.45)", display: "flex", flexDirection: "column", gap: "clamp(12px, .7vw, 22px)" },
  choiceNarration: { margin: 0, padding: "0 4px", fontSize: "clamp(14.5px, .8vw, 30px)", lineHeight: 1.7, color: "rgba(232,236,241,.92)", letterSpacing: 0.5 },
  choiceBox: { display: "flex", flexDirection: "column", gap: "clamp(8px, .45vw, 14px)" },
  choiceBtn: { display: "flex", alignItems: "flex-start", gap: "clamp(8px, .4vw, 14px)", padding: "clamp(11px, .65vw, 22px) clamp(13px, .75vw, 26px)", fontSize: "clamp(14.5px, .8vw, 30px)", textAlign: "left", lineHeight: 1.55, color: INK, background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.14)", borderRadius: "clamp(9px, .45vw, 16px)", cursor: "pointer", letterSpacing: 0.5, transition: "background .15s" },
  choiceBtnHover: { display: "flex", alignItems: "flex-start", gap: "clamp(8px, .4vw, 14px)", padding: "clamp(11px, .65vw, 22px) clamp(13px, .75vw, 26px)", fontSize: "clamp(14.5px, .8vw, 30px)", textAlign: "left", lineHeight: 1.55, color: "#fff", background: "rgba(125,211,252,.14)", border: `1px solid ${ACCENT}`, borderRadius: "clamp(9px, .45vw, 16px)", cursor: "pointer", letterSpacing: 0.5, transition: "background .15s" },
  choiceBullet: { color: ACCENT, flexShrink: 0 },

  // 选角画面
  selectLayer: { alignItems: "center", justifyContent: "center", gap: 28, background: "linear-gradient(180deg,#101623,#0b0e14)" },
  selectPrompt: { margin: 0, fontSize: 24, letterSpacing: 6 },
  candidates: { display: "flex", gap: 24, flexWrap: "wrap", justifyContent: "center", padding: "0 24px" },
  candidate: { width: 220, padding: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, background: "rgba(255,255,255,.06)", border: "1px solid rgba(255,255,255,.2)", borderRadius: 14, cursor: "pointer", color: INK },
  candidatePortrait: { width: 150, height: 200, borderRadius: 10, overflow: "hidden", background: "rgba(255,255,255,.06)", display: "flex", alignItems: "center", justifyContent: "center" },
  candidateImg: { width: "100%", height: "100%", objectFit: "cover" },
  candidatePlaceholder: { fontSize: 44, color: "rgba(232,236,241,.5)" },
  candidateName: { fontSize: 19, letterSpacing: 3 },
  candidateIntro: { fontSize: 13, color: "rgba(232,236,241,.65)", lineHeight: 1.6, textAlign: "center" },

  // 结束画面
  endLayer: { alignItems: "center", justifyContent: "center", gap: 20, background: "linear-gradient(180deg,#0b0e14,#141a26)" },
  endLabel: { margin: 0, color: "rgba(232,236,241,.5)", letterSpacing: 8 },
  endTitle: { margin: 0, fontSize: 44, letterSpacing: 8 },

  // 手机竖屏提示
  rotate: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 10, textAlign: "center", padding: 24 },
  rotateIcon: { fontSize: 56, color: ACCENT, transform: "rotate(90deg)" },
  rotateText: { margin: 0, fontSize: 18, letterSpacing: 4 },
  rotateHint: { margin: 0, fontSize: 13, color: "rgba(232,236,241,.55)", letterSpacing: 2 },

  banner: { position: "absolute", top: safe.top("64px"), left: "50%", transform: "translateX(-50%)", padding: "10px 18px", background: "rgba(120,60,60,.9)", borderRadius: 10, cursor: "pointer", zIndex: 20 },
};

const compactStyles = mergeStyles(styles, compactOverrides);

/** 当前布局下的样式表(紧凑模式叠加覆盖) */
function useS(): Record<string, React.CSSProperties> {
  return useLayout().compact ? compactStyles : styles;
}
