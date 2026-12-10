/**
 * 移动端作品库 App(ADR-047 / ADR-049):发现 / 我的两个标签,作品详情、下载管理、登录、设置。
 * 作品列表与账号接口直连站点 API;下载与打开走 Rust 命令;进入作品时切横屏、返回切竖屏。
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@actiwave/api/client";
import { workListingIn, type BlockedUser, type PublicUser, type ReportReason, type WorksListItem } from "@actiwave/api";
import { ActiwavePlayer } from "@actiwave/runtime-react";
import "./app.css";
import { errorText } from "./errors";
import { STRINGS, formatBytes, resolveLocale, saveLanguage, savedLanguage, type Locale, type Strings } from "./i18n";
import {
  cancelDownload,
  deleteWork,
  downloadWork,
  listLocal,
  onDownloadProgress,
  openWork,
  setOrientation,
  type DownloadProgress,
  type LocalWork,
  type OpenedWork,
} from "./native";
import { createSyncedSaveStorage } from "./saves";
import { SITE, getToken, onUnauthorized, setToken } from "./session";

type Screen =
  | { kind: "tabs"; tab: "discover" | "library" }
  | { kind: "detail"; work: WorksListItem }
  | { kind: "auth"; mode: "login" | "register" }
  | { kind: "blocked" };

const absolute = (url: string | null | undefined) => (url ? (url.startsWith("/") ? `${SITE}${url}` : url) : undefined);

export function LibraryApp({ autoWork, onAutoOpened }: { autoWork?: string; onAutoOpened?: (o: OpenedWork) => void }) {
  const [lang, setLang] = useState<Locale | "auto">(savedLanguage);
  const locale = resolveLocale(lang);
  const t = STRINGS[locale];
  const [screen, setScreen] = useState<Screen>({ kind: "tabs", tab: "discover" });
  const [playing, setPlaying] = useState<OpenedWork | null>(null);
  const [remote, setRemote] = useState<WorksListItem[] | null>(null);
  const [remoteError, setRemoteError] = useState(false);
  const [local, setLocal] = useState<LocalWork[]>([]);
  const [progress, setProgress] = useState<Record<string, DownloadProgress | "failed">>({});
  const [me, setMe] = useState<PublicUser | null>(null);
  const [blocks, setBlocks] = useState<BlockedUser[]>([]);

  const refreshLocal = useCallback(() => void listLocal().then(setLocal).catch(() => undefined), []);
  const refreshRemote = useCallback(() => {
    setRemoteError(false);
    api.worksList({ limit: 50 }).then((r) => setRemote(r.items)).catch(() => setRemoteError(true));
  }, []);
  const refreshMe = useCallback(() => {
    if (!getToken()) {
      setMe(null);
      setBlocks([]);
      return;
    }
    api.me().then(setMe).catch(() => setMe(null));
    api.blocksList().then((r) => setBlocks(r.items)).catch(() => undefined);
  }, []);

  useEffect(() => {
    refreshLocal();
    refreshRemote();
    refreshMe();
    onUnauthorized(() => refreshMe());
    return onDownloadProgress((p) => setProgress((s) => ({ ...s, [p.id]: p })));
  }, [refreshLocal, refreshRemote, refreshMe]);

  // 作品库竖屏,进入影游横屏(ADR-047)
  useEffect(() => void setOrientation(playing !== null), [playing]);

  const play = useCallback(async (id: string) => {
    setPlaying(await openWork(id));
  }, []);

  const startDownload = useCallback(
    async (id: string) => {
      setProgress((s) => ({ ...s, [id]: { id, done: 0, total: 0, bytes: 0, totalBytes: 0 } }));
      try {
        await downloadWork(id);
        setProgress((s) => {
          const { [id]: _, ...rest } = s;
          return rest;
        });
      } catch {
        setProgress((s) => ({ ...s, [id]: "failed" }));
      }
      refreshLocal();
    },
    [refreshLocal],
  );

  // 无人值守验证:AW_AUTOWORK 自动下载并打开(移动端自检)
  useEffect(() => {
    if (!autoWork) return;
    void (async () => {
      await downloadWork(autoWork);
      refreshLocal();
      const opened = await openWork(autoWork);
      onAutoOpened?.(opened);
      setPlaying(opened);
    })().catch(() => undefined);
  }, [autoWork, onAutoOpened, refreshLocal]);

  // iOS WKWebView 里 window.confirm 不弹窗(恒为 false),改用应用内确认面板
  const [confirming, setConfirming] = useState<{ message: string; run: () => Promise<void> } | null>(null);
  const askRemove = useCallback(
    (id: string) =>
      setConfirming({
        message: t.removeConfirm,
        run: async () => {
          await deleteWork(id);
          refreshLocal();
        },
      }),
    [t, refreshLocal],
  );

  // 网络出错后不必手点重试:回到前台或恢复联网时自动刷新
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "visible") refreshRemote();
    };
    window.addEventListener("online", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("online", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [refreshRemote]);

  const blockedIds = useMemo(() => new Set(blocks.map((b) => b.userId)), [blocks]);
  const visible = useMemo(() => (remote ?? []).filter((w) => !blockedIds.has(w.author.id)), [remote, blockedIds]);
  const localById = useMemo(() => new Map(local.map((w) => [w.id, w])), [local]);

  if (playing) {
    return (
      <ActiwavePlayer
        bundle={playing.bundle}
        locale={locale}
        saveStorage={createSyncedSaveStorage(playing.projectId, playing.version)}
        onExit={() => setPlaying(null)}
      />
    );
  }

  const common = { t, locale, localById, progress, startDownload, play };

  return (
    <div className="aw-app">
      {screen.kind === "tabs" && (
        <>
          <header className="aw-top">
            <h1>{screen.tab === "discover" ? t.appName : t.tabLibrary}</h1>
          </header>
          <main className="aw-body">
            {screen.tab === "discover" ? (
              <Discover {...common} works={visible} loading={remote === null && !remoteError} error={remoteError} onRetry={refreshRemote} onOpen={(work) => setScreen({ kind: "detail", work })} />
            ) : (
              <Library
                {...common}
                remote={remote ?? []}
                me={me}
                lang={lang}
                onLang={(v) => {
                  saveLanguage(v);
                  setLang(v);
                }}
                onAuth={(mode) => setScreen({ kind: "auth", mode })}
                onLogout={() => {
                  setToken(null);
                  refreshMe();
                }}
                onDeleted={() => {
                  setToken(null);
                  refreshMe();
                }}
                onBlocked={() => setScreen({ kind: "blocked" })}
                onDelete={askRemove}
                onCancel={(id) => void cancelDownload(id)}
                onOpen={(work) => setScreen({ kind: "detail", work })}
              />
            )}
          </main>
          <nav className="aw-tabs">
            <button className={screen.tab === "discover" ? "on" : ""} onClick={() => setScreen({ kind: "tabs", tab: "discover" })}>
              {t.tabDiscover}
            </button>
            <button className={screen.tab === "library" ? "on" : ""} onClick={() => setScreen({ kind: "tabs", tab: "library" })}>
              {t.tabLibrary}
            </button>
          </nav>
        </>
      )}
      {screen.kind === "detail" && (
        <Detail
          {...common}
          work={screen.work}
          me={me}
          blocked={blockedIds.has(screen.work.author.id)}
          onBack={() => setScreen({ kind: "tabs", tab: "discover" })}
          onCancel={(id) => void cancelDownload(id)}
          onDelete={askRemove}
          onBlockChanged={refreshMe}
        />
      )}
      {screen.kind === "auth" && (
        <Auth
          t={t}
          mode={screen.mode}
          onSwitch={(mode) => setScreen({ kind: "auth", mode })}
          onBack={() => setScreen({ kind: "tabs", tab: "library" })}
          onDone={() => {
            refreshMe();
            setScreen({ kind: "tabs", tab: "library" });
          }}
        />
      )}
      {screen.kind === "blocked" && (
        <Blocked t={t} blocks={blocks} onBack={() => setScreen({ kind: "tabs", tab: "library" })} onChanged={refreshMe} />
      )}
      {confirming && (
        <ConfirmSheet
          t={t}
          message={confirming.message}
          onCancel={() => setConfirming(null)}
          onConfirm={async () => {
            await confirming.run().catch(() => undefined);
            setConfirming(null);
          }}
        />
      )}
    </div>
  );
}

interface CommonProps {
  t: Strings;
  /** App 界面语言:作品的标题、简介、封面按它挑作品提供的语言(ADR-074 第 5 期) */
  locale: Locale;
  localById: Map<string, LocalWork>;
  progress: Record<string, DownloadProgress | "failed">;
  startDownload: (id: string) => void;
  play: (id: string) => void;
}

