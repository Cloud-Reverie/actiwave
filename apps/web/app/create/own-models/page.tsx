"use client";

/**
 * 创作端 · 自带模型(ADR-092):把创作者自己电脑上的 OpenAI Codex 接进来,为本人的作品生成文字和图片,
 * 用的是创作者自己 ChatGPT 套餐的额度,不扣平台点数。所在套餐开了「自带模型」功能才有这一页的内容。
 * 未连接:说明、使用前提、能用在哪里、运作方式和安全说明,「连接我的 Codex」打开连接弹层。
 * 已连接:这台电脑(一个账号同时只连一台)、断开、两项使用设置,右侧本月使用和最近任务。
 */
import { useState, type ReactNode } from "react";
import type { CodexLinkDevice, CodexLinkStatus } from "@actiwave/api";
import { useCodexLinkDisconnect, useCodexLinkStatus, useCodexLinkActivity, useCreatorCredits } from "@actiwave/api/react";
import { Loading } from "@/components/loading";
import { Modal } from "@/components/modal";
import { chatgptPlanLabel, osLabel } from "@/lib/codex-link";
import { stamp } from "@/lib/usage-format";
import { Activity } from "./activity";
import { ConnectDialog } from "./connect-dialog";
import { UseSettings } from "./use-settings";

const CODEX_DOCS = "https://developers.openai.com/codex/quickstart";

const USES: { group: string; items: string[]; off?: boolean }[] = [
  { group: "文字", items: ["写视频提示词", "写画面提示词", "设定集", "新建向导", "作品翻译"] },
  { group: "图片", items: ["首帧", "AI 图片节点", "人物与场景图组"] },
  { group: "小秘书", items: ["对话", "她发起的文字和图片任务"] },
  { group: "不支持", items: ["视频", "配音"], off: true },
];

function CodexBadge() {
  return (
    <span className="own-badge" aria-hidden>
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
        <path d="m7.5 10 2.5 2-2.5 2M12 14.5h4" />
      </svg>
    </span>
  );
}

function PlanLine() {
  const plan = useCreatorCredits().data?.plan;
  return plan ? <span className="own-plan-line">此功能由你的套餐「{plan.name}」提供。</span> : null;
}

function CardHead({ right, sub }: { right: ReactNode; sub: string }) {
  return (
    <div className="own-card-head">
      <CodexBadge />
      <div className="own-card-title">
        <div>
          <b>我电脑上的 Codex</b>
          <span className="ai-chip self">实验功能</span>
        </div>
        <span>{sub}</span>
      </div>
      {right}
    </div>
  );
}

