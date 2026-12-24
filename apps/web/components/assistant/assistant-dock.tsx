"use client";

/**
 * 小秘书面板(ADR-086,设计稿「AI 小秘书界面设计稿」):在作品里从右侧展开,桌面挤开内容,折叠屏盖在内容上,手机是底部抽屉。
 * 读作品、回答,流式显示正文和读取进度;随时可停;被打断、出错、到了上限可以接着跑。
 * 第一期(ADR-087)起能改稿:改动出卡片(待应用 / 冲突 / 已应用 / 撤销),拿不准时出提问卡片。
 * 不在作品里时(我的作品、任务队列、Wiki 等,ADR-094)只回答平台怎么用:没有备忘、改动卡片,对话单独一份。
 * 面板收起时组件仍挂着(只是不显示):正在跑的一轮照样接收事件,顶栏入口显示转圈或小圆点。
 */
import { ApiError, api } from "@actiwave/api/client";
import {
  type AssistantActionState,
  type AssistantChangeset,
  type AssistantMode,
  type AssistantRun,
  type AssistantThreadDetail,
  type PersonaView,
} from "@actiwave/api";
import {
  assistantThreadKey,
  assistantThreadsRoot,
  useAssistantCreateThread,
  useAssistantMemo,
  useAssistantPatchPrefs,
  useAssistantPatchThread,
  useAssistantPutMemo,
  useAssistantStatus,
  useSampleWork,
  useAssistantThread,
  useAssistantThreads,
  useCreatorProject,
} from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { assistantDock, isDockShortcut, useAssistantDock } from "@/lib/assistant-dock";
import { panelRect } from "@/lib/assistant-float";
import { useFocusView, type FocusView } from "@/lib/assistant-focus";
import {
  actionCardsOf,
  actionStateOf,
  applyEvent,
  askOf,
  cardsByTurn,
  elapsed,
  compactedTurns,
  groupTurns,
  isActive,
  latestActionCalls,
  memoLines,
  mergeChangesets,
  mergeMessages,
  replyTexts,
  splitSources,
  startLive,
  toolRows,
  type LiveRun,
  type Turn,
} from "@/lib/assistant-view";
import { LOCAL_TEXT_MODEL_KEY } from "@/lib/codex-link";
import { points } from "@/lib/usage-format";
import { ActionCard, ChangesetCard, QuestionCard } from "./assistant-cards";
import { AssistantBubble, useFloatViewport, useIsPhone } from "./assistant-float";
import { HistoryView, MemoView, PersonaAvatar, PersonaMenu, RichText, SettingsMenu, SourceCards, Spinner, ToolList, useDismiss } from "./assistant-parts";
import { effectiveRoute, LocalFailCard, localFailure, RouteChip, RouteMenu, type AssistantCodex, type ModelRoute } from "./assistant-route";

const threadStoreKey = (projectId: string | null) => `actiwave.assistant.thread:${projectId ?? "outside"}`;
const readThread = (projectId: string | null) => {
  try {
    return localStorage.getItem(threadStoreKey(projectId));
  } catch {
    return null;
  }
};
const writeThread = (projectId: string | null, id: string | null) => {
  try {
    if (id) localStorage.setItem(threadStoreKey(projectId), id);
    else localStorage.removeItem(threadStoreKey(projectId));
  } catch {
    // 记不住就下次从空白开始
  }
};

/** 网址上的 ?assistant=<对话 id>:读一次就去掉(不留在浏览记录里,刷新也不会再跳) */
function takeLinkedThread(): string | null {
  try {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("assistant");
    if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    url.searchParams.delete("assistant");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    return id;
  } catch {
    return null;
  }
}

/** 不在作品里时的开场问题;平台放了示例作品才问示例 */
const outsideSuggestions = (sample: boolean) => [
  "第一部作品从哪里开始？",
  "做完一部作品大概要花多少点？",
  ...(sample ? ["示例作品可以随便改吗？"] : []),
  "写好的故事能导入进来吗？",
  ...(sample ? [] : ["怎么让玩家玩到我的作品？"]),
];
const SUGGESTIONS = ["这部作品有几个结局，分别怎么到达？", "帮我看看有没有走不到的分镜", "把主角的台词改得更口语一点", "用三句话概括这部作品"];

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "操作失败，请重试。");

/**
 * 页面上的小秘书;projectId 为 null = 不在作品里。没开放(总开关关、没配模型)时什么都不显示。
 * 图标在顶栏时面板占右侧一列;图标浮在页面上时面板在图标旁边展开,盖在页面上(手机两种都是底部抽屉)。
 */