function Discover({ t, locale, works, loading, error, onRetry, onOpen, localById }: CommonProps & {
  works: WorksListItem[];
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onOpen: (w: WorksListItem) => void;
}) {
  if (loading) return <p className="aw-note">{t.loading}</p>;
  return (
    <>
      {error && (
        <p className="aw-note">
          {t.offline}{" "}
          <button className="aw-link" onClick={onRetry}>
            {t.retry}
          </button>
        </p>
      )}
      {!error && works.length === 0 && <p className="aw-note">{t.empty}</p>}
      <div className="aw-grid">
        {works.map((w) => {
          const mine = localById.get(w.id);
          const shown = workListingIn(w, locale);
          return (
            <button key={w.id} className="aw-card" onClick={() => onOpen(w)}>
              {shown.coverUrl ? <img className="aw-cover" src={absolute(shown.coverUrl)} alt="" loading="lazy" /> : <div className="aw-cover" />}
              <div className="aw-card-title" lang={shown.lang}>
                {shown.title}
                {mine && (mine.version < w.latestVersion ? <span className="aw-badge">{t.updateAvailable}</span> : <span className="aw-badge">{t.downloaded}</span>)}
              </div>
              <div className="aw-card-sub">{w.author.nickname}</div>
            </button>
          );
        })}
      </div>
    </>
  );
}

