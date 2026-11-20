import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ActiwavePlayer, createLocalStorageSaveStorage } from "@actiwave/runtime-react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { useCallback, useEffect, useState } from "react";
import { inTauri, previewBase, rewriteBundle } from "./media";
import { runSelfTest, type SelfTestReport } from "./selftest";

const SITE = "https://actiwave.ai";

interface AppInfo { mode: "single" | "library"; platform: string; title?: string; steam?: string; selftest: boolean; autoWork?: string }
interface RemoteWork { id: string; title: string; coverUrl?: string; synopsis?: string }
interface LocalWork { id: string; title: string; version: number; bytes: number; files: number }
interface Opened { projectId: string; version: number; bundle: PlayBundle }

async function openCurrent(): Promise<Opened> {
  const t0 = performance.now();
  const raw = await invoke<PlayBundle>("load_bundle");
  const manifest = await invoke<{ projectId: string; version: number }>("current_manifest");
  console.log(`[timing] load_bundle ${Math.round(performance.now() - t0)}ms`);
  return { projectId: manifest.projectId, version: manifest.version, bundle: rewriteBundle(raw) };
}

export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [report, setReport] = useState<SelfTestReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri) {
      // 浏览器预览:直接读静态服务器上的内容包(pnpm vite 后访问 http://localhost:1420/?content=<内容包地址>)
      void (async () => {
        const [bundle, manifest] = await Promise.all(
          ["bundle.json", "manifest.json"].map((f) => fetch(`${previewBase}/${f}`).then((r) => r.json())),
        );
        setInfo({ mode: "single", platform: "browser", selftest: false });
        setOpened({ projectId: manifest.projectId, version: manifest.version, bundle: rewriteBundle(bundle) });
      })().catch((e) => setError(`浏览器预览需要内容包服务:${e}`));
      return;
    }
    invoke<AppInfo>("app_info")
      .then(async (i) => {
        setInfo(i);
        console.log(`[timing] app_info at ${Math.round(performance.now())}ms since navigation`);
        if (i.mode === "single") {
          const o = await openCurrent();
          setOpened(o);
          if (i.selftest) setReport(await runSelfTest(o.bundle));
        }
      })
      .catch((e) => setError(String(e)));
  }, []);

  // 移动端:作品库竖屏,进入影游横屏(桌面端命令为空操作;浏览器预览不调用)
  const playing = opened !== null;
  useEffect(() => {
    if (!inTauri || !info || info.mode !== "library") return;
    void invoke("set_orientation", { landscape: playing }).catch(() => undefined);
  }, [info, playing]);

  if (error) return <Center>出错:{error}</Center>;
  if (!info) return <Center>启动中…</Center>;

  if (opened) {
    return (
      <>
        <ActiwavePlayer
          bundle={opened.bundle}
          saveStorage={createLocalStorageSaveStorage(opened.projectId, `v${opened.version}`)}
          onExit={info.mode === "library" ? () => setOpened(null) : undefined}
        />
        <Diag info={info} report={report} onSelfTest={async () => setReport(await runSelfTest(opened.bundle))} />
      </>
    );
  }
  return <Library info={info} onOpen={setOpened} onReport={setReport} />;
}

