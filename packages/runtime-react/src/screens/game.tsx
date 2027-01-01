"use client";
import { useEffect, useRef, useState } from "react";
import { choiceIdle, idleAfterBeat, peekNextBeat, seenBeatKey, type EngineState, type PlayBundle, type PlayIdle, type SpriteView } from "@actiwave/runtime-core";
import { useStrings } from "../i18n";
import { chapterHeading, currentChapter, lineNumbered } from "../recap";
import { useS } from "../styles-context";
import type { BeatTransition, GameView } from "../view";
import { Ambience, useBreath } from "./ambience";
import { Choices } from "./choices";
import { IdleLoop } from "./idle";
import { gameKeyAction } from "./keys";
import { SelectScreen } from "./select";
import { Controls } from "./controls";
import { afterPaint, Backdrop, BLACK_MS, FadeInImg, FADE_MS } from "./stage";
import { NewBadge } from "./badge";
import { cuedLines, lineSpan, readMs, spreadLines, useLineTimeline } from "./beat-lines";
import { Subtitle } from "./subtitle";
import { awaitsPlay, EMPTY_STAGE, holdsPlay, playIdOf, servesPlay, slotKey, stageBeat, stageReady, type BeatPlay, type VideoStage } from "./video-stage";
import { scriptLang } from "../styles/tracking";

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

  // 暂停（空格，A8）：换拍自动解除；设置页开着时同样停下
  const [paused, setPaused] = useState(false);
  const pauseKey = beatCmd ? `${beatCmd.shot}#${beatCmd.beatIndex}` : view.kind;
  useEffect(() => setPaused(false), [pauseKey]);
  const halted = paused || suspended;
  const haltedNow = useRef(halted);
  haltedNow.current = halted;

  // ---- 逐行配音(ADR-058):按顺序一句一句走,念到哪句字幕显示哪句(ADR-101);没配音的句子停留够读完的时间 ----
  const voiceRef = useRef<HTMLAudioElement | null>(null);
  const voices = beatCmd?.voices?.some(Boolean) ? beatCmd.voices : null;
  // 受限环境拒绝无手势播放:这一拍改按时间走,不卡住
  const [voiceBlocked, setVoiceBlocked] = useState<number | null>(null);
  const voiced = !!voices && voiceBlocked !== playId;
  const [voiceAt, setVoiceAt] = useState<{ play: number | null; line: number; done: boolean }>({ play: null, line: -1, done: false });
  useEffect(() => {
    const el = voiceRef.current;
    if (!el || !voices || !beatCmd) return;
    const lines = beatCmd.dialogue;
    let index = -1;
    let dead = false;
    let reading: ReturnType<typeof setInterval> | undefined;
    /** 没有声音的一句:停留够读完的时间,暂停时不计时 */
    const read = () => {
      onVoiceActive?.(false);
      let left = readMs(lines[index]!.text);
      clearInterval(reading);
      reading = setInterval(() => {
        if (haltedNow.current) return;
        left -= 100;
        if (left <= 0) next();
      }, 100);
    };
    const next = () => {
      if (dead) return;
      clearInterval(reading);
      index++;
      if (index >= lines.length) {
        onVoiceActive?.(false);
        setVoiceAt({ play: playId, line: lines.length - 1, done: true });
        return;
      }
      setVoiceAt({ play: playId, line: index, done: false });
      const v = voices[index];
      if (!v) return read();
      el.src = v.url;
      onVoiceActive?.(true);
      el.play().catch((err: unknown) => {
        // 换拍、暂停打断的(AbortError)和放不出来的(走 onerror)不算被拒绝
        if (dead || (err as { name?: string } | null)?.name !== "NotAllowedError") return;
        dead = true;
        onVoiceActive?.(false);
        setVoiceBlocked(playId);
      });
    };
    el.onended = next;
    el.onerror = () => !dead && read();
    next();
    return () => {
      dead = true;
      clearInterval(reading);
      el.onended = null;
      el.onerror = null;
      el.pause();
      onVoiceActive?.(false);
    };
  }, [playId]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍才重排
  const voiceNow = voiceAt.play === playId ? voiceAt : { line: 0, done: false };
  useEffect(() => {
    if (voiceRef.current) voiceRef.current.muted = muted;
  }, [muted]);
  useEffect(() => {
    if (voiceRef.current) voiceRef.current.volume = voiceVolume;
  }, [voiceVolume]);

  // ---- 没有配音时按时间换句(ADR-101):跟着视频里的说话声,或把这一拍的时间分给各句 ----
  const beatDoc = beatCmd ? bundle.shots[beatCmd.shot]?.beats[beatCmd.beatIndex] : undefined;
  const dialogue = beatCmd?.dialogue ?? [];
  // 没有视频可跟:这一拍没放视频、放不出来、起播被拒或久载不出
  const freeRun = !beatVideo || videoFailed || stalled || loadSlow;
  const videoMs = () => {
    const el = videoRefs.current[buffer.active];
    return el && servesPlay(buffer, buffer.active, current) && Number.isFinite(el.duration) ? el.duration * 1000 : null;
  };
  /** 没有台词、没有视频的拍停多久 */
  const beatMs = Math.min(beatDoc?.durationMs ?? 3000, 8000);
  const lineTimes = () => (beatCmd?.lineCues && !freeRun ? cuedLines(beatCmd.lineCues) : spreadLines(dialogue.map((l) => l.text), videoMs() ?? beatMs));
  const timeline = useLineTimeline({
    playId,
    enabled: dialogue.length > 0 && !voiced,
    halted,
    clock: () => {
      const el = videoRefs.current[buffer.active];
      if (el && servesPlay(buffer, buffer.active, current) && !el.ended && el.currentTime > 0) return el.currentTime * 1000;
      return freeRun || videoDone ? null : 0;
    },
    timeline: lineTimes,
  });
  const lines = dialogue.length === 0 ? { line: -1, done: true } : voiced ? voiceNow : timeline;
  // ---- 一句折成几行时一行一行亮（ADR-103）：现在这句能停留多久，由换句的那一套给 ----
  const availableMs = () => {
    if (dialogue.length === 0) return videoMs() ?? beatMs;
    if (voiced) return voices?.[voiceNow.line]?.ms ?? readMs(dialogue[voiceNow.line]?.text ?? "");
    return lineSpan(lineTimes(), timeline.line, videoMs());
  };
  const rowsKey = `${playId}:${lines.line}`;
  const [rowsShown, setRowsShown] = useState<string | null>(null);

  // ---- 视频自己的声音(ADR-101):起播一律静音(P-49),真的播起来了再打开;跟人声共用一个音量 ----
  // 这一拍已经有配音、视频里说的又是同样的台词:只留配音,不叠两遍
  // 创作者关掉了这一拍的视频原声(ADR-104)时也静音
  const videoSilent = muted || !!beatCmd?.videoMuted || voiceVolume === 0 || (voiced && !!beatCmd?.lineCues);
  // 打开声音就被浏览器暂停(iOS 等没有手势不许有声播放):退回静音接着播,玩家下次点画面再试
  const soundBlocked = useRef(false);
  const openedAt = useRef<{ el: HTMLVideoElement; at: number } | null>(null);
  const applyVideoSound = (el: HTMLVideoElement | null) => {
    if (!el) return;
    el.volume = voiceVolume;
    const silent = videoSilent || soundBlocked.current || (typeof navigator !== "undefined" && navigator.userActivation?.hasBeenActive === false);
    if (el.muted === silent) return;
    if (!silent) openedAt.current = { el, at: performance.now() };
    el.muted = silent;
  };
  const handleVideoPause = (el: HTMLVideoElement) => {
    const opened = openedAt.current;
    if (!opened || opened.el !== el || el.ended || haltedNow.current || performance.now() - opened.at > 500) return;
    openedAt.current = null;
    soundBlocked.current = true;
    el.muted = true;
    // JS play() 在受限环境也会被拦(P-49),从头静音自动播;刚播了不到半秒,看不出重来
    el.autoplay = true;
    el.load();
  };
  useEffect(() => {
    const el = videoRefs.current[buffer.active];
    if (el && servesPlay(buffer, buffer.active, current) && !el.paused) applyVideoSound(el);
  }, [videoSilent, voiceVolume]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在声音设置变化时动作
  // 看过的拍可以中途点过去:新一拍载好之前旧画面还在播,声音先收掉
  useEffect(() => {
    const el = videoRefs.current[buffer.active];
    if (el && !el.muted && !servesPlay(buffer, buffer.active, current)) el.muted = true;
  });
  // 视频里在说台词时压低 BGM,同配音
  const videoTalking = !!beatCmd?.lineCues && !voiced && !videoSilent && !videoDone && !freeRun;
  useEffect(() => {
    if (!videoTalking) return;
    onVoiceActive?.(true);
    return () => onVoiceActive?.(false);
  }, [videoTalking, playId]); // eslint-disable-line react-hooks/exhaustive-deps -- 说话的拍开始与结束时各一次

  // ---- 这一拍自己的声音(ADR-104):画面出来时响一遍,不循环;没响完的带进选择卡,换到下一拍才停 ----
  const soundRef = useRef<HTMLAudioElement | null>(null);
  const soundUrl = beatCmd?.soundUrl;
  const soundStarted = useRef<number | null>(null);
  const pictureShown = !awaiting || loadSlow;
  useEffect(() => {
    const el = soundRef.current;
    if (!el || playId === null) return;
    if (soundStarted.current !== playId) {
      el.pause();
      el.removeAttribute("src");
    }
    if (!soundUrl || !pictureShown || soundStarted.current === playId) return;
    soundStarted.current = playId;
    el.src = soundUrl;
    if (!haltedNow.current) el.play().catch(() => undefined);
  }, [playId, pictureShown]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍、画面出来时各一次
  useEffect(() => {
    const el = soundRef.current;
    if (!el) return;
    el.muted = muted;
    el.volume = voiceVolume;
  }, [muted, voiceVolume]);
  // 游戏内控件平时只留一个开关钮（ADR-100）；设置、图鉴等盖上来时（含 Esc 打开）收起
  const [controlsOpen, setControlsOpen] = useState(false);
  useEffect(() => {
    if (suspended) setControlsOpen(false);
  }, [suspended]);
  useEffect(() => {
    const video = videoRefs.current[buffer.active];
    const voice = voiceRef.current;
    const sound = soundRef.current;
    if (halted) {
      if (sound && !sound.paused) sound.pause();
      if (video && !video.paused) video.pause();
      if (voice && !voice.paused) voice.pause();
      return;
    }
    if (sound?.hasAttribute("src") && sound.paused && !sound.ended) sound.play().catch(() => undefined);
    if (video && servesPlay(buffer, buffer.active, current) && !videoDone && video.paused && video.currentTime > 0) video.play().catch(() => undefined);
    if (voice && voiced && !voiceNow.done && voice.paused && voice.currentSrc && voices?.[voiceNow.line]) voice.play().catch(() => undefined);
  }, [halted]); // eslint-disable-line react-hooks/exhaustive-deps -- 只在暂停状态切换时动作

  useEffect(() => {
    if (!autoPlay || !beatCmd || halted) return;
    if (beatVideo && !videoDone) return; // 视频未播完,等 onEnded
    if (!lines.done) return; // 台词没走完(配音没念完、这一拍太短读不完):视频停在最后一帧,等它
    // 有配音的拍:念完留 600ms 呼吸;视频拍仅留淡入间隙,衔接靠预载;有台词的拍时长已经算在换句里
    const waitMs = voiced ? 600 : (beatVideo && !videoFailed) || dialogue.length > 0 ? 120 : beatMs;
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
  // 最后一句的每一行都显示出来才放行点击,不会跳过还没露面的台词(ADR-101、ADR-103)
  const linesShown = lines.line >= dialogue.length - 1 && (rowsShown === rowsKey || (!beatCmd?.narration && dialogue.length === 0));
  const clickable = view.kind === "beat" && (view.cmd.type !== "RENDER_BEAT" || seenBefore || (linesShown && (!view.cmd.videoUrl || videoDone || stalled || loadStuck)));
  // 画面统一来源:拍渲染时为当前拍;选择卡等待时沿用刚播完的拍(视频停在最后一帧,不黑屏)
  const visual = beatCmd ?? lastBeatRef.current;
  const visualVideo = visual?.videoUrl;
  keyState.current = { clickable, onAdvance };
  const hint = paused ? t.paused : (stalled || loadStuck) && clickable ? t.tapToContinue : beatVideo && !videoDone && seenBefore ? t.seenSkip : clickable ? (autoPlay && cmd.type === "RENDER_BEAT" ? t.autoPlaying : t.tapToContinue) : beatVideo ? t.videoPlaying : "";
  const chapter = currentChapter(bundle, "shot" in cmd ? cmd.shot : undefined);
  const numbered = lineNumbered(bundle.storylines.find((l) => l.id === engineState?.storylineId));
  return (
    // 操作栏展开着时，点画面只把它收起来，不推进剧情
    <div style={{ ...s.layer, ...(clickable ? s.clickable : {}) }} onPointerDown={() => (soundBlocked.current = false)} onClick={controlsOpen ? () => setControlsOpen(false) : clickable ? onAdvance : undefined}>
      <audio ref={voiceRef} playsInline />
      <audio ref={soundRef} playsInline data-beat-sound="" />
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
                onPlaying={(e) => isActive && servesPlay(buffer, slotIndex, current) && applyVideoSound(e.currentTarget)}
                onPause={(e) => handleVideoPause(e.currentTarget)}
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
              {chapterHeading(t, chapter.index, chapter.title, numbered)}
            </span>
            <span style={s.hint}>{hint}</span>
          </span>
        ) : (
          <span style={s.hint}>{hint}</span>
        )}
        {/* 控制按钮的点击不能冒泡到画面层,否则被当成「点击继续」跳过一拍 */}
        <span onClick={(e) => e.stopPropagation()}>
          <Controls open={controlsOpen} onOpenChange={setControlsOpen} autoPlay={autoPlay} onToggleAuto={onToggleAuto} muted={muted} onToggleMute={onToggleMute} onGallery={onGallery} onCodex={onCodex} codexNew={codexNew} onSettings={onSettings} onExit={onExit} />
        </span>
      </div>
      {/* 字幕(旁白与对白) */}
      {cmd.type === "RENDER_BEAT" ? <Subtitle key={playId} cmd={cmd} line={lines.line} halted={halted} availableMs={availableMs} onShown={() => setRowsShown(rowsKey)} /> : null}
      {/* 选择卡:当前画面保持可见(视频停最后一帧),沉浸不黑屏 */}
      {cmd.type === "SHOW_CHOICES" ? <Choices cmd={cmd} onSelect={onSelectOption} /> : null}
      <span style={s.brand} lang={scriptLang(bundle.meta.title)}>· {bundle.meta.title} ·</span>
    </div>
  );
}
