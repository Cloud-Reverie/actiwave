"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  beatAnnouncements,
  beatNameCard,
  endingEchoes,
  checkpointFor,
  codexMatcher,
  codexNewIds,
  codexState,
  deserialize,
  emptyProgress,
  hasNewEndings,
  localizeBundle,
  offersDubbingChoice,
  mergeProgress,
  choiceBefore,
  forkVoyage,
  newGame,
  parkVoyage,
  resumeVoyage,
  peekRoute,
  normalizeCodexLabels,
  normalizeGallery,
  pickContentLang,
  recordProgress,
  serialize,
  transition,
  endingRecapIndex,
  type DubbingMode,
  type EngineCommand,
  type EngineEvent,
  type CodexAnnouncement,
  type EngineState,
  type PlayBundle,
  type PlayEntity,
  type PlayProgress,
  type StepResult,
} from "@actiwave/runtime-core";
import { galleryPanorama } from "@actiwave/theme";
import { endingsOf, exploration, resumeOf } from "./exploration";
import { GalleryScreen } from "./gallery";
import { createLocalStorageSaveStorage, type SaveStorage } from "./save";
import { LayoutContext, usePlayerLayout } from "./layout";
import { scriptLang, SYSTEM_STYLES, TrackingRules } from "./styles";
import { SkinContext, StylesContext, usePlayerSkinInfo, usePlayerStyles } from "./styles-context";
import { LocaleContext, stringsFor, withCodexLabels, type PlayerLocale } from "./i18n";
import { CodexScreen } from "./screens/codex";
import { CodexAnnouncer, CodexLiveContext, CodexPeek, type CodexLive, type IntroItem } from "./screens/codex-live";
import { EndScreen } from "./screens/end";
import { GameScreen } from "./screens/game";
import { IdentityScreen, identityOf } from "./screens/select";
import { PlayerKitContext, useAdoptedBundle, useResolvedKit } from "./screens/registry";
import { ExitConfirm, SettingsScreen } from "./screens/settings";
import { TitleScreen } from "./screens/title";
import { usePrefs } from "./prefs";
import { useBundleFont } from "./fonts";
import { telemetryOfStep, withContentLang, type PlayTelemetryEvent } from "./telemetry";
import { screenOfPhase, viewOf, type Screen, type View } from "./view";
import { RecapScreen } from "./screens/recap";
import { RouteScreen } from "./screens/route";
import { chapterExploration, chapterNewCodex, lineNumbered, recapQuoteViews } from "./recap";

/** 一局的编号（App 的自定义协议页不一定有 randomUUID） */
const newRunId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * 凌波播放器(ADR-028):标题画面(封面+菜单)→ 开局选角(多线)→ AVG 游戏画面 → 结束画面;
 * 剧情回廊(ADR-053)从标题菜单、结束画面、游戏内菜单进入,作品关闭回廊时三个入口都不显示。
 * 图鉴(ADR-063)从标题菜单与游戏内菜单进入,浮在当前画面上;发布包没有图鉴条目时两个入口都不显示。
 * 出场与收录(C2b):人物第一次在场亮出场卡、物品与词条出现时提示;字幕里的图鉴实体高亮,点开图鉴小卡并暂停。
 * 逻辑全部委托 runtime-core 纯函数状态机;本组件只做指令渲染 + 存档 port 调用 + 输入转发。
 * 各页面在 ./screens(每页一个版式注册表,主题挑版式);本文件只留状态与接线。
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
  /**
   * 界面语言(ADR-049);缺省 zh。作品提供了这种语言时内容也跟着换(ADR-074),没有时显示原文
   */
  locale?: PlayerLocale;
  /**
   * 草稿试玩的调试层(整改计划 3.1):拿到当前引擎状态,可以直接改变量跳测。
   * 只有创作端试玩页传入;已发布作品和导出 App 不传,行为不变。
   */
  debug?: (api: PlayerDebugApi) => ReactNode;
  /**
   * 打开就从这个状态玩起,不出标题画面(ADR-097 第三期「从这一章试玩」)。只看打开时的那一份;
   * 内容改过、回不到这里时照常从标题画面开始。宿主要另给一份存档 port,免得盖掉原来的存档
   */
  startAt?: EngineState;
  /**
   * 游玩埋点(ADR-062):开始游玩、进入分镜、做出选择(带停留时长)、到达结局、打开回廊。
   * 只有网页播放页传入;草稿试玩与导出 App 不传 = 不上报。回看一幕不记。
   */
  onTelemetry?: (event: PlayTelemetryEvent) => void;
  /**
   * 作品名换了语言时告诉宿主(ADR-074 第 5 期):打开时一次,之后玩家切语言再来一次。
   * 电脑端单作品 App 用它改窗口标题;其他宿主不传
   */
  onTitleChange?: (title: string) => void;
}

type VarValue = EngineState["vars"][string];

