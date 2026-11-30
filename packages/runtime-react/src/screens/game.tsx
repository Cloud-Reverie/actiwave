"use client";
import { useEffect, useRef, useState } from "react";
import { choiceIdle, idleAfterBeat, peekNextBeat, seenBeatKey, type EngineState, type PlayBundle, type PlayIdle, type SpriteView } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { chapterHeading, currentChapter } from "../recap";
import { useS } from "../styles-context";
import type { BeatTransition, GameView } from "../view";
import { Ambience, useBreath } from "./ambience";
import { Choices } from "./choices";
import { IdleLoop } from "./idle";
import { gameKeyAction } from "./keys";
import { SelectScreen } from "./select";
import { afterPaint, Backdrop, BLACK_MS, CodexIcon, FadeInImg, FADE_MS, GalleryIcon, SettingsIcon } from "./stage";
import { NewBadge } from "./badge";
import { Subtitle } from "./subtitle";
import { awaitsPlay, EMPTY_STAGE, holdsPlay, playIdOf, servesPlay, slotKey, stageBeat, stageReady, type BeatPlay, type VideoStage } from "./video-stage";

/** 新一拍的视频这么久还没载出来（网络挂起时既没有 canplay 也没有 error），就放行点击（P-117） */
const LOAD_WAIT_MS = 8000;

/**
 * 游戏画面：选角 / 拍 / 选择卡。舞台（背景、拍视频双缓冲、立绘、黑场、HUD）各版式共用；
 * 字幕与选择卡按主题挑版式（./subtitle、./choices），选角是独立页面（./select）。
 */