export function AssistantHost({ projectId }: { projectId: string | null }) {
  const status = useAssistantStatus();
  const enabled = !!status.data?.enabled;
  const dock = useAssistantDock();
  const floating = dock.placement !== "header";
  const shown = enabled && dock.open && !floating;
  const phone = useIsPhone();

  useEffect(() => {
    assistantDock.setShown(shown);
  }, [shown]);
  useEffect(() => {
    assistantDock.setHosted(enabled);
    return () => assistantDock.setHosted(false);
  }, [enabled]);
  // 打开面板时重新看一眼状态:「我的 Codex」标记要知道电脑现在连没连上
  const refetchStatus = status.refetch;
  useEffect(() => {
    if (enabled && dock.open) void refetchStatus();
  }, [enabled, dock.open, refetchStatus]);
  useEffect(() => () => assistantDock.setShown(false), []);
  useEffect(() => {
    if (!enabled) return;
    const key = (e: KeyboardEvent) => {
      if (!isDockShortcut(e)) return;
      e.preventDefault();
      assistantDock.toggle();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [enabled]);

  if (!enabled || !status.data) return null;
  return (
    <>
      <AssistantPanel
        key={projectId ?? "outside"}
        projectId={projectId}
        open={dock.open}
        persona={status.data.persona}
        mode={status.data.mode}
        codex={status.data.codex ?? null}
        onCodexStale={() => void refetchStatus()}
        floating={floating}
      />
      {/* 手机上抽屉拉起来时把图标藏起来,免得浮在抽屉上 */}
      {floating && <AssistantBubble persona={status.data.persona} hidden={phone && dock.open} />}
    </>
  );
}

function AssistantPanel({
  projectId,
  open,
  persona,
  mode,
  codex,
  onCodexStale,
  floating,
}: {
  projectId: string | null;
  open: boolean;
  persona: PersonaView;
  mode: AssistantMode;
  /** 我的 Codex 的状态;套餐没有这项功能、也没连过电脑时为 null(不显示标记) */
  codex: AssistantCodex | null;
  onCodexStale: () => void;
  floating: boolean;
}) {
  const qc = useQueryClient();
  const pathname = usePathname();
  const project = useCreatorProject(projectId ?? "");
  // 输入框上的「当前」:点 × 之后一直不带,直到换了页面、选中了别的;记在面板上,新对话发出第一句也不会又冒出来
  const focus = useFocusView(pathname);
  const [focusOff, setFocusOff] = useState(false);
  useEffect(() => setFocusOff(false), [focus?.key]);
  const [view, setView] = useState<"chat" | "history" | "memo">("chat");
  const [threadId, setThreadIdState] = useState<string | null>(null);
  const [personaOpen, setPersonaOpen] = useState(false);
  const personaRef = useDismiss(
    personaOpen,
    useCallback(() => setPersonaOpen(false), []),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsRef = useDismiss(
    settingsOpen,
    useCallback(() => setSettingsOpen(false), []),
  );
  const [routeOpen, setRouteOpen] = useState(false);
  const routeRef = useDismiss(
    routeOpen,
    useCallback(() => setRouteOpen(false), []),
  );
  /** 还没有对话(新对话)时先选好的:第一条消息建对话时一起记上 */
  const [pendingRoute, setPendingRoute] = useState<ModelRoute | null>(null);
  const [memoError, setMemoError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const patchPrefs = useAssistantPatchPrefs();
  const threads = useAssistantThreads(projectId);
  const createThread = useAssistantCreateThread();
  const patchThread = useAssistantPatchThread();

  // 从小秘书区「继续对话」「处理」「查看」过来:网址带 ?assistant=<对话>,打开面板切到这段对话,再把参数从网址上去掉
  useEffect(() => {
    const linked = takeLinkedThread();
    if (linked) {
      writeThread(projectId, linked);
      setView("chat");
      assistantDock.setOpen(true);
    }
    setThreadIdState(linked ?? readThread(projectId));
  }, [projectId]);
  const setThreadId = (id: string | null) => {
    setThreadIdState(id);
    writeThread(projectId, id);
    setPendingRoute(null);
  };
  const detail = useAssistantThread(threadId);
  // 记着的对话已经不在了(被移走、换了账号):回到空白
  useEffect(() => {
    if (detail.error instanceof ApiError && detail.error.status === 404) setThreadId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.error]);
  const archived = detail.data?.thread.status === "archived";
  const chosenRoute = threadId ? (detail.data?.thread.modelRoute ?? null) : pendingRoute;
  const route = codex ? effectiveRoute(codex, chosenRoute) : null;
  /** 切换这次对话用哪边的模型:有对话就记在对话上,新对话先记着 */
  const pickRoute = async (next: ModelRoute) => {
    if (!threadId) {
      setPendingRoute(next);
      return;
    }
    const t = await patchThread.mutateAsync({ id: threadId, patch: { modelRoute: next } });
    qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(threadId), (d) => (d ? { ...d, thread: { ...d.thread, modelRoute: t.modelRoute ?? null } } : d));
  };
  // 创作备忘按作品存一份,这部作品里的对话共用
  const memoQuery = useAssistantMemo(projectId);
  const putMemo = useAssistantPutMemo();
  const memo = memoQuery.data?.memo ?? "";
  const memoSaving = putMemo.isPending;
  const saveMemo = async (next: string) => {
    if (!projectId) return;
    setMemoError(null);
    try {
      await putMemo.mutateAsync({ projectId, memo: next });
    } catch (err) {
      setMemoError(errorText(err));
    }
  };

  const panelRef = useRef<HTMLElement>(null);
  // 浮层面板的位置跟着浮动图标(手机上仍是底部抽屉,位置交给样式)
  const floatVp = useFloatViewport();
  const phone = useIsPhone();
  const dockState = useAssistantDock();
  const floatRect = floating && floatVp && !phone ? panelRect(dockState.float, floatVp, dockState.floatMode) : null;
  const floatStyle = floatRect ? { left: floatRect.x, top: floatRect.y, width: floatRect.w, height: floatRect.h } : undefined;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open && view === "chat") inputRef.current?.focus({ preventScroll: true });
  }, [open, view, threadId]);

  const removeThread = (id: string) =>
    patchThread.mutate(
      { id, patch: { status: "archived" } },
      {
        onSuccess: () => {
          if (id === threadId) setThreadId(null);
        },
      },
    );

  return (
    <>
      {open && <button type="button" className="asst-scrim" aria-label="收起小秘书" tabIndex={-1} onClick={() => assistantDock.setOpen(false)} />}
      <aside
        ref={panelRef}
        className={`assistant-dock${full ? " full" : ""}${floating ? " floating" : ""}`}
        style={floatStyle}
        hidden={!open}
        aria-label="小秘书"
      >
        <span className="asst-sheet-handle" aria-hidden onClick={() => setFull((v) => !v)} />
        <header className={`asst-head${codex ? " has-route" : ""}`}>
          <div className="asst-who" ref={personaRef}>
            <button type="button" className="asst-who-btn" aria-haspopup="menu" aria-expanded={personaOpen} onClick={() => setPersonaOpen((v) => !v)}>
              <PersonaAvatar persona={persona} />
              <strong>{persona.name}</strong>
              <span className="asst-who-role">小秘书</span>
              <span className="asst-caret" aria-hidden>
                ⌄
              </span>
            </button>
            {personaOpen && (
              <PersonaMenu
                current={persona.id}
                busy={patchPrefs.isPending}
                onPick={(id) => {
                  patchPrefs.mutate({ persona: id });
                  setPersonaOpen(false);
                }}
              />
            )}
          </div>
          <div className="asst-head-actions">
            {codex && route && (
              <div className="asst-route" ref={routeRef}>
                <RouteChip codex={codex} route={route} open={routeOpen} onToggle={() => setRouteOpen((v) => !v)} />
                {routeOpen && (
                  <RouteMenu
                    codex={codex}
                    route={route}
                    busy={patchThread.isPending}
                    onPick={(next) => {
                      setRouteOpen(false);
                      if (next !== route) void pickRoute(next).catch(() => undefined);
                    }}
                  />
                )}
              </div>
            )}
            <div className="asst-settings" ref={settingsRef}>
              <button
                type="button"
                className="asst-icon-btn"
                title={projectId ? "设置和创作备忘" : "设置"}
                aria-label={projectId ? "设置和创作备忘" : "设置"}
                aria-haspopup="menu"
                aria-expanded={settingsOpen}
                onClick={() => setSettingsOpen((v) => !v)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
                  <circle cx="15" cy="7" r="2" />
                  <circle cx="9" cy="17" r="2" />
                </svg>
              </button>
              {settingsOpen && (
                <SettingsMenu
                  mode={mode}
                  busy={patchPrefs.isPending}
                  memoCount={projectId ? memoLines(memo).length : null}
                  placement={dockState.placement}
                  onPlacement={(place) => {
                    setSettingsOpen(false);
                    assistantDock.place(place);
                  }}
                  onMode={(m) => patchPrefs.mutate({ mode: m })}
                  onMemo={() => {
                    setSettingsOpen(false);
                    setMemoError(null);
                    setView("memo");
                  }}
                />
              )}
            </div>
            <button
              type="button"
              className="asst-icon-btn"
              aria-pressed={view === "history"}
              title={projectId ? "这部作品里的对话" : "之前的对话"}
              aria-label={projectId ? "这部作品里的对话" : "之前的对话"}
              onClick={() => setView((v) => (v === "history" ? "chat" : "history"))}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" />
                <path d="M3.5 4.5v4h4" />
                <path d="M12 8v4.5l3 2" />
              </svg>
            </button>
            <button
              type="button"
              className="asst-icon-btn"
              title="新对话"
              aria-label="新对话"
              onClick={() => {
                setThreadId(null);
                setView("chat");
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <path d="M12 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h12a1.5 1.5 0 0 0 1.5-1.5v-6" />
                <path d="m17.5 4 2.5 2.5-7.5 7.5H10v-2.5Z" />
              </svg>
            </button>
            <button type="button" className="asst-icon-btn" title="收起（⌘J / Ctrl+J）" aria-label="收起小秘书" onClick={() => assistantDock.setOpen(false)}>
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden
              >
                <rect x="4" y="4.5" width="16" height="15" rx="2" />
                <path d="M15 4.5v15M9.5 10l2 2-2 2" />
              </svg>
            </button>
          </div>
        </header>
        {view === "history" ? (
          <HistoryView
            inWork={projectId !== null}
            threads={threads.data?.items ?? []}
            loading={threads.isLoading}
            current={threadId}
            onPick={(id) => {
              setThreadId(id);
              setView("chat");
            }}
            onNew={() => {
              setThreadId(null);
              setView("chat");
            }}
            onRemove={removeThread}
          />
        ) : view === "memo" ? (
          <MemoView memo={memo} saving={memoSaving} error={memoError} onSave={(m) => void saveMemo(m)} onBack={() => setView("chat")} />
        ) : (
          <ChatView
            key={threadId ?? "new"}
            projectId={projectId}
            projectTitle={project.data?.title ?? ""}
            threadId={threadId}
            detail={threadId ? (detail.data ?? null) : null}
            loading={!!threadId && detail.isLoading}
            archived={archived}
            persona={persona}
            focus={focusOff ? null : focus}
            onFocusOff={() => setFocusOff(true)}
            inputRef={inputRef}
            panelOpen={open}
            onLocalFailed={onCodexStale}
            onPlatform={() => pickRoute("platform")}
            onNew={() => setThreadId(null)}
            onThread={async () => {
              const created = await createThread.mutateAsync(projectId);
              // 新对话里先选了用哪边的模型:建好对话就记上,第一条消息就按它走
              const t = pendingRoute ? await patchThread.mutateAsync({ id: created.id, patch: { modelRoute: pendingRoute } }) : created;
              // 先把空详情放进缓存,切过去不闪加载态
              qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(t.id), {
                thread: t,
                messages: [],
                lastRun: null,
                changesets: [],
                actions: [],
                compactions: [],
              });
              setThreadId(t.id);
              return t.id;
            }}
          />
        )}
      </aside>
    </>
  );
}

/** 订阅一轮的事件:断线按最后的序号重连,end 之后刷新对话 */
function useLiveRun(threadId: string | null, lastRun: AssistantRun | null, panelOpen: boolean) {
  const qc = useQueryClient();
  const [live, setLive] = useState<LiveRun | null>(null);
  const runId = lastRun && isActive(lastRun) ? lastRun.id : null;
  const openRef = useRef(panelOpen);
  openRef.current = panelOpen;

  useEffect(() => {
    if (!runId || !lastRun || !threadId) return;
    const ctrl = new AbortController();
    let state = startLive(lastRun);
    setLive(state);
    assistantDock.setActivity({ busy: true });
    void (async () => {
      let failures = 0;
      while (!ctrl.signal.aborted && !state.final) {
        try {
          for await (const ev of api.assistantEvents(runId, state.after, ctrl.signal)) {
            state = applyEvent(state, ev);
            setLive(state);
            failures = 0;
          }
        } catch (err) {
          if (ctrl.signal.aborted) return;
          if (err instanceof ApiError && err.status === 404) break;
          failures++;
        }
        if (state.final || ctrl.signal.aborted) break;
        // 流断了(网络、部署):稍等按最后的序号重连
        await new Promise((r) => setTimeout(r, Math.min(8000, 800 * 2 ** Math.min(failures, 4))));
      }
      if (ctrl.signal.aborted) return;
      assistantDock.setActivity({
        busy: false,
        ...(openRef.current ? {} : { waiting: true }),
      });
      await Promise.all([qc.invalidateQueries({ queryKey: assistantThreadKey(threadId) }), qc.invalidateQueries({ queryKey: assistantThreadsRoot })]);
    })();
    return () => {
      ctrl.abort();
      assistantDock.setActivity({ busy: false });
    };
    // 只按这一轮的 id 订阅;lastRun 的其他字段变化不重订
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, threadId]);

  return live && live.runId === runId ? live : null;
}

function ChatView({
  projectId,
  projectTitle,
  threadId,
  detail,
  loading,
  archived,
  persona,
  focus,
  onFocusOff,
  inputRef,
  panelOpen,
  onThread,
  onPlatform,
  onLocalFailed,
  onNew,
}: {
  projectId: string | null;
  projectTitle: string;
  threadId: string | null;
  detail: AssistantThreadDetail | null;
  loading: boolean;
  archived: boolean;
  persona: PersonaView;
  /** 随消息带上的位置和选中;点了 × 或认不出的页面为 null */
  focus: FocusView | null;
  onFocusOff: () => void;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  panelOpen: boolean;
  onThread: () => Promise<string>;
  /** 这次对话改用平台模型(我的 Codex 没做成时卡片上点的) */
  onPlatform: () => Promise<void>;
  /** 一轮因为我的 Codex 没做成而停下:重新看一眼电脑连没连上 */
  onLocalFailed: () => void;
  /** 新建对话(对话太长、无法继续时卡片上点的) */
  onNew: () => void;
}) {
  const qc = useQueryClient();
  const unarchive = useAssistantPatchThread();
  const sample = useSampleWork(!projectId && panelOpen);
  const lastRun = detail?.lastRun ?? null;
  const live = useLiveRun(threadId, lastRun, panelOpen);
  const run: AssistantRun | null = live?.final ?? lastRun;
  const running = isActive(lastRun) && !live?.final;
  /** 在跑的是确认卡执行的那一轮:不调模型,上一问的读取进度不用展开,进度显示在卡上 */
  const chatRunning = running && !lastRun?.action;
  const [text, setText] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // 我的 Codex 没做成而停下的一轮:顶部标记跟着更新电脑在不在线
  const localFailedRun = run && localFailure(run) ? run.id : null;
  useEffect(() => {
    if (localFailedRun) onLocalFailed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localFailedRun]);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const messages = useMemo(() => mergeMessages(detail?.messages ?? [], live?.messages ?? []), [detail?.messages, live?.messages]);
  const turns = useMemo(() => groupTurns(messages), [messages]);
  const changesets = useMemo(() => mergeChangesets(detail?.changesets ?? [], live?.changeset), [detail?.changesets, live?.changeset]);
  const cards = useMemo(() => cardsByTurn(turns, changesets, detail?.actions), [turns, changesets, detail?.actions]);
  const compacted = useMemo(() => compactedTurns(turns, [...(detail?.compactions ?? []), ...(live?.compactions ?? [])]), [turns, detail?.compactions, live?.compactions]);
  const [refine, setRefine] = useState(false);

  // 新内容到了自动滚到底;用户往上翻了就不打扰。空白页从顶上看起
  const hasContent = turns.length > 0 || !!pending;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && hasContent && stick.current) el.scrollTop = el.scrollHeight;
  });
  const onScroll = () => {
    const el = scrollRef.current;
    if (el) stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  };

  const start = async (body: { text?: string }) => {
    setError(null);
    setSending(true);
    if (body.text) setPending(body.text);
    stick.current = true;
    try {
      const id = threadId ?? (await onThread());
      const created = await api.assistantCreateRun(id, {
        ...body,
        ...(focus && body.text ? { cue: focus.cue } : {}),
      });
      // 详情里带上新的用户消息和这一轮,再订阅事件
      await qc.invalidateQueries({ queryKey: assistantThreadKey(id) });
      void qc.invalidateQueries({ queryKey: assistantThreadsRoot });
      if (body.text) setText("");
      return created;
    } catch (err) {
      setError(errorText(err));
      return null;
    } finally {
      setPending(null);
      setSending(false);
    }
  };
  const send = () => {
    const t = text.trim();
    if (!t || sending || running || archived) return;
    void start({ text: t });
  };
  const stop = async () => {
    if (!lastRun) return;
    try {
      await api.assistantCancelRun(lastRun.id);
    } catch (err) {
      setError(errorText(err));
    }
  };
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const empty = !loading && turns.length === 0 && !pending;
  return (
    <>
      <div className="asst-body" ref={scrollRef} onScroll={onScroll}>
        {loading ? (
          <p className="asst-muted asst-pad">正在读取对话…</p>
        ) : empty ? (
          <div className="asst-empty">
            <PersonaAvatar persona={persona} size={44} />
            {projectId ? (
              <>
                <h3>我是{persona.name}，在这部作品中协助你审阅与修改。</h3>
                <p>可以询问这部作品的任何内容，也可以让我修改台词、情节、设定和作品信息。改动先在卡片中展示，点击「应用」后才写入作品，应用后仍可撤销。平台怎么用，也可以问我。</p>
                <p className="asst-muted">可以这样开始</p>
              </>
            ) : (
              <>
                <h3>我是{persona.name}，第一次来可以问我</h3>
                <p>平台怎么用，我会翻 Wiki 告诉你。打开一部作品以后，我还能帮你看剧情、改台词。</p>
                <p className="asst-muted">刚来的人常问</p>
              </>
            )}
            <div className="asst-suggestions">
              {(projectId ? SUGGESTIONS : outsideSuggestions(Boolean(sample.data?.work))).map((s) => (
                <button key={s} type="button" onClick={() => void start({ text: s })} disabled={sending}>
                  <span>{s}</span>
                  <span aria-hidden>→</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="asst-turns">
            {turns.map((turn, i) => (
              <TurnView
                key={turn.key}
                turn={turn}
                persona={persona}
                live={i === turns.length - 1 && chatRunning ? live : null}
                running={i === turns.length - 1 && chatRunning}
                cards={cards.get(turn.key) ?? []}
                compacted={compacted.has(turn.key)}
                projectId={projectId}
                threadId={threadId}
                actions={detail?.actions ?? []}
                liveAction={live?.action ?? null}
                lastTurn={i === turns.length - 1 && !pending}
                threadRunning={running || sending}
                askActive={i === turns.length - 1 && !running && !pending && run?.stopReason === "ask_user"}
                onSend={(t) => void start({ text: t })}
                onRefine={() => {
                  setRefine(true);
                  inputRef.current?.focus();
                }}
              />
            ))}
            {pending && (
              <div className="asst-user">
                <p className="asst-bubble">{pending}</p>
              </div>
            )}
            {running && run && <RunProgress run={run} live={live} now={now} />}
            {!running && run && turns.length > 0 && (
              <RunEnd
                run={run}
                busy={sending}
                personaName={persona.name}
                onResume={() => void start({})}
                onNew={onNew}
                onPlatform={() => {
                  setError(null);
                  void onPlatform().then(
                    () => start({}),
                    (err: unknown) => setError(errorText(err)),
                  );
                }}
              />
            )}
          </div>
        )}
      </div>
      <div className="asst-foot">
        {empty && (
          <p className="asst-hint">
            <span className="asst-hint-key">⌘J / Ctrl+J 随时打开或收起 · </span>
            {projectId ? `仅查看和修改《${projectTitle || "这部作品"}》` : "看不到你的作品，只回答平台怎么用"}
          </p>
        )}
        {error && (
          <p className="asst-error" role="alert">
            {error}
          </p>
        )}
        {archived ? (
          <div className="asst-archived">
            <p className="asst-muted">该对话已归档。取消归档后可继续对话，也可在右上角新建对话。</p>
            <button type="button" className="graph-btn" disabled={unarchive.isPending || !threadId} onClick={() => threadId && unarchive.mutate({ id: threadId, patch: { status: "active" } })}>
              {unarchive.isPending ? "处理中…" : "取消归档"}
            </button>
          </div>
        ) : (
          <div className="asst-composer">
            {focus && (
              <span className="asst-cue" title={focus.detail}>
                当前：<strong>{focus.label}</strong>
                <button type="button" aria-label="不带上当前位置" title="这里先不带，换页面或选中别的再显示" onClick={onFocusOff}>
                  ×
                </button>
              </span>
            )}
            <textarea
              ref={inputRef}
              value={text}
              rows={2}
              maxLength={4000}
              placeholder={refine ? "请说明需要继续修改的地方，例如「第二句再柔和一些」" : projectId ? "想改什么，或者想问什么" : "想问什么都可以"}
              aria-label="对小秘书说"
              onBlur={() => setRefine(false)}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
            />
            <div className="asst-composer-bar">
              <span className="asst-muted">{running ? "停止" : "Enter 发送"}</span>
              {running ? (
                <button type="button" className="asst-send stop" aria-label="停止这一轮" onClick={() => void stop()}>
                  <span className="asst-stop-square" aria-hidden />
                </button>
              ) : (
                <button type="button" className="asst-send" aria-label="发送" disabled={!text.trim() || sending} onClick={send}>
                  ↑
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );
}

function TurnView({
  turn,
  persona,
  live,
  running,
  cards,
  compacted,
  projectId,
  threadId,
  actions,
  liveAction,
  lastTurn,
  threadRunning,
  askActive,
  onSend,
  onRefine,
}: {
  turn: Turn;
  persona: PersonaView;
  live: LiveRun | null;
  running: boolean;
  cards: AssistantChangeset[];
  /** 这一问里把较早的对话压成过摘要 */
  compacted: boolean;
  projectId: string | null;
  threadId: string | null;
  /** 对话里各张确认卡后来怎样了,和正在跑的动作轮的进度 */
  actions: AssistantActionState[];
  liveAction: AssistantActionState | null;
  /** 这是最后一问(之后用户没再说话):里面的确认卡还能确认 */
  lastTurn: boolean;
  threadRunning: boolean;
  askActive: boolean;
  onSend: (text: string) => void;
  onRefine: () => void;
}) {
  const rows = toolRows(turn.replies, live?.tools);
  // 「出自 Wiki」那一行从正文里拿掉,换成来源卡片
  const inWiki = (usePathname() ?? "").startsWith("/wiki");
  const phone = useIsPhone(); // 手机上面板盖住整页,在 Wiki 里点开文章时收起来
  const replies = replyTexts(turn.replies).map(splitSources);
  const texts = replies.map((r) => r.text).filter(Boolean);
  const sources = [...new Set(replies.flatMap((r) => r.sources))];
  const ask = askOf(turn.replies);
  const actionCards = actionCardsOf(rows);
  const latestCalls = latestActionCalls(actionCards);
  const streaming = running && live?.text ? splitSources(live.text).text : "";
  const failed = !running && turn.replies.length > 0 && turn.replies.at(-1)!.failed;
  const hasReply = rows.length > 0 || texts.length > 0 || !!streaming || running || cards.length > 0 || !!ask;
  return (
    <div className="asst-turn">
      {turn.user && (
        <div className="asst-user">
          <p className="asst-bubble">{turn.user.text}</p>
        </div>
      )}
      {hasReply && (
        <div className="asst-reply">
          <p className="asst-reply-who">
            <PersonaAvatar persona={persona} size={20} />
            <strong>{persona.name}</strong>
          </p>
          <ToolList rows={rows} running={running} />
          {texts.map((t, i) => (
            <RichText key={i} text={t} />
          ))}
          {streaming && <RichText text={streaming} streaming />}
          <SourceCards sources={sources} inWiki={inWiki} onOpen={() => inWiki && phone && assistantDock.setOpen(false)} />
          {ask && <QuestionCard ask={ask} active={askActive} busy={threadRunning} onAnswer={onSend} />}
          {threadId &&
            projectId &&
            actionCards.map((c) => (
              <ActionCard
                key={c.callId}
                card={c}
                state={actionStateOf(c.callId, actions, liveAction)}
                latest={lastTurn && latestCalls.has(c.callId)}
                threadId={threadId}
                projectId={projectId}
                running={threadRunning}
              />
            ))}
          {projectId && cards.map((cs) => (
            <ChangesetCard key={cs.id} cs={cs} projectId={projectId} running={threadRunning} onSend={onSend} onRefine={onRefine} />
          ))}
          {failed && <p className="asst-muted">（本次回答未完成）</p>}
        </div>
      )}
      {compacted && <p className="asst-compacted">对话较长，较早的内容已整理成摘要，聊天记录不受影响</p>}
    </div>
  );
}

/** 确认卡执行中的那一轮在做什么、停下来会怎样 */
const ACTION_RUNNING: Record<NonNullable<AssistantRun["action"]>["kind"], [string, string]> = {
  l10n_translate: ["正在补翻", "可随时停止，已完成的译文会保留。"],
  prompts_write: ["正在写视频提示词", "可随时停止，已写好的会保留在改动卡片中。"],
  media_generate: ["正在受理生成", "受理后在后台生成。"],
};

function RunProgress({ run, live, now }: { run: AssistantRun; live: LiveRun | null; now: number }) {
  const status = live?.status ?? run.status;
  if (status === "queued") {
    return (
      <p className="asst-state">
        <Spinner /> 排队中，轮到后自动开始；也可点击停止。
      </p>
    );
  }
  if (run.action) {
    // 做了多少在确认卡上
    const [doing, kept] = ACTION_RUNNING[run.action.kind];
    return (
      <p className="asst-progress">
        <Spinner /> {doing} · 已进行 {elapsed(run.startedAt ?? run.createdAt, now)}。{kept}
      </p>
    );
  }
  return (
    <p className="asst-progress">
      <Spinner /> {live?.compacting ? "对话较长，正在整理" : live?.text ? "正在回答" : live?.thinking ? "正在思考" : "正在查阅"} · 已进行 {elapsed(run.startedAt ?? run.createdAt, now)}。可随时停止。
    </p>
  );
}

/** 一轮结束后的说明:花费,以及停止、出错、被打断、到了上限时的下一步 */
function RunEnd({
  run,
  busy,
  personaName,
  onResume,
  onNew,
  onPlatform,
}: {
  run: AssistantRun;
  busy: boolean;
  personaName: string;
  onResume: () => void;
  onNew: () => void;
  onPlatform: () => void;
}) {
  // 确认卡执行的那一轮(或点了取消记下的一条):结果和花费都在卡上,这里不再说,也不能「接着跑」
  if (run.action) return null;
  // 我的 Codex 没做成:停下来问,不自动改用平台模型(ADR-092 第四期)
  const local = localFailure(run);
  if (local) return <LocalFailCard run={run} reason={local} personaName={personaName} busy={busy} onPlatform={onPlatform} onRetry={onResume} />;
  const spent = run.chatMpt + run.creationMpt;
  // 对话交给我的 Codex 的一轮:对话本身不扣点数,另外发起的生成照常算
  const cost =
    run.modelKey === LOCAL_TEXT_MODEL_KEY
      ? `本轮对话 0 点 · 我的 Codex${run.creationMpt > 0 ? ` · 生成 ${points(run.creationMpt)}` : ""}`
      : spent > 0
        ? `本轮 ${points(spent)}`
        : null;
  const action = (label: string) => (
    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onResume}>
      {label}
    </button>
  );
  switch (run.status === "completed" ? run.stopReason : run.status) {
    case "cancelled":
      return <StateCard icon="pause" text="已停止。可以发送新的消息，或从停止处继续。" action={action("继续")} cost={cost} />;
    case "failed":
      return <StateCard icon="warn" text={`本轮出错：${run.error ?? "模型服务暂不可用"}`} action={action("重试")} cost={cost} />;
    case "interrupted": {
      // 原因来自服务端:部署打断、服务重启、排队太久没轮到
      const cause = (run.error ?? "服务更新打断了这一轮").replace(/[,，]可以接着跑$/, "").replace(/[。.]$/, "");
      return run.steps > 0 ? (
        <StateCard icon="info" text={`上一轮在第 ${run.steps} 步中断：${cause}。已完成的步骤均已保存，不会重复执行。`} action={action("从中断处继续")} cost={cost} />
      ) : (
        <StateCard icon="info" text={`上一轮在开始前中断：${cause}。`} action={action("继续")} cost={cost} />
      );
    }
    case "cost_limit":
      return <StateCard icon="wallet" text={`本轮已花费 ${points(spent)}，达到单轮费用上限。`} action={action("继续本轮")} cost={null} />;
    case "max_steps":
      return <StateCard icon="info" text={`本轮已执行 ${run.steps} 步，达到单轮步数上限。`} action={action("继续本轮")} cost={cost} />;
    case "repeat_error":
      return <StateCard icon="warn" text="同一读取操作连续出错，已暂停。请换一种说法再试。" action={null} cost={cost} />;
    case "length":
      return <StateCard icon="warn" text="本轮单次输出过长，写到一半被截断，截断的那一步没有执行。请把要求拆小，分几次发送。" action={null} cost={cost} />;
    case "context_full":
      return (
        <StateCard
          icon="info"
          text="这个对话已经太长，无法继续。请新建对话；本对话中尚未应用的改动仍可在卡片上应用。"
          action={
            <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onNew}>
              新建对话
            </button>
          }
          cost={cost}
        />
      );
    default:
      return cost ? <p className="asst-cost">{cost}</p> : null;
  }
}

function StateCard({ icon, text, action, cost }: { icon: "pause" | "warn" | "info" | "wallet"; text: string; action: React.ReactNode; cost: string | null }) {
  const glyph = { pause: "‖", warn: "!", info: "i", wallet: "◷" }[icon];
  return (
    <div className={`asst-state-card ${icon}`}>
      <p>
        <span className="asst-state-icon" aria-hidden>
          {glyph}
        </span>
        {text}
      </p>
      <div className="asst-state-actions">
        {cost && <span className="asst-muted">{cost}</span>}
        {action}
      </div>
    </div>
  );
}
