"use client";

/**
 * 小秘书面板(ADR-086,设计稿「AI 小秘书界面设计稿」):在作品里从右侧展开,桌面挤开内容,折叠屏盖在内容上,手机是底部抽屉。
 * 读作品、回答,流式显示正文和读取进度;随时可停;被打断、出错、到了上限可以接着跑。
 * 第一期(ADR-087)起能改稿:改动出卡片(待应用 / 冲突 / 已应用 / 撤销),拿不准时出提问卡片。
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
  useAssistantThread,
  useAssistantThreads,
  useCreatorProject,
} from "@actiwave/api/react";
import { useQueryClient } from "@tanstack/react-query";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { assistantDock, isDockShortcut, useAssistantDock } from "@/lib/assistant-dock";
import { panelRect } from "@/lib/assistant-float";
import {
  actionCardsOf,
  actionStateOf,
  applyEvent,
  askOf,
  cardsByTurn,
  elapsed,
  groupTurns,
  isActive,
  latestActionCalls,
  memoLines,
  mergeChangesets,
  mergeMessages,
  pageCue,
  replyTexts,
  startLive,
  toolRows,
  type LiveRun,
  type Turn,
} from "@/lib/assistant-view";
import { points } from "@/lib/usage-format";
import { ActionCard, ChangesetCard, QuestionCard } from "./assistant-cards";
import { AssistantBubble, useFloatViewport, useIsPhone } from "./assistant-float";
import { HistoryView, MemoView, PersonaAvatar, PersonaMenu, RichText, SettingsMenu, Spinner, ToolList, useDismiss } from "./assistant-parts";

const threadStoreKey = (projectId: string) => `actiwave.assistant.thread:${projectId}`;
const readThread = (projectId: string) => {
  try {
    return localStorage.getItem(threadStoreKey(projectId));
  } catch {
    return null;
  }
};
const writeThread = (projectId: string, id: string | null) => {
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

const SUGGESTIONS = ["这部作品有几个结局，分别怎么到达？", "帮我看看有没有走不到的分镜", "把主角的台词改得更口语一点", "用三句话概括这部作品"];

const errorText = (err: unknown) => (err instanceof ApiError || err instanceof Error ? err.message : "操作失败，请重试。");

/**
 * 作品页里的小秘书:没开放(总开关关、没配模型)时什么都不显示。
 * 图标在顶栏时面板占右侧一列;图标浮在页面上时面板在图标旁边展开,盖在页面上(手机两种都是底部抽屉)。
 */