export function GameScreen({
  view,
  bundle,
  muted,
  autoPlay,
  onToggleAuto,
  onToggleMute,
  onExit,
  onGallery,
  onCodex,
  codexNew = false,
  onAdvance,
  onVoiceActive,
  onSelectOption,
  onPickStoryline,
  engineState,
  seenBeats,
  suspended = false,
  voiceVolume = 1,
  onSettings,
}: {
  view: GameView;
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
  /** 打开图鉴（ADR-063）；作品没有图鉴条目时不传 */
  onCodex?: () => void;
  /** 图鉴里有新收录、还没看过的条目：图标上显示新内容角标 */
  codexNew?: boolean;
  onAdvance: () => void;
  /** 配音开始/结束(父级据此压低 BGM) */
  onVoiceActive?: (active: boolean) => void;
  onSelectOption: (optionId: string) => void;
  onPickStoryline: (storylineId: string) => void;
  /** 设置页开着：视频、配音与自动推进都停下，快捷键不响应 */
  suspended?: boolean;
  /** 配音音量 0～1（玩家偏好） */
  voiceVolume?: number;
  onSettings?: () => void;
}) {
  const s = useS();
  const t = useStrings();
  // 拍视频状态与自动播放(hooks 置顶:select 分支 early return 前后 hooks 数量须稳定):
  // 视频拍播完自动接续;无视频拍按分镜时长定时走(上限 8s);选择卡永远停下等玩家。
  const beatCmd = view.kind === "beat" && view.cmd.type === "RENDER_BEAT" ? view.cmd : null;
  const beatVideo = beatCmd?.videoUrl;
  // 每进入一拍是一次新的播放(P-116):同一条视频再次成为当前拍也要从头播,换拍的各项重置都按它,不按视频地址
  const playId = beatCmd ? playIdOf(beatCmd) : null;
  const current: BeatPlay | null = playId !== null && beatVideo ? { play: playId, url: beatVideo } : null;
  const [videoDone, setVideoDone] = useState(!beatVideo);
  // 受限 autoplay 环境(嵌入式浏览器/iOS 低电量等)会把无手势自动播放强制暂停在 0 帧,
  // 届时放行点击推进(自动连播停住,降级手动模式);正常环境视频 500ms 内已起播,不会触发。
  const [stalled, setStalled] = useState(false);
  // 这一拍的视频加载或解码失败(P-117):放行,并按没有视频的拍计时,不让台词一闪而过
  const [videoFailed, setVideoFailed] = useState(false);
  // 这一拍的视频久载不出(P-117):只放行点击,不自动跳过
  const [loadSlow, setLoadSlow] = useState(false);
  useEffect(() => {
    setVideoDone(!beatVideo);
    setStalled(false);
    setVideoFailed(false);
    setLoadSlow(false);
  }, [playId]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍即重置

  // ---- 视频双缓冲(A/B 槽,./video-stage):当前拍显示在 active 槽,新一拍放进另一槽,载好后交叉淡化换拍;下一拍 fetch 为 Blob 预载 ----
  // 播放一律靠 autoPlay 属性原生触发(本环境的 Chromium 对无手势 JS play() 会强制暂停),翻转后以 load() kick。
  const videoRefs = useRef<[HTMLVideoElement | null, HTMLVideoElement | null]>([null, null]);
  const blobMap = useRef<Map<string, string>>(new Map()); // 原始 url → objectURL
  const blobFetching = useRef<Set<string>>(new Set());
  const [blobTick, setBlobTick] = useState(0);
  const [buffer, setBuffer] = useState<VideoStage>(EMPTY_STAGE);
  const srcOf = (url: string) => blobMap.current.get(url) ?? url;

  // 新拍到来:当前拍视频放进非活跃槽(新元素,从头加载;旧画面保持显示)并挂 pending,等 onCanPlay 再翻转
  useEffect(() => {
    if (!current) return;
    setBuffer((b) => stageBeat(b, current));
  }, [playId]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍即安排

  // 预载下一拍(fetch 为 Blob,换拍即秒开)/背景图(引擎纯读路由;选择卡与结局处 peek 为 null)
  // 待机画面(ADR-063 C8):锚定拍播放时就预载它的片段;选择卡一弹出状态就变,这些不随换拍作废,只在卸载时丢
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);
  useEffect(() => {
    if (!beatCmd || !engineState) return;
    const next = peekNextBeat(engineState, bundle);
    const cancelled = { v: false };
    const prefetch = (url: string, keep: boolean) => {
      if (blobMap.current.has(url) || blobFetching.current.has(url)) return;
      blobFetching.current.add(url);
      fetch(url)
        .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
        .then((blob) => {
          if (!alive.current || (!keep && cancelled.v)) return;
          blobMap.current.set(url, URL.createObjectURL(blob));
          setBlobTick((x) => x + 1);
        })
        .catch(() => undefined) // 预载失败:换拍时回退原 url 网络加载
        .finally(() => blobFetching.current.delete(url));
    };
    if (next?.videoUrl) prefetch(next.videoUrl, false);
    // 正在播的这拍视频不重复下载(浏览器缓存里已有)
    for (const clip of idleAfterBeat(bundle, beatCmd.shot, beatCmd.beatIndex)?.clips ?? []) if (clip.url !== beatVideo) prefetch(clip.url, true);
    if (next?.bgUrl) {
      const img = new Image();
      img.src = next.bgUrl; // 预热浏览器缓存
    }
    return () => {
      cancelled.v = true;
    };
  }, [playId, engineState]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍/状态变化即预取

  // Blob 就绪后无需改槽:槽内统一存原始 url(kick/翻转匹配才稳定),
  // 渲染层 src={srcOf(slot.url)} 在 blobTick 驱动的重渲染中自动升级为 blob 秒载。

  // pending 槽就绪 → 翻转 active(交叉淡化由 opacity transition 完成)
  const handleCanPlay = (i: 0 | 1, play: number) => setBuffer((b) => stageReady(b, i, play));

  // 翻转/换拍后 kick:对承载当前拍却还没播的 active 槽置 autoplay 并 load() 重载,原生自动开播。
  // (React 对已挂载元素的 autoPlay property 更新不写 DOM,必须手动置位;load 算法末尾按 flag 自动播放)
  useEffect(() => {
    if (view.kind !== "beat") return; // choices 等待时保持停帧
    const el = videoRefs.current[buffer.active];
    if (!el || !servesPlay(buffer, buffer.active, current)) return; // 新元素还没载好,画面仍是上一拍
    if (!el.paused || el.currentTime > 0.1 || el.ended) return; // 这次播放已在播/已播完(元素只属于这一次播放)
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
  // 新元素迟迟载不出来(P-117):到点放行点击,不把玩家困在这一拍。随后载好照常翻转开播,那时不再放行
  const awaiting = awaitsPlay(buffer, current) && !videoDone;
  useEffect(() => {
    if (!awaiting) return;
    const timer = setTimeout(() => setLoadSlow(true), LOAD_WAIT_MS);
    return () => clearTimeout(timer);
  }, [playId, awaiting]);
  const loadStuck = loadSlow && awaiting;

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
    if (voiceRef.current) voiceRef.current.volume = voiceVolume;
  }, [voiceVolume]);

  // 暂停（空格，A8）：换拍自动解除；设置页开着时同样停下
  const [paused, setPaused] = useState(false);
  const pauseKey = beatCmd ? `${beatCmd.shot}#${beatCmd.beatIndex}` : view.kind;
  useEffect(() => setPaused(false), [pauseKey]);
  const halted = paused || suspended;
  useEffect(() => {
    const video = videoRefs.current[buffer.active];
    const voice = voiceRef.current;
    if (halted) {
      if (video && !video.paused) video.pause();
      if (voice && !voice.paused) voice.pause();
      return;
    }
    if (video && servesPlay(buffer, buffer.active, current) && !videoDone && video.paused && video.currentTime > 0) video.play().catch(() => undefined);
    if (voice && !voiceDone && voice.paused && voice.currentSrc) voice.play().catch(() => undefined);
  }, [halted]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在暂停状态切换时动作

  useEffect(() => {
    if (!autoPlay || !beatCmd || halted) return;
    if (beatVideo && !videoDone) return; // 视频未播完,等 onEnded
    if (!voiceDone) return; // 配音没念完,等它
    const beat = bundle.shots[beatCmd.shot]?.beats[beatCmd.beatIndex];
    // 有配音的拍:念完留 600ms 呼吸;视频拍仅留淡入间隙,衔接靠预载
    const waitMs = voiceQueue.length > 0 ? 600 : beatVideo && !videoFailed ? 120 : Math.min(beat?.durationMs ?? 3000, 8000);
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

  // 快捷键（A8）：空格暂停、方向键快退快进；选择卡与选角时不响应（方向键留给选项），设置页开着时不响应
  const keyState = useRef({ clickable: false, onAdvance });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const video = !videoDone && servesPlay(buffer, buffer.active, current) ? videoRefs.current[buffer.active] : null;
      const action = gameKeyAction(e, { view: view.kind, suspended, targetTag: target?.tagName, editable: target?.isContentEditable, video: !!video, clickable: keyState.current.clickable });
      if (!action) return;
      e.preventDefault();
      if (action === "pause") setPaused((p) => !p);
      else if (action === "advance") keyState.current.onAdvance();
      else if (video && action === "forward") video.currentTime = Math.min(Number.isFinite(video.duration) ? video.duration : video.currentTime + 5, video.currentTime + 5);
      else if (video && action === "rewind") video.currentTime = Math.max(0, video.currentTime - 5);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // 选择时画面呼吸(A9):hooks 须在 select 分支 early return 之前
  const sceneRef = useRef<HTMLDivElement | null>(null);
  // 待机画面(C8):选择卡有片段就循环播放,盖住停帧,不再推近;离开选择卡淡出后卸载
  const idleNow = view.kind === "choices" && view.cmd.type === "SHOW_CHOICES" ? choiceIdle(bundle, view.cmd.shot, view.cmd.cardId) : null;
  const idleKey = idleNow && view.kind === "choices" && view.cmd.type === "SHOW_CHOICES" ? `${view.cmd.shot}#${view.cmd.cardId}` : null;
  const [idleShown, setIdleShown] = useState<{ key: string; idle: PlayIdle } | null>(null);
  useEffect(() => {
    if (idleNow && idleKey) {
      setIdleShown({ key: idleKey, idle: idleNow });
      return;
    }
    const timer = setTimeout(() => setIdleShown(null), FADE_MS + 50);
    return () => clearTimeout(timer);
  }, [idleKey]); // eslint-disable-line react-hooks/exhaustive-deps -- 换卡或离开选择卡才变
  useBreath(sceneRef, view.kind === "choices" && !idleNow);

  if (view.kind === "select") return <SelectScreen cmd={view.cmd} onPick={onPickStoryline} onExit={onExit} />;

  const { cmd } = view; // beat | choices
  // 看过的拍(离开这一拍时才记进度,所以第一遍看的时候不会被当成看过)
  const seenBefore = !!beatCmd && seenBeats.includes(seenBeatKey(beatCmd.shot, beatCmd.beatIndex));
  const clickable = view.kind === "beat" && (view.cmd.type !== "RENDER_BEAT" || !view.cmd.videoUrl || videoDone || stalled || loadStuck || seenBefore);
  // 画面统一来源:拍渲染时为当前拍;选择卡等待时沿用刚播完的拍(视频停在最后一帧,不黑屏)
  const visual = beatCmd ?? lastBeatRef.current;
  const visualVideo = visual?.videoUrl;
  keyState.current = { clickable, onAdvance };
  const hint = paused ? t.paused : stalled || loadStuck ? t.tapToContinue : beatVideo && !videoDone && seenBefore ? t.seenSkip : clickable ? (autoPlay && cmd.type === "RENDER_BEAT" ? t.autoPlaying : t.tapToContinue) : beatVideo ? t.videoPlaying : "";
  const chapter = currentChapter(bundle, "shot" in cmd ? cmd.shot : undefined);
  return (
    <div style={{ ...s.layer, ...(clickable ? s.clickable : {}) }} onClick={clickable ? onAdvance : undefined}>
      <audio ref={voiceRef} playsInline />
      {/* 画面层(背景、视频、立绘)包一层:选择时缓慢推近(A9),不影响字幕、HUD 与选择卡 */}
      <div ref={sceneRef} style={s.scene}>
      {/* 背景层:始终在视频层之下(视频首帧未出时露出背景而非黑屏);换图按拍的过渡方式 */}
      {visual?.bgUrl ? <Backdrop url={visual.bgUrl} mode={stageTransition} style={s.bg ?? {}} /> : <div style={s.bgFallback} />}
      {/* 拍视频层(双缓冲 A/B 槽):active 槽显示当前拍(autoPlay 属性原生播放);
          另一槽持有下一拍 Blob 预载。交换经 opacity 交叉淡化;未就绪期间旧槽停在最后一帧。 */}
      {visualVideo || videoLinger ? (
        <div style={{ ...s.videoStage, opacity: visualVideo ? 1 : 0, transition: `opacity ${FADE_MS}ms ease` }}>
        {buffer.slots.map((slot, i) => {
            if (!slot) return null;
            const isActive = i === buffer.active;
            const slotIndex = i as 0 | 1;
            return (
              <video
                key={slotKey(slotIndex, slot)}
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
                onCanPlay={() => handleCanPlay(slotIndex, slot.play)}
                onEnded={() => {
                  if (servesPlay(buffer, slotIndex, current)) setVideoDone(true);
                }}
                onError={() => {
                  // 加载失败也放行,不卡玩家。待翻转的新元素失败时它还不是活跃槽(P-117):画面留在上一拍,这一拍照样走完
                  if (!holdsPlay(buffer, slotIndex, current)) return;
                  setVideoFailed(true);
                  setVideoDone(true);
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
      {idleShown ? (
        <IdleLoop key={idleShown.key} clips={idleShown.idle.clips} srcOf={srcOf} visible={idleShown.key === idleKey} halted={halted} />
      ) : null}
      </div>
      {cmd.type === "SHOW_CHOICES" ? <Ambience /> : null}
      {blackout !== "off" ? (
        <div
          style={{ ...s.blackCover, opacity: blackout === "on" ? 1 : 0, transition: blackout === "on" ? "none" : `opacity ${BLACK_MS}ms ease` }}
        />
      ) : null}
      {/* HUD */}
      <div style={s.hud}>
        {/* 顶栏章名（ADR-064 E5）：有章节的作品、分镜分了章才显示；没有章节的作品顶栏与以前一致 */}
        {chapter ? (
          <span style={s.hudLeft}>
            <span style={s.hudChapter} data-hud-chapter="">
              {chapterHeading(t, chapter.index, chapter.title)}
            </span>
            <span style={s.hint}>{hint}</span>
          </span>
        ) : (
          <span style={s.hint}>{hint}</span>
        )}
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
          {onCodex ? (
            <button type="button" style={{ ...s.iconBtn, position: "relative" }} title={t.codexOpen} aria-label={t.codexOpen} onClick={onCodex}>
              <CodexIcon />
              {codexNew ? (
                <span style={{ position: "absolute", top: 2, right: 2, display: "flex" }}>
                  <NewBadge size={10} />
                </span>
              ) : null}
            </button>
          ) : null}
          {onSettings ? (
            <button type="button" style={s.iconBtn} title={t.settings} aria-label={t.settings} onClick={onSettings}>
              <SettingsIcon />
            </button>
          ) : null}
          {onExit ? <button type="button" style={s.iconBtn} onClick={onExit}>✕</button> : null}
        </span>
      </div>
      {/* 字幕(旁白与对白) */}
      {cmd.type === "RENDER_BEAT" ? <Subtitle cmd={cmd} /> : null}
      {/* 选择卡:当前画面保持可见(视频停最后一帧),沉浸不黑屏 */}
      {cmd.type === "SHOW_CHOICES" ? <Choices cmd={cmd} onSelect={onSelectOption} /> : null}
      <span style={s.brand}>· {bundle.meta.title} ·</span>
    </div>
  );
}
