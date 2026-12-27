import { exit, onBackButtonPress } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ActiwavePlayer, createLocalStorageSaveStorage } from "@actiwave/runtime-react";
import type { PlayBundle } from "@actiwave/runtime-core";
import { useCallback, useEffect, useState } from "react";
import { LibraryApp } from "./app/LibraryApp";
import { resolveLocale } from "./app/i18n";
import type { OpenedWork } from "./app/native";
import { inTauri, previewBase, rewriteBundle } from "./media";
import { runSelfTest, type SelfTestReport } from "./selftest";

interface AppInfo {
  mode: "single" | "library";
  platform: string;
  title?: string;
  steam?: string;
  selftest: boolean;
  autoWork?: string;
}

async function openBundled(): Promise<OpenedWork> {
  const raw = await invoke<PlayBundle>("load_bundle");
  const manifest = await invoke<{ projectId: string; version: number }>("current_manifest");
  return { projectId: manifest.projectId, version: manifest.version, bundle: rewriteBundle(raw) };
}

/**
 * 壳层入口(ADR-047):
 * - single:单作品 App(电脑端、安卓 APK),启动即播放(可带诊断与自检)
 * - library:移动端作品库 App(ADR-049)
 * - 浏览器预览(不在 Tauri 里):从 ?content= 指向的内容包服务读取,调播放器用
 */
export function App() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [opened, setOpened] = useState<OpenedWork | null>(null);
  const [report, setReport] = useState<SelfTestReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri) {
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
        if (i.mode === "single") {
          const o = await openBundled();
          setOpened(o);
          if (i.selftest) setReport(await runSelfTest(o.bundle));
        }
      })
      .catch((e) => setError(String(e)));
  }, []);

  // 安卓单作品(ADR-099):返回键交给播放器(先关浮层,再问要不要退出),标题画面上再按就退出;电脑端用窗口自己的关闭
  const androidGame = info?.mode === "single" && info.platform === "android";
  useEffect(() => {
    if (!androidGame) return;
    const pressed = onBackButtonPress(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "GoBack", cancelable: true })));
    return () => void pressed.then((l) => l.unregister());
  }, [androidGame]);
  const onExit = useCallback(() => void exit(0).catch(() => undefined), []);

  const onAutoOpened = useCallback((o: OpenedWork) => void runSelfTest(o.bundle).catch(() => undefined), []);
  // 单作品:窗口标题跟着作品显示的语言走(ADR-074 第 5 期;启动时 Rust 先用原文标题)
  const onTitleChange = useCallback((title: string) => {
    if (inTauri) void getCurrentWindow().setTitle(title).catch(() => undefined);
  }, []);

  if (error) return <Center>出错:{error}</Center>;
  if (!info) return null;

  if (info.mode === "library") return <LibraryApp autoWork={info.autoWork} onAutoOpened={onAutoOpened} />;

  if (!opened) return null;
  return (
    <>
      <ActiwavePlayer
        bundle={opened.bundle}
        locale={resolveLocale()}
        saveStorage={createLocalStorageSaveStorage(opened.projectId, `v${opened.version}`)}
        onTitleChange={onTitleChange}
        onExit={androidGame ? onExit : undefined}
      />
      {/* 诊断面板是开发与排障工具：只在自检模式（AW_SELFTEST=1 或数据目录有 selftest 文件）与浏览器预览里出现，玩家看不到 */}
      {info.selftest || info.platform === "browser" ? (
        <Diag info={info} report={report} onSelfTest={async () => setReport(await runSelfTest(opened.bundle))} />
      ) : null}
    </>
  );
}

function Diag({ info, report, onSelfTest }: { info: AppInfo; report: SelfTestReport | null; onSelfTest: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ position: "fixed", right: 8, bottom: 8, zIndex: 9999, fontSize: 11, maxWidth: 420 }}>
      <button onClick={() => setOpen(!open)} style={{ opacity: 0.25 }}>
        诊断
      </button>
      {open && (
        <pre style={{ background: "rgba(0,0,0,.85)", padding: 8, maxHeight: 300, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {`模式 ${info.mode} · 平台 ${info.platform}\nSteam: ${info.steam ?? "未启用"}\n`}
          {report ? (
            `媒体 ${report.media.filter((m) => m.ok).length}/${report.media.length}\n有声自动播放:${report.autoplayWithSound}\n静音自动播放:${report.autoplayMuted}\nA/B:${report.abSwap}\n失败:${report.media
              .filter((m) => !m.ok)
              .map((m) => m.detail)
              .join("; ")}`
          ) : (
            <button onClick={onSelfTest}>运行自检</button>
          )}
        </pre>
      )}
    </div>
  );
}

function Center({ children }: { children: React.ReactNode }) {
  return <div style={{ display: "grid", placeItems: "center", height: "100%" }}>{children}</div>;
}