export function AssistantHost({ projectId }: { projectId: string }) {
  const status = useAssistantStatus();
  const enabled = !!status.data?.enabled;
  const dock = useAssistantDock();
  const floating = dock.placement !== "header";
  const shown = enabled && dock.open && !floating;
  const phone = useIsPhone();

  useEffect(() => {
    assistantDock.setShown(shown);
  }, [shown]);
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
      <AssistantPanel key={projectId} projectId={projectId} open={dock.open} persona={status.data.persona} mode={status.data.mode} floating={floating} />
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
  floating,
}: {
  projectId: string;
  open: boolean;
  persona: PersonaView;
  mode: AssistantMode;
  floating: boolean;
}) {
  const qc = useQueryClient();
  const pathname = usePathname();
  const project = useCreatorProject(projectId);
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
  };
  const detail = useAssistantThread(threadId);
  // 记着的对话已经不在了(被移走、换了账号):回到空白
  useEffect(() => {
    if (detail.error instanceof ApiError && detail.error.status === 404) setThreadId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.error]);
  const archived = detail.data?.thread.status === "archived";
  // 创作备忘按作品存一份,这部作品里的对话共用
  const memoQuery = useAssistantMemo(projectId);
  const putMemo = useAssistantPutMemo();
  const memo = memoQuery.data?.memo ?? "";
  const memoSaving = putMemo.isPending;
  const saveMemo = async (next: string) => {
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
        <header className="asst-head">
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
            <div className="asst-settings" ref={settingsRef}>
              <button
                type="button"
                className="asst-icon-btn"
                title="设置和创作备忘"
                aria-label="设置和创作备忘"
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
                  memoCount={memoLines(memo).length}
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
              title="这部作品里的对话"
              aria-label="这部作品里的对话"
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
            cue={pageCue(pathname)}
            inputRef={inputRef}
            panelOpen={open}
            onThread={async () => {
              const t = await createThread.mutateAsync(projectId);
              // 先把空详情放进缓存,切过去不闪加载态
              qc.setQueryData<AssistantThreadDetail>(assistantThreadKey(t.id), {
                thread: t,
                messages: [],
                lastRun: null,
                changesets: [],
                actions: [],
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
function useLiveRun(projectId: string, threadId: string | null, lastRun: AssistantRun | null, panelOpen: boolean) {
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
  cue,
  inputRef,
  panelOpen,
  onThread,
}: {
  projectId: string;
  projectTitle: string;
  threadId: string | null;
  detail: AssistantThreadDetail | null;
  loading: boolean;
  archived: boolean;
  persona: PersonaView;
  cue: string | null;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  panelOpen: boolean;
  onThread: () => Promise<string>;
}) {
  const qc = useQueryClient();
  const unarchive = useAssistantPatchThread();
  const lastRun = detail?.lastRun ?? null;
  const live = useLiveRun(projectId, threadId, lastRun, panelOpen);
  const run: AssistantRun | null = live?.final ?? lastRun;
  const running = isActive(lastRun) && !live?.final;
  /** 在跑的是确认卡执行的那一轮:不调模型,上一问的读取进度不用展开,进度显示在卡上 */
  const chatRunning = running && !lastRun?.action;
  const [text, setText] = useState("");
  const [cueOff, setCueOff] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => setCueOff(false), [cue]);
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  const messages = useMemo(() => mergeMessages(detail?.messages ?? [], live?.messages ?? []), [detail?.messages, live?.messages]);
  const turns = useMemo(() => groupTurns(messages), [messages]);
  const changesets = useMemo(() => mergeChangesets(detail?.changesets ?? [], live?.changeset), [detail?.changesets, live?.changeset]);
  const cards = useMemo(() => cardsByTurn(turns, changesets), [turns, changesets]);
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
        ...(cue && !cueOff ? { cue: { page: cue } } : {}),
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
            <h3>我是{persona.name}，在这部作品中协助你审阅与修改。</h3>
            <p>可以询问这部作品的任何内容，也可以让我修改台词、情节、设定和作品信息。改动先在卡片中展示，点击「应用」后才写入作品，应用后仍可撤销。</p>
            <p className="asst-muted">可以这样开始</p>
            <div className="asst-suggestions">
              {SUGGESTIONS.map((s) => (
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
            {!running && run && turns.length > 0 && <RunEnd run={run} busy={sending} onResume={() => void start({})} />}
          </div>
        )}
      </div>
      <div className="asst-foot">
        {empty && (
          <p className="asst-hint">
            <span className="asst-hint-key">⌘J / Ctrl+J 随时打开或收起 · </span>
            仅查看和修改《{projectTitle || "这部作品"}》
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
            {cue && !cueOff && (
              <span className="asst-cue">
                当前：<strong>{cue}</strong>
                <button type="button" aria-label="不带上当前页面" onClick={() => setCueOff(true)}>
                  ×
                </button>
              </span>
            )}
            <textarea
              ref={inputRef}
              value={text}
              rows={2}
              maxLength={4000}
              placeholder={refine ? "请说明需要继续修改的地方，例如「第二句再柔和一些」" : "描述想要的修改，或询问这部作品的内容"}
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
  projectId: string;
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
  const texts = replyTexts(turn.replies);
  const ask = askOf(turn.replies);
  const actionCards = actionCardsOf(rows);
  const latestCalls = latestActionCalls(actionCards);
  const streaming = running && live?.text ? live.text : "";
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
          {ask && <QuestionCard ask={ask} active={askActive} busy={threadRunning} onAnswer={onSend} />}
          {threadId &&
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
          {cards.map((cs) => (
            <ChangesetCard key={cs.id} cs={cs} projectId={projectId} running={threadRunning} onSend={onSend} onRefine={onRefine} />
          ))}
          {failed && <p className="asst-muted">（本次回答未完成）</p>}
        </div>
      )}
    </div>
  );
}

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
    // 译了多少在确认卡上
    return (
      <p className="asst-progress">
        <Spinner /> 正在补翻 · 已进行 {elapsed(run.startedAt ?? run.createdAt, now)}。可随时停止，已完成的译文会保留。
      </p>
    );
  }
  return (
    <p className="asst-progress">
      <Spinner /> {live?.text ? "正在回答" : live?.thinking ? "正在思考" : "正在查阅"} · 已进行 {elapsed(run.startedAt ?? run.createdAt, now)}。可随时停止。
    </p>
  );
}

/** 一轮结束后的说明:花费,以及停止、出错、被打断、到了上限时的下一步 */
function RunEnd({ run, busy, onResume }: { run: AssistantRun; busy: boolean; onResume: () => void }) {
  // 确认卡执行的那一轮(或点了取消记下的一条):结果和花费都在卡上,这里不再说,也不能「接着跑」
  if (run.action) return null;
  const spent = run.chatMpt + run.creationMpt;
  const cost = spent > 0 ? `本轮 ${points(spent)}` : null;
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