function Library({ info, onOpen, onReport }: { info: AppInfo; onOpen: (o: Opened) => void; onReport: (r: SelfTestReport) => void }) {
  const [remote, setRemote] = useState<RemoteWork[]>([]);
  const [local, setLocal] = useState<LocalWork[]>([]);
  const [progress, setProgress] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string>("");

  const refresh = useCallback(() => {
    invoke<LocalWork[]>("list_local").then(setLocal).catch((e) => setMsg(String(e)));
    invoke<RemoteWork[]>("list_remote", { site: SITE }).then(setRemote).catch((e) => setMsg(`作品目录不可用(离线?):${e}`));
  }, []);

  useEffect(() => {
    refresh();
    if (info.autoWork) {
      const id = info.autoWork;
      void (async () => {
        const t0 = performance.now();
        const w = await invoke<LocalWork>("download_work", { site: SITE, id });
        await invoke("report", { text: JSON.stringify({ download: { ...w, ms: Math.round(performance.now() - t0) } }) });
        await play(id, true);
      })().catch((e) => invoke("report", { text: JSON.stringify({ error: String(e) }) }));
    }
    const un = listen<{ id: string; done: number; total: number; bytes: number }>("download-progress", (e) => {
      const p = e.payload;
      setProgress((s) => ({ ...s, [p.id]: `${p.done}/${p.total} · ${(p.bytes / 1e6).toFixed(1)} MB` }));
    });
    return () => { void un.then((f) => f()); };
  }, [refresh]);

  const download = async (id: string) => {
    const t0 = performance.now();
    try {
      const w = await invoke<LocalWork>("download_work", { site: SITE, id });
      setMsg(`已下载《${w.title}》${w.files} 个文件 ${(w.bytes / 1e6).toFixed(1)} MB,用时 ${((performance.now() - t0) / 1000).toFixed(1)}s`);
      refresh();
    } catch (e) {
      setMsg(`下载失败:${e}`);
    }
  };
  const play = async (id: string, selftest = false) => {
    await invoke("open_work", { id });
    const o = await openCurrent();
    if (selftest) onReport(await runSelfTest(o.bundle));
    onOpen(o);
  };

  const localIds = new Set(local.map((w) => w.id));
  return (
    <div style={{ padding: "calc(12px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))", maxWidth: 820, margin: "0 auto", height: "100%", boxSizing: "border-box", overflowY: "auto" }}>
      <h2 style={{ margin: "8px 0" }}>凌波 · 作品库(原型)</h2>
      <p style={{ opacity: 0.6, fontSize: 13 }}>平台 {info.platform} · 作品来自 {SITE}</p>
      {msg && <p style={{ fontSize: 13, color: "#9fd" }}>{msg}</p>}
      <h3>已下载(可离线)</h3>
      {local.length === 0 && <p style={{ opacity: 0.6 }}>暂无</p>}
      {local.map((w) => (
        <Row key={w.id} title={`${w.title} · v${w.version} · ${(w.bytes / 1e6).toFixed(1)} MB`}>
          <button onClick={() => play(w.id)}>播放</button>
          <button onClick={() => play(w.id, true)}>自检后播放</button>
        </Row>
      ))}
      <h3>在线作品</h3>
      {remote.map((w) => (
        <Row key={w.id} title={w.title} cover={w.coverUrl}>
          <span style={{ fontSize: 12, opacity: 0.7 }}>{progress[w.id] ?? ""}</span>
          <button onClick={() => download(w.id)}>{localIds.has(w.id) ? "重新下载" : "下载"}</button>
        </Row>
      ))}
    </div>
  );
}

function Row({ title, cover, children }: { title: string; cover?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: "flex", gap: 12, alignItems: "center", padding: "10px 0", borderBottom: "1px solid #1c2430" }}>
      {cover && <img src={cover} alt="" style={{ width: 56, height: 72, objectFit: "cover", borderRadius: 6 }} />}
      <div style={{ flex: 1 }}>{title}</div>
      {children}
    </div>
  );
}

function Diag({ info, report, onSelfTest }: { info: AppInfo; report: SelfTestReport | null; onSelfTest: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: "fixed", right: 8, bottom: 8, zIndex: 9999, fontSize: 11, maxWidth: 420 }}>
      <button onClick={() => setOpen(!open)} style={{ opacity: 0.4 }}>诊断</button>
      {open && (
        <pre style={{ background: "rgba(0,0,0,.85)", padding: 8, maxHeight: 300, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {`模式 ${info.mode} · 平台 ${info.platform}\nSteam: ${info.steam ?? "未启用"}\n`}
          {report
            ? `媒体 ${report.media.filter((m) => m.ok).length}/${report.media.length}\n有声自动播放:${report.autoplayWithSound}\n静音自动播放:${report.autoplayMuted}\nA/B:${report.abSwap}\n失败:${report.media.filter((m) => !m.ok).map((m) => m.detail).join("; ")}`
            : <button onClick={onSelfTest}>运行自检</button>}
        </pre>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div style={{ display: "grid", placeItems: "center", height: "100%" }}>{children}</div>;
}