export interface PlayerDebugApi {
  state: EngineState | null;
  /** 改一个变量(复合键,同 EngineState.vars);停在选择卡、选路页时按新值重新判定能不能选 */
  setVar: (key: string, value: VarValue) => void;
  /** 当前界面语言与内容语言(ADR-074):作品没有界面语言那一层时内容是原文;旧包没有语言信息时 contentLang 为 undefined */
  locale: PlayerLocale;
  contentLang: string | undefined;
  /** 作品提供的内容语言(含原文);没有语言信息时为空 */
  languages: string[];
  /** 切界面语言(同设置页「语言」,内容跟着换;存档、进度不变) */
  setLocale: (locale: PlayerLocale) => void;
  /** 配音语言(ADR-074 第 4 期,同设置页);offersDubbing = 作品多语言而且有配音,设置页才有这一项 */
  dubbing: DubbingMode;
  offersDubbing: boolean;
  setDubbing: (dubbing: DubbingMode) => void;
}

/** 回看一幕:不存档、不记进度,离开这一幕即回到回廊并恢复暂离的游戏 */
interface Rewatch {
  shotId: string;
  paused: { state: EngineState | null; view: View | null };
}

export function ActiwavePlayer({ bundle: published, saveStorage, onExit, branding, locale, debug, startAt, onTelemetry, onTitleChange }: ActiwavePlayerProps) {
  // 先读入发布时的皮肤快照(必须在其他 hook 之前):之后所有地方都用改指向冻结纹样包的 bundle
  const { bundle: adopted, kit: frozenKit } = useAdoptedBundle(published);
  // 玩家偏好(A8):音量、静音、界面语言;语言没设时跟随宿主传入的 locale
  const [prefs, updatePrefs] = usePrefs();
  const activeLocale: PlayerLocale = prefs.locale ?? locale ?? "zh";
  // 作品内容的语言(ADR-074):作品提供界面语言就换上那一层,否则原文;引擎拿到的就是当前语言的包
  const contentLang = pickContentLang(adopted.languages, activeLocale);
  // 配音语言(第 4 期):跟随语言时盖上这种语言的配音层,原声时只换文字;看原文时两档一样,设置页不给这一项
  const dubbing: DubbingMode = prefs.dubbing ?? "follow";
  const offersDubbing = useMemo(() => offersDubbingChoice(adopted), [adopted]);
  const bundle = useMemo(() => localizeBundle(adopted, contentLang, dubbing), [adopted, contentLang, dubbing]);
  // 作品的图鉴自定义名称盖在界面文案上（C3），没填时用当前语言的默认名
  const t = useMemo(() => withCodexLabels(stringsFor(activeLocale), normalizeCodexLabels(bundle.codexLabels)), [activeLocale, bundle.codexLabels]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** 图鉴浮层;focus 为打开时定位的条目 */
  const [codexOpen, setCodexOpen] = useState<{ focus?: string } | null>(null);
  /** 游戏中点关闭：先确认（B1） */
  const [exitAsk, setExitAsk] = useState(false);
  const cancelExit = useCallback(() => setExitAsk(false), []);
  // 草稿存档按原文标题存:换语言不换存档
  const storage = useMemo(
    () => saveStorage ?? createLocalStorageSaveStorage(adopted.meta.title, "draft"),
    [saveStorage, adopted.meta.title],
  );
  const [opening] = useState(() => (startAt ? deserialize(serialize({ ...startAt, run: newRunId() }), bundle) : null));
  const [screen, setScreen] = useState<Screen>(opening ? screenOfPhase(opening.state.phase) : "title");
  const [state, setState] = useState<EngineState | null>(opening?.state ?? null);
  const [view, setView] = useState<View | null>(opening ? viewOf(opening.commands) : null);
  const [hasSave, setHasSave] = useState(false);
  /** 存档停在哪（主菜单「上次停在」）：读到的存档或最近一次落盘的状态 */
  const [savedAt, setSavedAt] = useState<EngineState | null>(null);
  const muted = prefs.muted;
  const [autoPlay, setAutoPlay] = useState(true);
  const [banner, setBanner] = useState<string | null>(null);
  // 手机竖屏时整个画面不挂载，横过来才有这个元素：放进状态里，挂上时重新起播、重设音量
  const [audioEl, setAudioEl] = useState<HTMLAudioElement | null>(null);
  const galleryOn = normalizeGallery(bundle.gallery).enabled;
  const [progress, setProgress] = useState<PlayProgress>(emptyProgress);
  const progressRef = useRef<PlayProgress>(progress);
  const [rewatch, setRewatch] = useState<Rewatch | null>(null);
  /** 本局最近一次做选择的幕（结局页「从关键选择重来」） */
  const lastChoiceShot = useRef<string | null>(null);
  /** 从哪个画面进的回廊(返回时回到那里) */
  const galleryFrom = useRef<Screen>("title");
  // 埋点(ADR-062):宿主回调放进 ref,换回调不重建下面的 callback;选择卡、选路页出现的时刻用来算停留时长
  const telemetryRef = useRef(onTelemetry);
  telemetryRef.current = onTelemetry;
  // 事件记下当时显示的内容语言(ADR-074 第 5 期);只有原文的作品不带
  const telemetryLang = useRef<string | undefined>(undefined);
  telemetryLang.current = adopted.languages ? contentLang : undefined;
  const choicesShownAt = useRef<number | null>(null);
  const emit = useCallback((events: PlayTelemetryEvent[]) => {
    for (const e of withContentLang(events, telemetryLang.current)) telemetryRef.current?.(e);
  }, []);
  const titleRef = useRef(onTitleChange);
  titleRef.current = onTitleChange;
  const shownTitle = bundle.meta.title;
  useEffect(() => titleRef.current?.(shownTitle), [shownTitle]);
  /** 记一次引擎步骤;withShots=false 时只更新选择卡计时(读档、回放点续玩不算重新进入分镜) */
  const track = useCallback(
    (event: EngineEvent | null, commands: EngineCommand[], withShots = true) => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const dwell = (event?.type === "SELECT_OPTION" || event?.type === "SELECT_CHAPTER") && choicesShownAt.current !== null ? now - choicesShownAt.current : undefined;
      if (withShots) emit(telemetryOfStep(event, commands, dwell));
      choicesShownAt.current = commands.some((c) => c.type === "SHOW_CHOICES" || c.type === "SHOW_ROUTE") ? now : null;
    },
    [emit],
  );

  useEffect(() => {
    void Promise.resolve(storage.load()).then((s) => {
      setHasSave(Boolean(s));
      setSavedAt(s ?? null);
    });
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

  const commitProgress = useCallback(
    (next: PlayProgress) => {
      if (next === progressRef.current) return;
      progressRef.current = next;
      setProgress(next);
      void Promise.resolve(storage.saveProgress?.(next)).catch(() => undefined);
    },
    [storage],
  );
  const record = useCallback(
    (before: EngineState | null, event: EngineEvent, after: EngineState) => commitProgress(recordProgress(progressRef.current, before, event, after, bundle)),
    [bundle, commitProgress],
  );

  const apply = useCallback(
    (next: { state: EngineState; commands: EngineCommand[] }) => {
      setState(next.state);
      setView(viewOf(next.commands));
      // 选角未完成=游戏未开始,不落盘:避免「选角画面退出→加载存档→又要选人物」,
      // 也避免误点「开始游戏」把已有真进度覆盖成选角状态
      if (next.state.phase !== "select_storyline") {
        void Promise.resolve(storage.save(serialize(next.state))).then(() => {
          setHasSave(true);
          setSavedAt(next.state);
        });
      }
    },
    [storage],
  );

  // 从指定的状态打开(startAt):画面开头就画好了,这里补上存档与进度
  useEffect(() => {
    if (!opening) return;
    apply(opening);
    record(null, { type: "START" }, opening.state);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在打开时
  }, []);

  /** 玩着的一局（有章节路线的作品分局，ADR-097）：暂离在 state 里，回看时在回看之前的状态里，从主菜单进来时在存档里 */
  const playing = (rewatch ? rewatch.paused.state : state) ?? savedAt;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  /** 换去另一局之前，先记下现在这一局停在哪 */
  const park = useCallback(() => {
    const cur = progressRef.current;
    const voyages = parkVoyage(cur.voyages, playingRef.current);
    if (voyages !== cur.voyages) commitProgress({ ...cur, voyages });
  }, [commitProgress]);
  const newRun = useCallback(() => (bundle.storylines.some((l) => l.route) ? newRunId() : undefined), [bundle]);

  const start = useCallback(() => {
    lastChoiceShot.current = null;
    park();
    const next = newGame(bundle, newRun());
    apply(next);
    record(null, { type: "START" }, next.state);
    emit([{ type: "start", key: "new" }]);
    track(null, next.commands);
    setRewatch(null);
    setScreen("game");
  }, [apply, bundle, emit, newRun, park, record, track]);

  const load = useCallback(async () => {
    const save = await Promise.resolve(storage.load());
    const restored = save ? deserialize(save, bundle) : null;
    if (!restored) {
      setBanner(t.saveUnreadable);
      setHasSave(false);
      return;
    }
    apply(restored);
    emit([{ type: "start", key: "resume" }]);
    track(null, restored.commands, false);
    setScreen(screenOfPhase(restored.state.phase));
  }, [apply, bundle, emit, storage, track]);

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
        // 回看:离开这一幕(走到结局、跨章出结算、到选路页)即结束
        if (screenOfPhase(next.state.phase) !== "game" || next.state.position?.shot !== rewatch.shotId) endRewatch();
        else {
          setState(next.state);
          setView(viewOf(next.commands));
        }
        return;
      }
      apply(next);
      record(state, event, next.state);
      track(event, next.commands);
      if (event.type === "SELECT_OPTION" && state.position) lastChoiceShot.current = state.position.shot;
      // 结局、结算页、选路页是单独的画面;从结算页「下一章」、选路页挑好一章回到游戏
      if (next.state.phase !== state.phase) setScreen(screenOfPhase(next.state.phase));
    },
    [apply, bundle, endRewatch, record, rewatch, state, track],
  );

  const setVar = useCallback(
    (key: string, value: VarValue) => {
      if (!state || rewatch) return;
      const next: EngineState = { ...state, vars: { ...state.vars, [key]: value } };
      // 选择卡、选路页按新值重新判定能不能选
      if (next.phase === "choices" || next.phase === "route") {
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

  // 游戏中换了语言或配音语言(设置里切换):按新的包重画当前画面,进度不动
  const drawnAs = `${contentLang ?? ""}|${dubbing}`;
  const drawnLang = useRef(drawnAs);
  useEffect(() => {
    if (drawnLang.current === drawnAs) return;
    drawnLang.current = drawnAs;
    if (!state) return;
    const redrawn = deserialize(serialize(state), bundle);
    if (redrawn) setView(viewOf(redrawn.commands));
  }, [bundle, drawnAs, state]);

  const leaveGallery = useCallback(() => setScreen(galleryFrom.current === "gallery" ? "title" : galleryFrom.current), []);
  const openGallery = useCallback(() => {
    galleryFrom.current = screen === "gallery" ? galleryFrom.current : screen;
    if (screen !== "gallery") emit([{ type: "gallery" }]);
    setScreen("gallery");
    // 打开过回廊：之前达成的结局不再算「新内容」
    const cur = progressRef.current;
    if (hasNewEndings(cur)) commitProgress({ ...cur, galleryOpenedAt: new Date().toISOString() });
  }, [commitProgress, emit, screen]);

  // 图鉴(ADR-063):收录由看过的拍推出;点开看过的条目记进进度,消「新内容」角标。
  // 正在播的这一拍也算看过(玩家正看着它):点开小卡再进图鉴时,这一拍提到的条目已收录
  /** 身份题卡(C6):选角后亮出主角,领取前不开始第一拍(这期间不算在播) */
  const [identity, setIdentity] = useState<{ entity: PlayEntity; portraitUrl?: string } | null>(null);
  /** 画面上正在播的拍(回看也算):人名题卡每次播到都亮,回看也不例外 */
  const shownBeat = screen === "game" && !identity && view?.kind === "beat" ? `${view.cmd.shot}#${view.cmd.beatIndex}` : null;
  /** 算进游玩的拍:回看不记看过、不收录、不出自动出场卡与提示 */
  const playingBeat = rewatch ? null : shownBeat;
  const pickStoryline = useCallback(
    (storylineId: string) => {
      const cand = bundle.selection?.candidates.find((c) => c.storylineId === storylineId);
      const entity = identityOf(bundle.codex.find((e) => e.id === cand?.character));
      send({ type: "SELECT_STORYLINE", storylineId });
      if (entity && !rewatch) setIdentity({ entity, ...(cand?.portraitUrl ? { portraitUrl: cand.portraitUrl } : {}) });
    },
    [bundle, rewatch, send],
  );
  const codex = useMemo(
    () => codexState(bundle, playingBeat && !progress.seenBeats.includes(playingBeat) ? { seenBeats: [...progress.seenBeats, playingBeat] } : progress),
    [bundle, progress, playingBeat],
  );
  const codexFresh = useMemo(() => codexNewIds(codex, progress), [codex, progress]);
  const codexOn = codex.entries.length > 0;
  const openCodex = useCallback(
    (focus?: string) => {
      emit([{ type: "codex" }]);
      setCodexOpen({ focus });
    },
    [emit],
  );
  const closeCodex = useCallback(() => setCodexOpen(null), []);

  // 出场与收录(C2b):换拍时算这一拍第一次出现的条目(之前已收录的不算),排进出场卡与提示两条队列
  const codexMatch = useMemo(() => codexMatcher(bundle.codex), [bundle.codex]);
  const [peek, setPeek] = useState<string | null>(null);
  const codexLive = useMemo<CodexLive | null>(() => (codexOn ? { match: codexMatch, open: setPeek } : null), [codexOn, codexMatch]);
  const [intros, setIntros] = useState<IntroItem[]>([]);
  const [toasts, setToasts] = useState<CodexAnnouncement[]>([]);
  /** 本次打开播放器已提示过的条目:读档、回放点续玩时不重复亮 */
  const announced = useRef<Set<string>>(new Set());
  const introSeq = useRef(0);
  useEffect(() => {
    if (!shownBeat || view?.kind !== "beat") return;
    // 人名题卡(C6):作者在这一拍点名的人物,每次播到都亮(回看也亮;不受图鉴开关与「已提示过」限制),顶替它的自动出场卡
    const nameCard = beatNameCard(bundle, view.cmd.shot, view.cmd.beatIndex);
    const named = nameCard?.entity;
    const before = codexOn && playingBeat ? codexState(bundle, progressRef.current).collected : null;
    const fresh = before
      ? beatAnnouncements(bundle, view.cmd.shot, view.cmd.beatIndex, before, codexMatch).filter((a) => !announced.current.has(a.entity.id) && a.entity.id !== named?.id)
      : [];
    if (!named && fresh.length === 0) return;
    if (named) announced.current.add(named.id);
    for (const a of fresh) announced.current.add(a.entity.id);
    const item = (entity: PlayEntity, title?: string): IntroItem => ({ key: `${++introSeq.current}`, entity, ...(title ? { title } : {}) });
    setIntros((q) => [...q, ...(named ? [item(named, nameCard?.title)] : []), ...fresh.filter((a) => a.kind === "intro").map((a) => item(a.entity))]);
    setToasts((q) => [...q, ...fresh.filter((a) => a.kind !== "intro")]);
  }, [shownBeat]); // eslint-disable-line react-hooks/exhaustive-deps -- 换拍才算
  // 离开游戏画面:清掉还没播完的出场卡与提示,关掉小卡与身份题卡
  useEffect(() => {
    if (screen === "game") return;
    setIntros([]);
    setToasts([]);
    setPeek(null);
    setIdentity(null);
  }, [screen]);
  const shiftIntro = useCallback(() => setIntros((q) => q.slice(1)), []);
  const shiftToast = useCallback(() => setToasts((q) => q.slice(1)), []);
  const closePeek = useCallback(() => setPeek(null), []);
  const peekEntity = peek ? bundle.codex.find((e) => e.id === peek) : undefined;
  const markCodexViewed = useCallback(
    (id: string) => {
      const cur = progressRef.current;
      if (cur.codexViewed?.includes(id)) return;
      commitProgress({ ...cur, codexViewed: [...(cur.codexViewed ?? []), id] });
    },
    [commitProgress],
  );

  /** 回廊「继续游戏」:游戏中暂离则回到游戏,否则读存档,没有存档就开始新游戏 */
  const continueFromGallery = useCallback(() => {
    if (state && view && state.phase !== "ended" && state.phase !== "select_storyline") setScreen(screenOfPhase(state.phase));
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

  /** 从早先的一个状态接着玩：覆盖自动存档，已体验记录与结局保留在进度里；有章节路线的线另开一局，原来那一局留着 */
  const replay = useCallback(
    (step: StepResult) => {
      park();
      const run = newRun();
      const cur = progressRef.current;
      const { voyages, state: from } = run ? forkVoyage(cur.voyages, step.state, run, bundle) : { voyages: cur.voyages, state: step.state };
      if (voyages !== cur.voyages) commitProgress({ ...cur, voyages });
      setRewatch(null);
      apply({ state: from, commands: step.commands });
      emit([{ type: "start", key: "replay" }]);
      track(null, step.commands, false);
      setScreen(screenOfPhase(from.phase));
    },
    [apply, bundle, commitProgress, emit, newRun, park, track],
  );

  const replayFrom = useCallback(
    (shotId: string) => {
      const restored = fromCheckpoint(shotId);
      if (restored) replay(restored);
    },
    [fromCheckpoint, replay],
  );

  /** 回廊「从这次选路重来」：回到那一局当时的选路页，另开一局 */
  const pickAgain = useCallback(
    (run: string, chapter: string) => {
      const voyage = progressRef.current.voyages?.find((v) => v.run === run);
      const step = voyage ? choiceBefore(voyage, chapter, bundle) : null;
      if (!step) return setBanner(t.replayUnavailable);
      lastChoiceShot.current = null;
      replay(step);
    },
    [bundle, replay, t],
  );

  /** 回廊「接着玩这一局」：换回停在半路的另一局 */
  const resumeRun = useCallback(
    (run: string) => {
      const voyage = progressRef.current.voyages?.find((v) => v.run === run);
      const step = voyage ? resumeVoyage(voyage, bundle) : null;
      if (!step) return setBanner(t.replayUnavailable);
      lastChoiceShot.current = null;
      park();
      setRewatch(null);
      apply(step);
      emit([{ type: "start", key: "resume" }]);
      track(null, step.commands, false);
      setScreen(screenOfPhase(step.state.phase));
    },
    [apply, bundle, emit, park, t, track],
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
  // 离开游戏(标题、剧情回廊)时换成标题画面的配乐(ADR-102),作品没设就停。同一曲目跨镜、跨页不重新起播。静音由 muted 控制。
  const titleMusic = bundle.meta.titleMusicUrl ?? null;
  const beatBgm = view?.kind === "beat" ? (view.cmd.bgmUrl ?? null) : undefined;
  const [bgmUrl, setBgmUrl] = useState<string | null>(null);
  useEffect(() => {
    if (screen === "title" || screen === "gallery") setBgmUrl(titleMusic);
    else if (screen === "game" && beatBgm !== undefined) setBgmUrl(beatBgm);
  }, [screen, beatBgm, titleMusic]);
  useEffect(() => {
    const el = audioEl;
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
      el.play().catch(() => undefined); // 自动播放策略拦截时等下面的第一次点击
    }
    // 网页上没有手势不让出声:标题画面的配乐等玩家第一次点击或按键再放(导出的 App 里直接就响)
    const retry = () => {
      if (el.paused && el.dataset.url && document.visibilityState !== "hidden") el.play().catch(() => undefined);
    };
    window.addEventListener("pointerup", retry);
    window.addEventListener("keydown", retry);
    return () => {
      window.removeEventListener("pointerup", retry);
      window.removeEventListener("keydown", retry);
    };
  }, [audioEl, bgmUrl]);
  // 手机切到后台、网页切走时,标题画面的配乐停下,回来接着放
  useEffect(() => {
    const el = audioEl;
    if (!el || !titleMusic || bgmUrl !== titleMusic) return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") el.pause();
      else el.play().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [audioEl, bgmUrl, titleMusic]);

  useEffect(() => {
    if (audioEl) audioEl.muted = muted;
  }, [audioEl, muted]);
  // 配音时压低 BGM(ADR-058 ducking):语音播放期间降到 25%,结束恢复
  const [voiceActive, setVoiceActive] = useState(false);
  useEffect(() => {
    // 压低比例相对玩家设的音乐音量
    if (audioEl) audioEl.volume = prefs.bgmVolume * (voiceActive ? 0.25 : 1);
  }, [audioEl, voiceActive, prefs.bgmVolume]);

  /** 手机返回键（ADR-099）：上面没有浮层要关时，这一页该退到哪 */
  const goBack = useRef<() => void>(() => undefined);
  goBack.current = () => {
    if (settingsOpen) setSettingsOpen(false);
    else if (screen === "title") onExit?.();
    else if (screen === "gallery") leaveGallery();
    else if (rewatch) endRewatch();
    else if (screen === "game" && onExit) setExitAsk(true);
    else setScreen("title");
  };
  // Esc 打开 / 关闭设置(A8);返回键先当一次 Esc 发出去,让最上面的浮层自己关(它们截住 Esc),没人截住才轮到 goBack
  useEffect(() => {
    let back = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "GoBack") {
        e.preventDefault();
        back = true;
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        back = false;
        return;
      }
      if (e.key !== "Escape") return;
      e.preventDefault();
      if (back) goBack.current();
      else setSettingsOpen((o) => !o);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const restart = useCallback(() => {
    // 只清自动存档;剧情回廊的进度保留
    void Promise.resolve(storage.clear()).then(() => {
      setHasSave(false);
      setSavedAt(null);
    });
    setState(null);
    setView(null);
    setScreen("title");
  }, [storage]);

  const layout = usePlayerLayout();
  const webFont = useBundleFont(bundle.fonts);
  const s = usePlayerStyles(bundle.theme, layout.compact, webFont);
  const kit = useResolvedKit(bundle.theme, frozenKit);
  const skinInfo = usePlayerSkinInfo(bundle.theme, webFont, bundle.skin);
  const explored = useMemo(() => exploration(progress, bundle), [progress, bundle]);
  const endingItems = useMemo(() => endingsOf(bundle, progress), [bundle, progress]);
  /** 当前结局作者标的关键选择所在分镜（ADR-063） */
  const keyChoice = view?.kind === "end" ? bundle.shots[view.cmd.endingShot]?.ending?.hintShot : undefined;
  const brand = branding ? <div style={bundle.theme?.mode === "light" ? SYSTEM_STYLES.brandingPlate : undefined}>{branding}</div> : null;
  /** 结算页的数据（ADR-064 E5）；结局之后的标题上方写本局结局（作品只有一个结局时不带序号） */
  const recapCmd = view?.kind === "recap" ? view.cmd : null;
  const endingShot = state?.endingShot;
  const storylineId = state?.storylineId;
  const recapData = useMemo(() => {
    if (!recapCmd) return null;
    const numbered = lineNumbered(bundle.storylines.find((l) => l.id === storylineId));
    const at = endingShot ? endingItems.findIndex((e) => e.shot === endingShot) : -1;
    return {
      quotes: recapQuoteViews(bundle, recapCmd.quotes),
      exploration: chapterExploration(bundle, progress, storylineId, recapCmd.chapter),
      newCodex: chapterNewCodex(bundle, progress, recapCmd.index, !numbered),
      numbered,
      ending:
        recapCmd.after === "ending" && endingShot
          ? { title: bundle.shots[endingShot]?.title ?? t.endingFallback, ...(endingItems.length > 1 && at >= 0 ? { no: at + 1 } : {}) }
          : undefined,
    };
  }, [recapCmd, bundle, progress, storylineId, endingShot, endingItems, t]);

  /** 选路页上能去的各章第一拍：玩家在挑的时候先载好 */
  const routeAhead = useMemo(() => (state?.phase === "route" ? peekRoute(state, bundle) : undefined), [state, bundle]);

  /** 选路页的背景：这条线的画卷背景，没设时用纹样包全景 */
  const routeBackdrop = useMemo(
    () => (view?.kind === "route" ? galleryPanorama(bundle.storylines.find((l) => l.id === view.cmd.storylineId)?.backdrop, bundle.skin, false) : undefined),
    [bundle, view],
  );

  const gallery = (portrait: boolean) => (
    <GalleryScreen
      bundle={bundle}
      progress={progress}
      styles={s}
      // 停在选路页：上一章已经走完，不标「你在这里」，回廊开在路线图
      current={state ? { storylineId: state.storylineId, shotId: state.phase === "route" ? undefined : (state.position?.shot ?? state.endingShot), run: state.run } : playing?.run ? { run: playing.run } : undefined}
      canContinue={Boolean((state && state.phase !== "ended" && state.phase !== "select_storyline") || hasSave)}
      portrait={portrait}
      onBack={leaveGallery}
      onContinue={continueFromGallery}
      onRewatch={rewatchShot}
      onReplay={replayFrom}
      onPickAgain={pickAgain}
      onResumeRun={resumeRun}
      voiceVolume={prefs.voiceVolume}
      muted={muted}
      onVoiceActive={setVoiceActive}
    />
  );

  // 手机竖屏:App 内由系统锁横屏;网页上提示横过来,游戏画面不挂载(计时与视频随之停止,状态保留)
  // 系统层(规格 §2):不随主题。剧情回廊竖屏可用(规格 §8.5)
  if (layout.portraitPhone) {
    if (galleryOn && screen === "gallery") {
      return (
        <LocaleContext.Provider value={t}>
        <LayoutContext.Provider value={layout}>
        <StylesContext.Provider value={s}>
        <PlayerKitContext.Provider value={kit}>
        <SkinContext.Provider value={skinInfo}>
          <div style={s.root} data-aw-root="" lang={t.lang}>
            <TrackingRules />
            {gallery(true)}
          </div>
        </SkinContext.Provider>
        </PlayerKitContext.Provider>
        </StylesContext.Provider>
        </LayoutContext.Provider>
        </LocaleContext.Provider>
      );
    }
    return (
      <div style={SYSTEM_STYLES.rotate} data-aw-root="" lang={t.lang}>
        <TrackingRules />
        <div style={SYSTEM_STYLES.rotateIcon}>⤾</div>
        <p style={SYSTEM_STYLES.rotateText}>{t.rotate}</p>
        <p style={SYSTEM_STYLES.rotateHint} lang={scriptLang(bundle.meta.title)}>{bundle.meta.title}</p>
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
    <PlayerKitContext.Provider value={kit}>
    <SkinContext.Provider value={skinInfo}>
    <div style={s.root} data-aw-root="" lang={t.lang}>
      <TrackingRules />
      {brand && screen !== "title" && screen !== "game" && screen !== "gallery" && screen !== "route" ? <div style={SYSTEM_STYLES.branding}>{brand}</div> : null}
      {/* 常驻挂载:按 bgmUrl 换源或停,避免选择卡等非拍视图卸载元素导致断曲、回来从头播 */}
      <audio ref={setAudioEl} loop autoPlay playsInline />
      {screen === "title" ? (
        <TitleScreen
          meta={bundle.meta}
          hasSave={hasSave}
          onStart={start}
          onLoad={() => void load()}
          onGallery={galleryOn ? openGallery : undefined}
          onExit={onExit}
          exploration={explored}
          storylineCount={bundle.storylines.length}
          resume={hasSave ? resumeOf(savedAt, bundle) : null}
          hasNew={galleryOn && hasNewEndings(progress)}
          onSettings={() => setSettingsOpen(true)}
          onCodex={codexOn ? () => openCodex() : undefined}
          codexCount={codexOn ? { collected: codex.collected.size, total: codex.entries.length } : undefined}
          codexNew={codexFresh.size > 0}
          branding={brand}
        />
      ) : null}
      {screen === "gallery" && galleryOn ? gallery(false) : null}
      {screen === "game" && view && view.kind !== "recap" && view.kind !== "route" && !identity ? (
        <CodexLiveContext.Provider value={codexLive}>
        <GameScreen
          view={view}
          bundle={bundle}
          engineState={state}
          seenBeats={progress.seenBeats}
          muted={muted}
          autoPlay={autoPlay}
          onToggleAuto={() => setAutoPlay((a) => !a)}
          onToggleMute={() => updatePrefs({ muted: !muted })}
          suspended={settingsOpen || exitAsk || Boolean(codexOpen) || Boolean(peekEntity)}
          voiceVolume={prefs.voiceVolume}
          onSettings={() => setSettingsOpen(true)}
          onExit={rewatch ? endRewatch : onExit ? () => setExitAsk(true) : undefined}
          onGallery={galleryOn && !rewatch ? openGallery : undefined}
          onCodex={codexOn && !rewatch ? () => openCodex() : undefined}
          codexNew={codexFresh.size > 0}
          onAdvance={() => send({ type: "ADVANCE" })}
          onVoiceActive={setVoiceActive}
          onSelectOption={(optionId) => send({ type: "SELECT_OPTION", optionId })}
          onPickStoryline={pickStoryline}
        />
        </CodexLiveContext.Provider>
      ) : null}
      {screen === "game" && identity ? (
        <IdentityScreen
          entity={identity.entity}
          portraitUrl={identity.portraitUrl}
          onClaim={() => {
            // 刚认领的主角不再亮出场卡
            announced.current.add(identity.entity.id);
            setIdentity(null);
          }}
        />
      ) : null}
      {screen === "game" && (intros.length > 0 || toasts.length > 0) ? (
        <CodexAnnouncer intros={intros} toasts={toasts} halted={settingsOpen || exitAsk || Boolean(codexOpen) || Boolean(peekEntity)} onIntroDone={shiftIntro} onToastDone={shiftToast} />
      ) : null}
      {screen === "game" && peekEntity ? (
        <CodexPeek
          entity={peekEntity}
          onClose={closePeek}
          onOpenCodex={() => {
            setPeek(null);
            openCodex(peekEntity.id);
          }}
        />
      ) : null}
      {screen === "ended" && view?.kind === "end" ? (
        <EndScreen
          cmd={view.cmd}
          onRestart={restart}
          onGallery={galleryOn ? openGallery : undefined}
          onExit={() => setScreen("title")}
          endings={endingItems}
          summary={bundle.shots[view.cmd.endingShot]?.summary}
          hint={bundle.shots[view.cmd.endingShot]?.ending?.hint}
          tone={bundle.shots[view.cmd.endingShot]?.ending?.tone}
          onKeyChoice={keyChoice && checkpointFor(progress, bundle, keyChoice) ? () => replayFrom(keyChoice) : undefined}
          onReplayChoice={lastChoiceShot.current && checkpointFor(progress, bundle, lastChoiceShot.current) ? () => replayFrom(lastChoiceShot.current!) : undefined}
          echoes={endingEchoes(bundle, view.cmd.endingShot)}
          voiceVolume={prefs.voiceVolume}
          muted={muted}
          onVoiceActive={setVoiceActive}
          onContinue={state && endingRecapIndex(state, bundle) >= 0 ? () => send({ type: "CONTINUE" }) : undefined}
        />
      ) : null}
      {screen === "recap" && recapCmd && recapData ? (
        <RecapScreen
          cmd={recapCmd}
          {...recapData}
          onNext={() => send({ type: "CONTINUE" })}
          onRestart={restart}
          onGallery={galleryOn ? openGallery : undefined}
          onMenu={() => setScreen("title")}
          voiceVolume={prefs.voiceVolume}
          muted={muted}
          onVoiceActive={setVoiceActive}
        />
      ) : null}
      {screen === "route" && view?.kind === "route" ? (
        <RouteScreen
          cmd={view.cmd}
          onPick={(chapter) => send({ type: "SELECT_CHAPTER", chapter })}
          onGallery={galleryOn ? openGallery : undefined}
          onSettings={() => setSettingsOpen(true)}
          onMenu={() => setScreen("title")}
          preload={routeAhead}
          backdropUrl={routeBackdrop}
          suspended={settingsOpen}
        />
      ) : null}
      {exitAsk && onExit ? (
        <ExitConfirm
          onCancel={cancelExit}
          onConfirm={() => {
            setExitAsk(false);
            onExit();
          }}
        />
      ) : null}
      {codexOpen && codexOn ? (
        <CodexScreen state={codex} fresh={codexFresh} spoiler={normalizeGallery(bundle.gallery).spoiler} focus={codexOpen.focus} onView={markCodexViewed} onClose={closeCodex} />
      ) : null}
      {settingsOpen ? <SettingsScreen prefs={prefs} locale={activeLocale} offerDubbing={offersDubbing && contentLang !== adopted.languages?.source} onChange={updatePrefs} onClose={() => setSettingsOpen(false)} /> : null}
      {debug
        ? debug({
            state,
            setVar,
            locale: activeLocale,
            contentLang,
            languages: adopted.languages ? [...new Set([adopted.languages.source, ...adopted.languages.available])] : [],
            setLocale: (next) => updatePrefs({ locale: next }),
            dubbing,
            offersDubbing,
            setDubbing: (next) => updatePrefs({ dubbing: next }),
          })
        : null}
      {banner ? (
        <div style={SYSTEM_STYLES.banner} onClick={() => setBanner(null)}>
          {banner}
        </div>
      ) : null}
    </div>
    </SkinContext.Provider>
    </PlayerKitContext.Provider>
    </StylesContext.Provider>
    </LayoutContext.Provider>
    </LocaleContext.Provider>
  );
}