function DownloadButton({ t, id, latestVersion, localById, progress, startDownload, play, onCancel }: CommonProps & {
  id: string;
  latestVersion: number;
  onCancel: (id: string) => void;
}) {
  const p = progress[id];
  const mine = localById.get(id);
  if (p && p !== "failed") {
    const pct = p.totalBytes > 0 ? Math.min(100, Math.round((p.bytes / p.totalBytes) * 100)) : 0;
    return (
      <>
        <div className="aw-progress">
          <div style={{ width: `${pct}%` }} />
        </div>
        <div className="aw-meta">
          {t.downloading} {pct}% · {formatBytes(p.bytes)} / {formatBytes(p.totalBytes)}
        </div>
        <button className="aw-btn" onClick={() => onCancel(id)}>
          {t.cancel}
        </button>
      </>
    );
  }
  return (
    <>
      {p === "failed" && <p className="aw-error">{t.downloadFailed}</p>}
      {mine && (
        <button className="aw-btn primary" onClick={() => play(id)}>
          {t.play}
        </button>
      )}
      {(!mine || mine.version < latestVersion) && (
        <button className={mine ? "aw-btn" : "aw-btn primary"} onClick={() => startDownload(id)}>
          {mine ? t.update : t.download}
        </button>
      )}
    </>
  );
}

function Detail(props: CommonProps & {
  work: WorksListItem;
  me: PublicUser | null;
  blocked: boolean;
  onBack: () => void;
  onCancel: (id: string) => void;
  onDelete: (id: string) => void;
  onBlockChanged: () => void;
}) {
  const { t, locale, work, me, blocked, onBack, onDelete, onBlockChanged, localById } = props;
  const shown = workListingIn(work, locale);
  const [size, setSize] = useState<number | null>(null);
  const [reporting, setReporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const mine = localById.get(work.id);

  useEffect(() => {
    api.worksManifest(work.id, "latest").then((m) => setSize(m.totalBytes)).catch(() => undefined);
  }, [work.id]);

  const toggleBlock = async () => {
    if (!me) return setNotice(t.blockNeedsLogin);
    if (blocked) await api.blockRemove(work.author.id);
    else {
      await api.blockAdd(work.author.id);
      setNotice(t.blockedHint);
    }
    onBlockChanged();
  };

  return (
    <>
      <header className="aw-top">
        <button className="aw-back" onClick={onBack}>
          ‹ {t.back}
        </button>
      </header>
      <main className="aw-body aw-detail">
        {shown.coverUrl ? <img className="aw-detail-cover" src={absolute(shown.coverUrl)} alt="" /> : null}
        <h2 lang={shown.lang}>{shown.title}</h2>
        <div className="aw-meta">
          {t.by} {work.author.nickname} · {t.version} {work.latestVersion}
          {size != null ? ` · ${t.size} ${formatBytes(size)}` : ""}
        </div>
        {shown.synopsis && (
          <p className="aw-synopsis" lang={shown.lang}>
            {shown.synopsis}
          </p>
        )}
        <div className="aw-actions">
          <DownloadButton {...props} id={work.id} latestVersion={work.latestVersion} />
          {mine && (
            <button className="aw-btn danger" onClick={() => onDelete(work.id)}>
              {t.remove}
            </button>
          )}
        </div>
        {notice && <p className="aw-note">{notice}</p>}
        <div className="aw-links">
          <button className="aw-link" onClick={() => setReporting(true)}>
            {t.report}
          </button>
          <button className="aw-link" onClick={() => void toggleBlock()}>
            {blocked ? t.unblock : t.block}
          </button>
        </div>
      </main>
      {reporting && <ReportSheet t={t} workId={work.id} onClose={(done) => {
        setReporting(false);
        if (done) setNotice(t.reportDone);
      }} />}
    </>
  );
}

const REASONS: ReportReason[] = ["sexual", "violence", "hate", "illegal", "copyright", "spam", "other"];

function ConfirmSheet({ t, message, onCancel, onConfirm }: { t: Strings; message: string; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="aw-sheet-mask" onClick={onCancel}>
      <div className="aw-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{message}</h3>
        <div className="aw-actions">
          <button
            className="aw-btn danger"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onConfirm();
            }}
          >
            {t.removeAction}
          </button>
          <button className="aw-btn" onClick={onCancel}>
            {t.cancel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReportSheet({ t, workId, onClose }: { t: Strings; workId: string; onClose: (done: boolean) => void }) {
  const [reason, setReason] = useState<ReportReason>("other");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.worksReport(workId, { reason, ...(detail.trim() ? { detail: detail.trim() } : {}) });
      onClose(true);
    } catch (e) {
      setError(errorText(e, t, "report"));
      setBusy(false);
    }
  };
  return (
    <div className="aw-sheet-mask" onClick={() => onClose(false)}>
      <div className="aw-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{t.reportTitle}</h3>
        {REASONS.map((r) => (
          <label key={r} className="aw-choice">
            <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} />
            {t.reasons[r]}
          </label>
        ))}
        <label className="aw-field" style={{ marginTop: 12 }}>
          {t.reportDetail}
          <textarea rows={3} maxLength={1000} value={detail} onChange={(e) => setDetail(e.target.value)} />
        </label>
        {error && <p className="aw-error">{error}</p>}
        <div className="aw-actions">
          <button className="aw-btn primary" disabled={busy} onClick={() => void submit()}>
            {t.reportSubmit}
          </button>
          <button className="aw-btn" onClick={() => onClose(false)}>
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
}

