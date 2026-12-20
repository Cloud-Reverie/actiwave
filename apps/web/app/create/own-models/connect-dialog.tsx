"use client";

/**
 * 连接我的 Codex(ADR-092):生成一次性口令和一段话,创作者复制给自己电脑上的 Codex,由 Codex 运行安装命令。
 * 弹层每 2 秒看一次有没有新电脑连上;连上后换成「已连接」:核对电脑(不是自己的可立即断开),选择用在哪里。
 * 口令 10 分钟内有效、只能用一次;重新生成会让旧口令作废。也可以展开「手动连接方法」自己在终端运行命令。
 */
import { useEffect, useRef, useState } from "react";
import type { CodexLinkConnect } from "@actiwave/api";
import { useCodexLinkConnect, useCodexLinkDisconnect, useCodexLinkStatus } from "@actiwave/api/react";
import { IconCheck } from "@/components/icons";
import { Modal } from "@/components/modal";
import { canMakeImages, chatgptPlanLabel, osLabel } from "@/lib/codex-link";
import { UseSettings } from "./use-settings";

function useCopy(): [string | null, (key: string, text: string) => void] {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  return [
    copied,
    (key, text) => {
      void navigator.clipboard?.writeText(text).then(() => {
        setCopied(key);
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => setCopied(null), 2000);
      });
    },
  ];
}

const left = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function ConnectDialog({ onClose }: { onClose: () => void }) {
  const connect = useCodexLinkConnect();
  const disconnect = useCodexLinkDisconnect();
  const [ticket, setTicket] = useState<CodexLinkConnect | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [copied, copy] = useCopy();
  /** 生成口令时已经连着的电脑:之后出现的别的电脑才算这次连上的 */
  const before = useRef<string | null | undefined>(undefined);
  const seq = useRef(0);

  const expired = !!ticket && new Date(ticket.expiresAt).getTime() <= now;
  const status = useCodexLinkStatus({ pollMs: ticket && !expired ? 2000 : undefined });
  const device = status.data?.device ?? null;
  const linked = before.current !== undefined && device && device.id !== before.current ? device : null;

  const issue = () => {
    const mine = ++seq.current;
    setError(null);
    before.current = status.data?.device?.id ?? null;
    connect.mutateAsync().then(
      (t) => {
        if (mine !== seq.current) return;
        setTicket(t);
        setNow(Date.now());
      },
      (e: unknown) => mine === seq.current && setError(e instanceof Error ? e.message : "生成连接口令失败，请重试"),
    );
  };
  // 打开时生成一次(状态读到后再生成,才知道之前连着哪台)
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !status.data) return;
    started.current = true;
    issue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.data]);
  useEffect(() => {
    if (!ticket || expired || linked) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticket, expired, linked]);

  if (linked && status.data) {
    return (
      <Modal title="连接我的 Codex" onClose={onClose} width={580}>
        <div className="own-linked">
          <div className="own-linked-head">
            <span className="own-linked-ok" aria-hidden>
              <IconCheck size={22} />
            </span>
            <div>
              <b>已连接 {linked.name}</b>
              <p>
                {osLabel(linked.os)} · Codex {linked.codexVersion} · {chatgptPlanLabel(linked.planType)}
                {canMakeImages(linked.planType) ? "（可生成文字和图片）" : "（只能生成文字）"} · 连接器在后台运行
              </p>
            </div>
          </div>
          <div className="own-linked-check">
            <span>这不是你的电脑，或不是你刚刚发起的连接？</span>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate(undefined, { onSuccess: onClose })}
            >
              立即断开
            </button>
          </div>
          <div className="own-linked-use">
            <div className="own-linked-use-head">
              <b>要用在哪里？</b>
              <span>模型和思考强度来自你的 Codex，之后可在「自带模型」页修改</span>
            </div>
            <UseSettings status={status.data} device={linked} />
            <p className="own-foot-note">都关掉也可以：只在作品中选择「我的 Codex（本机）」的地方使用。电脑离线时不会自动改用平台模型，会先询问你。</p>
          </div>
          <div className="slot-confirm-actions">
            <button type="button" className="btn btn-primary" onClick={onClose}>
              完成
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="连接我的 Codex" onClose={onClose} width={660}>
      <div className="own-connect">
        <p className="own-connect-sub">把下面这段话发给你 Mac 上的 Codex，它会帮你完成连接，约 1 分钟。目前只支持 macOS。</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <ol className="own-steps">
          <li>
            <div className="own-step-head">
              <b>复制这段话</b>
              <span>内含你的一次性连接口令</span>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={!ticket || expired}
                onClick={() => ticket && copy("paragraph", ticket.paragraph)}
              >
                {copied === "paragraph" ? "已复制" : "复制这段话"}
              </button>
            </div>
            <div className={`own-paragraph${expired ? " expired" : ""}`} aria-busy={!ticket}>
              {ticket
                ? ticket.paragraph.split("\n").map((line, i) =>
                    line.trim().startsWith("npx ") ? (
                      <code key={i}>{line.trim()}</code>
                    ) : (
                      <p key={i}>{line || " "}</p>
                    ),
                  )
                : <p className="own-dim">正在生成连接口令…</p>}
            </div>
          </li>
          <li>
            <div className="own-step-head">
              <b>发给你电脑上的 Codex</b>
            </div>
            <p className="own-step-note">命令行、桌面应用或编辑器插件里的 Codex 都可以。Codex 运行命令前会征求你的同意，同意即可。</p>
          </li>
        </ol>
        {ticket && !expired && (
          <div className="own-waiting" role="status">
            <span className="loading-spinner" aria-hidden />
            <b>正在等待你的电脑连接…</b>
            <span>连接成功后，本窗口自动更新</span>
          </div>
        )}
        {expired && (
          <div className="own-expired" role="status">
            <span>口令已过期。请重新生成，再把新的一段话发给 Codex。</span>
            <button type="button" className="btn btn-primary btn-sm" disabled={connect.isPending} onClick={issue}>
              重新生成口令
            </button>
          </div>
        )}
        {manual && ticket && (
          <div className="own-manual">
            <p>也可以自己在电脑的终端里运行下面这条命令（需要 Node.js 20 或更新版本），看到「已接入凌波」即可：</p>
            <div className="own-manual-cmd">
              <code>{ticket.command}</code>
              <button type="button" className="btn btn-secondary btn-sm" disabled={expired} onClick={() => copy("command", ticket.command)}>
                {copied === "command" ? "已复制" : "复制命令"}
              </button>
            </div>
          </div>
        )}
        <div className="own-connect-foot">
          <span>
            口令 10 分钟内有效、只能使用一次，请勿发给他人。
            {ticket && !expired && <span className="own-dim">（还剩 {left(new Date(ticket.expiresAt).getTime() - now)}）</span>}
          </span>
          {!expired && (
            <button type="button" className="link-btn" disabled={connect.isPending} onClick={issue}>
              重新生成口令
            </button>
          )}
          <button type="button" className="link-btn" onClick={() => setManual((v) => !v)} aria-expanded={manual}>
            {manual ? "收起手动连接方法" : "手动连接方法"}
          </button>
        </div>
        <div className="slot-confirm-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </Modal>
  );
}