function Unconnected({ onConnect }: { onConnect: () => void }) {
  return (
    <section className="usage-card own-card own-main">
      <CardHead sub="OpenAI Codex 命令行工具 · 使用你的 ChatGPT 套餐" right={<span className="ai-status off">未连接</span>} />
      <p className="own-intro">
        连接后，平台会把你作品中的文字和图片任务发送到你的电脑，由你电脑上的 Codex 使用你的 ChatGPT 套餐完成，结果传回作品。连接只需把一段话发给你的 Codex，由它完成安装。
      </p>
      <h3>使用前提</h3>
      <ol className="own-needs">
        <li>
          <b>一台 macOS 电脑</b>
          <span>目前只支持 macOS，Windows 和 Linux 稍后开放。</span>
        </li>
        <li>
          <b>电脑上已安装 Codex，并已使用 ChatGPT 账号登录</b>
          <span>命令行、桌面应用或编辑器插件均可；连接时由你的 Codex 自己完成检查和安装。</span>
        </li>
        <li>
          <b>生成图片需要 ChatGPT 付费套餐（如 Plus、Pro）</b>
          <span>不支持图片的套餐仍可生成文字。</span>
        </li>
        <li>
          <b>生成时电脑保持开机、联网</b>
          <span>连接器在后台运行、登录电脑后自动启动，无需打开任何窗口。</span>
        </li>
      </ol>
      <h3>可用于</h3>
      <div className="own-uses">
        {USES.map((u) => (
          <div key={u.group} className="own-use">
            <span>{u.group}</span>
            <div>
              {u.items.map((item) => (
                <span key={item} className={`own-use-chip${u.off ? " off" : ""}`}>
                  {item}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="own-terms" role="note">
        使用你自己的 ChatGPT 账号额度，受 OpenAI 服务条款和用量限制约束。仅用于你本人的作品，不可分享给他人使用。图片生成较慢，每张约 30 秒至 2 分钟。
      </p>
      <div className="own-actions">
        <button type="button" className="btn btn-primary" onClick={onConnect}>
          连接我的 Codex
        </button>
        <a className="btn btn-ghost" href={CODEX_DOCS} target="_blank" rel="noreferrer">
          如何安装 Codex
        </a>
        <PlanLine />
      </div>
    </section>
  );
}

function HowItWorks() {
  const nodes: [string, string, string][] = [
    ["创作中心（本网页）", "你在作品里点击生成", "平台把任务排给你的电脑"],
    ["凌波平台", "记录任务，检查返回的结果", "连接器从你的电脑主动连到平台，取回任务"],
    ["你电脑上的连接器", "后台运行，在空白的临时文件夹中调用 Codex", "Codex 使用你的 ChatGPT 账号生成"],
    ["Codex · 你的 ChatGPT 套餐", "结果经连接器传回作品", ""],
  ];
  return (
    <>
      <section className="usage-card own-card">
        <h2>运作方式</h2>
        <div className="own-flow">
          {nodes.map(([title, sub, arrow], i) => (
            <div key={title}>
              <div className={`own-flow-node${i >= 2 ? " mine" : ""}`}>
                <b>{title}</b>
                <span>{sub}</span>
              </div>
              {arrow && <div className="own-flow-arrow">↓ {arrow}</div>}
            </div>
          ))}
        </div>
      </section>
      <section className="usage-card own-card">
        <h2>安全说明</h2>
        <ul className="own-safe">
          <li>连接由你的电脑主动发起，无需开放端口，网页也不会访问你的电脑。</li>
          <li>只接收你本人作品的文字和图片任务，连接器不运行其他命令。除了自己的目录，它只读取 Codex 配置里 MCP 服务的名字（用来在任务里关掉它们）和全局 AGENTS.md 的大小，不读写你电脑上的其他文件。</li>
          <li>连接器会自动更新到凌波发布的新版本：核对校验值后才换上，新版有问题会自动退回旧版。</li>
          <li>不读取、不上传你的 ChatGPT 登录信息。</li>
          <li>Codex 会在你电脑的 ~/.codex/generated_images 里自己留一份生成的图片，平台不会删除它，需要时可以自行清理。</li>
          <li>随时可在本页断开，电脑上的连接器会自动停止并卸下。</li>
        </ul>
      </section>
    </>
  );
}

function DeviceCard({ device, onDisconnect }: { device: CodexLinkDevice; onDisconnect: () => void }) {
  const recent = useCodexLinkActivity().data?.recent[0];
  const parts = [osLabel(device.os), `Codex ${device.codexVersion}`, chatgptPlanLabel(device.planType), `连接器 ${device.linkVersion}（后台运行）`];
  if (!device.online) parts.push(`最近在线 ${stamp(device.lastSeenAt)}`);
  else if (recent) parts.push(`最近任务 ${stamp(recent.createdAt)}`);
  return (
    <div className="own-device">
      <span className="own-device-icon" aria-hidden>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4.5" y="5" width="15" height="10.5" rx="1.5" />
          <path d="M2.5 19h19" />
        </svg>
      </span>
      <div className="own-device-text">
        <div>
          <b>{device.name}</b>
          <span className={`ai-status ${device.online ? "ok" : "off"}`}>{device.online ? "在线" : "离线"}</span>
        </div>
        <span>{parts.join(" · ")}</span>
      </div>
      <button type="button" className="btn btn-danger btn-sm" onClick={onDisconnect}>
        断开
      </button>
    </div>
  );
}

function Connected({ status, device, onConnect }: { status: CodexLinkStatus; device: CodexLinkDevice; onConnect: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const disconnect = useCodexLinkDisconnect();
  return (
    <section className="usage-card own-card own-main">
      <CardHead
        sub="一个账号同时连接一台电脑；连接新电脑后，原来的会自动断开"
        right={<span className="ai-chip creator">已连接</span>}
      />
      <DeviceCard device={device} onDisconnect={() => setConfirm(true)} />
      {device.outdated && (
        <p className="own-warn" role="alert">
          这台电脑上的连接器版本太旧（{device.linkVersion}，至少需要 {status.link.minVersion}），暂时收不到任务。连接器会自动更新；如果几分钟后仍是这样，请点「重新连接」，把新的一段话发给 Codex。
        </p>
      )}
      {!device.online && !device.outdated && (
        <p className="own-warn" role="status">
          电脑现在离线。交给它的任务不会自动改用平台模型，会先询问你。请确认电脑已开机、联网，连接器会自动重新连上。
        </p>
      )}
      {device.agentsMdBytes != null && (
        <p className="own-note" role="note">
          这台电脑的 Codex 设有全局说明（Codex 目录下的 AGENTS.md），它会一并影响写出的文字和图片。如果结果的语言或风格不符合预期，可以先检查这个文件。凌波不读取它的内容。
        </p>
      )}
      <div className="own-device-actions">
        <button type="button" className="link-btn" onClick={onConnect}>
          {device.outdated ? "重新连接" : "换一台电脑"}
        </button>
        <span>断开后，电脑上的连接器会自动停止并卸下。</span>
      </div>
      <h3>使用设置</h3>
      <UseSettings status={status} device={device} />
      <p className="own-note" role="note">
        你的电脑离线、ChatGPT 额度用完或生成失败时，不会自动改用平台模型：会先提示你，由你决定改用平台模型或稍后重试。
      </p>
      <div className="own-actions end">
        <PlanLine />
      </div>
      {confirm && (
        <Modal title={`断开「${device.name}」？`} onClose={() => setConfirm(false)}>
          <p>断开后，这台电脑上的连接器会自动停止并卸下，正在进行的任务会取消。以后要再用，重新连接即可。</p>
          {disconnect.error && (
            <p className="form-error" role="alert">
              {disconnect.error.message}
            </p>
          )}
          <div className="slot-confirm-actions">
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(false)}>
              取消
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={disconnect.isPending}
              onClick={() => disconnect.mutate(undefined, { onSuccess: () => setConfirm(false) })}
            >
              断开
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}

export default function OwnModelsPage() {
  const status = useCodexLinkStatus({ pollMs: 30_000 });
  const [connecting, setConnecting] = useState(false);
  const data = status.data;
  const device = data?.device ?? null;
  return (
    <div className="own-page">
      <div className="admin-bar">
        <h1>自带模型</h1>
      </div>
      <p className="own-lead">把你自己的 AI 账号接入创作中心，为你本人的作品生成文字和图片。使用的是你自己账号的额度，不扣除平台点数。</p>
      {status.error && (
        <p className="form-error" role="alert">
          {status.error.message}
        </p>
      )}
      {!data ? (
        status.isLoading && <Loading />
      ) : !data.allowed ? (
        <section className="usage-card own-card own-main">
          <CardHead sub="OpenAI Codex 命令行工具 · 使用你的 ChatGPT 套餐" right={null} />
          <p className="own-intro">你的套餐还没有包含「自带模型」。开通后，可以把你电脑上的 Codex 接入创作中心，为你本人的作品生成文字和图片，不扣平台点数。</p>
        </section>
      ) : (
        <div className="own-grid">
          {device ? <Connected status={data} device={device} onConnect={() => setConnecting(true)} /> : <Unconnected onConnect={() => setConnecting(true)} />}
          <aside className="own-aside">{device ? <Activity /> : <HowItWorks />}</aside>
        </div>
      )}
      {connecting && <ConnectDialog onClose={() => setConnecting(false)} />}
    </div>
  );
}