function Library(props: CommonProps & {
  remote: WorksListItem[];
  me: PublicUser | null;
  lang: Locale | "auto";
  onLang: (v: Locale | "auto") => void;
  onAuth: (mode: "login" | "register") => void;
  onLogout: () => void;
  onDeleted: () => void;
  onBlocked: () => void;
  onDelete: (id: string) => void;
  onCancel: (id: string) => void;
  onOpen: (w: WorksListItem) => void;
}) {
  const { t, locale, me, lang, onLang, onAuth, onLogout, onDeleted, onBlocked, onDelete, onOpen, localById, remote } = props;
  const local = [...localById.values()];
  const total = local.reduce((n, w) => n + w.bytes, 0);
  const remoteById = new Map(remote.map((w) => [w.id, w]));
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <section className="aw-section">
        <h3>{t.account}</h3>
        <div className="aw-panel">
          {me ? (
            <>
              <div>
                {t.loggedInAs}{t === STRINGS.zh ? "：" : ": "}{me.nickname || me.username}
              </div>
              <div className="aw-links">
                <button className="aw-link" onClick={onLogout}>
                  {t.logout}
                </button>
                <button className="aw-link" onClick={onBlocked}>
                  {t.blockedList}
                </button>
                <button className="aw-link" onClick={() => setDeleting(true)}>
                  {t.deleteAccount}
                </button>
              </div>
            </>
          ) : (
            <>
              <div>{t.guest}</div>
              <p className="aw-note">{t.cloudSaveHint}</p>
              <div className="aw-actions" style={{ flexDirection: "row" }}>
                <button className="aw-btn primary" style={{ flex: 1 }} onClick={() => onAuth("login")}>
                  {t.login}
                </button>
                <button className="aw-btn" style={{ flex: 1 }} onClick={() => onAuth("register")}>
                  {t.register}
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      <section className="aw-section">
        <h3>
          {t.myDownloads} · {t.storage} {formatBytes(total)}
        </h3>
        {local.length === 0 && <p className="aw-note">{t.noDownloads}</p>}
        {local.map((w) => {
          const r = remoteById.get(w.id);
          // 联网时按 App 语言显示;离线只有下载时记下的原文标题
          const shown = r ? workListingIn(r, locale) : null;
          return (
            <div key={w.id} className="aw-row">
              {shown?.coverUrl ? <img src={absolute(shown.coverUrl)} alt="" /> : null}
              <div className="aw-grow" onClick={() => r && onOpen(r)}>
                <div lang={shown?.lang}>
                  {shown?.title ?? w.title}
                  {r && w.version < r.latestVersion && <span className="aw-badge">{t.updateAvailable}</span>}
                </div>
                <div className="aw-card-sub">
                  v{w.version} · {formatBytes(w.bytes)}
                </div>
              </div>
              <button className="aw-btn primary" onClick={() => props.play(w.id)}>
                {t.play}
              </button>
              <button className="aw-link" onClick={() => onDelete(w.id)}>
                {t.remove}
              </button>
            </div>
          );
        })}
      </section>

      <section className="aw-section">
        <h3>{t.settings}</h3>
        <div className="aw-panel">
          <label className="aw-field">
            {t.language}
            <select value={lang} onChange={(e) => onLang(e.target.value as Locale | "auto")}>
              <option value="auto">{t.langAuto}</option>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </label>
          <div className="aw-links">
            <a className="aw-link" href={`${SITE}/privacy`} target="_blank" rel="noreferrer">
              {t.privacy}
            </a>
            <a className="aw-link" href={`${SITE}/terms`} target="_blank" rel="noreferrer">
              {t.terms}
            </a>
          </div>
          <p className="aw-note">
            {t.aboutVersion} {__APP_VERSION__}
          </p>
        </div>
      </section>
      {deleting && <DeleteAccountSheet t={t} onClose={(done) => {
        setDeleting(false);
        if (done) onDeleted();
      }} />}
    </>
  );
}

function DeleteAccountSheet({ t, onClose }: { t: Strings; onClose: (done: boolean) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.accountDelete(password);
      onClose(true);
    } catch (e) {
      setError(errorText(e, t, "deleteAccount"));
      setBusy(false);
    }
  };
  return (
    <div className="aw-sheet-mask" onClick={() => onClose(false)}>
      <div className="aw-sheet" onClick={(e) => e.stopPropagation()}>
        <h3>{t.deleteAccount}</h3>
        <p className="aw-note">{t.deleteAccountWarn}</p>
        <label className="aw-field">
          {t.password}
          <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="aw-error">{error}</p>}
        <div className="aw-actions">
          <button className="aw-btn danger" disabled={busy || !password} onClick={() => void submit()}>
            {t.deleteAccountConfirm}
          </button>
          <button className="aw-btn" onClick={() => onClose(false)}>
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
}

