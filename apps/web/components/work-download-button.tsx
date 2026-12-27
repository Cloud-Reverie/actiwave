"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { exportFileName, type WorkDownload } from "@actiwave/api";

/**
 * 消费端「下载 App」按钮 + 平台弹层:每平台一行,有产物(最新 done 导出)点亮可下载,
 * 未上线平台置灰「敬请期待」。现阶段 Mac、Windows、安卓有产物;后续 target 上线即自动点亮。
 * 弹层必须 portal 到 body:.work-card:hover 带 transform,会让卡内 fixed 元素
 * 以卡片为 containing block(弹层被钉进卡片里),portal 挂 body 才能真正全屏居中。
 */

const PLATFORMS = [
  { target: "macos-app", label: "macOS", desc: "Mac 应用（.app.zip）" },
  { target: "windows-app", label: "Windows", desc: "Windows 应用（.zip，解压运行）" },
  { target: "android-app", label: "Android", desc: "APK 安装包（安卓 7 以上）" },
  { target: "steam", label: "Steam", desc: "Steam 版" },
  { target: "ios", label: "iOS", desc: "App Store" },
] as const;

function formatMB(bytes: number): string {
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

/**
 * Mac 包暂为 ad-hoc 签名(未公证,ADR-069):浏览器下载会带隔离属性,macOS 15 起提示「已损坏,无法打开」,
 * 右键 → 打开 与系统设置里的「仍要打开」都不再可用,只能清除隔离属性。
 * 让玩家复制命令前缀、把 App 拖进终端补全路径,不依赖下载目录与 App 名。接入 Developer ID 公证后删掉这段。
 */
const MAC_UNQUARANTINE = "xattr -cr ";

function MacOpenNote() {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(MAC_UNQUARANTINE).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="dl-note">
      <p>macOS 首次打开如提示「已损坏，无法打开」：解压后先把 App 拖到「应用程序」，然后</p>
      <ol>
        <li>
          打开「终端」，粘贴 <code>{MAC_UNQUARANTINE.trim()}</code>（末尾带空格）
          <button type="button" className="dl-copy" onClick={copy}>
            {copied ? "已复制" : "复制"}
          </button>
        </li>
        <li>把 App 图标拖进终端窗口，按回车，再双击打开即可。</li>
      </ol>
    </div>
  );
}

export function WorkDownloadButton({ title, downloads }: { title: string; downloads: WorkDownload[] }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const mac = downloads.find((d) => d.target === "macos-app");
  const win = downloads.find((d) => d.target === "windows-app");
  const android = downloads.find((d) => d.target === "android-app");

  return (
    <>
      <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)}>
        下载 App
      </button>
      {open &&
        createPortal(
          <div className="dl-mask" role="presentation" onClick={() => setOpen(false)}>
            <div
              className="dl-modal"
              role="dialog"
              aria-modal="true"
              aria-label={`下载《${title}》`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="dl-modal-head">
                <h4>下载《{title}》</h4>
                <button type="button" className="dl-close" aria-label="关闭" onClick={() => setOpen(false)}>
                  ✕
                </button>
              </div>
              <ul className="dl-list">
                {PLATFORMS.map((p) => {
                  const d = downloads.find((x) => x.target === p.target);
                  return (
                    <li key={p.target} className={d ? "dl-row" : "dl-row off"}>
                      <div className="dl-row-info">
                        <span className="dl-row-label">{p.label}</span>
                        <span className="dl-row-desc">{d ? `v${d.version} · ${p.desc}` : p.desc}</span>
                      </div>
                      {d ? (
                        <a className="dl-row-action" href={d.url} download={exportFileName(title, d.target)}>
                          下载{d.sizeBytes != null ? ` · ${formatMB(d.sizeBytes)}` : ""}
                        </a>
                      ) : (
                        <span className="dl-row-action dim">敬请期待</span>
                      )}
                    </li>
                  );
                })}
              </ul>
              {mac && (
                <MacOpenNote />
              )}
              {win && (
                <p className="dl-note">Windows 版解压后运行其中的 exe；未签名时如提示「已保护你的电脑」，点「更多信息 → 仍要运行」。</p>
              )}
              {android && (
                <p className="dl-note">Android 版下载后点开安装；手机不让装时，按提示允许安装未知来源的应用。以后装新版本，存档还在。</p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