function Auth({ t, mode, onSwitch, onBack, onDone }: {
  t: Strings;
  mode: "login" | "register";
  onSwitch: (m: "login" | "register") => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = mode === "login" ? await api.login({ username, password }) : await api.register({ username, password, nickname: undefined });
      setToken(res.accessToken);
      onDone();
    } catch (e) {
      setError(errorText(e, t, mode === "login" ? "login" : "register"));
      setBusy(false);
    }
  };
  return (
    <>
      <header className="aw-top">
        <button className="aw-back" onClick={onBack}>
          ‹ {t.back}
        </button>
      </header>
      <main className="aw-body">
        <h2>{mode === "login" ? t.login : t.register}</h2>
        <p className="aw-note">{t.cloudSaveHint}</p>
        <label className="aw-field">
          {t.username}
          <input autoCapitalize="none" autoCorrect="off" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="aw-field">
          {t.password}
          <input type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="aw-error">{error}</p>}
        <div className="aw-actions">
          <button className="aw-btn primary" disabled={busy || !username || !password} onClick={() => void submit()}>
            {mode === "login" ? t.login : t.register}
          </button>
          <button className="aw-link" onClick={() => onSwitch(mode === "login" ? "register" : "login")}>
            {mode === "login" ? t.noAccount : t.haveAccount}
          </button>
        </div>
      </main>
    </>
  );
}

function Blocked({ t, blocks, onBack, onChanged }: { t: Strings; blocks: BlockedUser[]; onBack: () => void; onChanged: () => void }) {
  return (
    <>
      <header className="aw-top">
        <button className="aw-back" onClick={onBack}>
          ‹ {t.back}
        </button>
        <h1 style={{ fontSize: 17 }}>{t.blockedList}</h1>
      </header>
      <main className="aw-body">
        {blocks.length === 0 && <p className="aw-note">{t.noBlocked}</p>}
        {blocks.map((b) => (
          <div key={b.userId} className="aw-row">
            <div className="aw-grow">{b.nickname}</div>
            <button
              className="aw-btn"
              onClick={async () => {
                await api.blockRemove(b.userId);
                onChanged();
              }}
            >
              {t.unblock}
            </button>
          </div>
        ))}
      </main>
    </>
  );
}
