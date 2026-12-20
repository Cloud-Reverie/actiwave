"use client";

/**
 * 小秘书用我的 Codex(接入我的 Codex 第四期,ADR-092,设计稿「小秘书：使用你的 Codex」):
 * 面板顶部的标记和它的菜单(只切换这次对话),以及电脑没连上、Codex 没做成时停下来询问的卡片。
 * 不会自动改用平台模型:换不换由创作者在卡片上点。
 */
import { type AssistantRun, type AssistantStatus } from "@actiwave/api";
import Link from "next/link";
import { effortLabel } from "@/lib/codex-link";

export type AssistantCodex = NonNullable<AssistantStatus["codex"]>;
export type ModelRoute = "local" | "platform";

/** 这次对话实际用哪边:对话自己选过的;没选过按「小秘书默认使用我的 Codex」,用不了时是平台模型(和服务端 assistantRoute 一致) */
export function effectiveRoute(codex: AssistantCodex, chosen: ModelRoute | null): ModelRoute {
  return chosen ?? (codex.defaultOn && !codex.problem ? "local" : "platform");
}

/** 我的 Codex 没做成的一轮:stopReason 是 local_ 加原因 */
export function localFailure(run: AssistantRun): string | null {
  return run.status === "failed" && run.stopReason?.startsWith("local_") ? run.stopReason.slice("local_".length) : null;
}

const Plug = ({ off }: { off?: boolean }) => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {off ? (
      <>
        <path d="M9 7V3M15 7V3" />
        <path d="M7 7h10v4a5 5 0 0 1-5 5 5 5 0 0 1-5-5Z" />
        <path d="M12 16v5" />
        <path d="M3 3l18 18" />
      </>
    ) : (
      <>
        <path d="M9 7V3M15 7V3" />
        <path d="M7 7h10v4a5 5 0 0 1-5 5 5 5 0 0 1-5-5Z" />
        <path d="M12 16v5" />
      </>
    )}
  </svg>
);

/** 顶部标记:我的 Codex(紫)、电脑没连上或用不了(红)、平台模型(灰)。点开切换这次对话 */
export function RouteChip({ codex, route, open, onToggle }: { codex: AssistantCodex; route: ModelRoute; open: boolean; onToggle: () => void }) {
  const tone = route === "platform" ? "platform" : codex.problem || !codex.online ? "down" : "local";
  const text = route === "platform" ? "平台模型" : codex.problem ? "Codex 不可用" : codex.online ? "我的 Codex" : "Codex 未连接";
  const title =
    route === "platform"
      ? "这次对话使用平台模型，从秘书池扣点数"
      : codex.problem
        ? `我的 Codex 用不了：${codex.problem}`
        : codex.online
          ? `这次对话使用你电脑上的 Codex（${codex.device ?? "本机"}），不扣点数`
          : `这次对话使用你的 Codex，但电脑「${codex.device ?? "本机"}」现在没有连上`;
  return (
    <button type="button" className={`asst-route-chip ${tone}`} title={title} aria-haspopup="menu" aria-expanded={open} onClick={onToggle}>
      {route === "local" && <Plug off={tone === "down"} />}
      <span>{text}</span>
      <span className="asst-route-caret" aria-hidden>
        ⌄
      </span>
    </button>
  );
}

/** 标记的菜单:这次对话用我的 Codex 还是平台模型 */
export function RouteMenu({ codex, route, busy, onPick }: { codex: AssistantCodex; route: ModelRoute; busy: boolean; onPick: (route: ModelRoute) => void }) {
  const localText = `${codex.model ?? "Codex 默认模型"} · 思考强度：${effortLabel(codex.effort)} · 不扣点数`;
  return (
    <div className="asst-pop asst-route-menu" role="menu" aria-label="这次对话使用的模型">
      <p className="asst-pop-head">这次对话使用</p>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={route === "local"}
        disabled={busy || (!!codex.problem && route !== "local")}
        className={`asst-mode${route === "local" ? " current" : ""}`}
        onClick={() => onPick("local")}
      >
        <span className="asst-mode-radio" aria-hidden />
        <span className="asst-mode-text">
          <strong>我的 Codex（本机）</strong>
          <span>{codex.problem ? codex.problem : localText}</span>
          {!codex.problem && !codex.online && <span className="asst-route-warn">电脑「{codex.device ?? "本机"}」现在没有连上</span>}
        </span>
      </button>
      <button
        type="button"
        role="menuitemradio"
        aria-checked={route === "platform"}
        disabled={busy}
        className={`asst-mode${route === "platform" ? " current" : ""}`}
        onClick={() => onPick("platform")}
      >
        <span className="asst-mode-radio" aria-hidden />
        <span className="asst-mode-text">
          <strong>平台模型</strong>
          <span>从秘书池扣点数</span>
        </span>
      </button>
      <div className="asst-pop-sep" />
      <p className="asst-pop-foot">
        只影响这次对话，下一条消息起生效。新对话按「自带模型」页的默认设置。
        <Link href="/create/own-models">修改默认设置 →</Link>
      </p>
    </div>
  );
}

/**
 * 我的 Codex 没做成,对话停下来问:改用平台模型继续(只这次对话),或重试。
 * 用不了(套餐不含、平台暂停、没连电脑)时重试没有意义,只给改用平台模型。
 */
export function LocalFailCard({
  run,
  reason,
  personaName,
  busy,
  onPlatform,
  onRetry,
}: {
  run: AssistantRun;
  reason: string;
  personaName: string;
  busy: boolean;
  onPlatform: () => void;
  onRetry: () => void;
}) {
  const offline = reason === "offline" || reason === "lost";
  const said = (run.error ?? "").replace(/^我的 Codex[：:]\s*/, "").replace(/^我的 Codex 用不了[：:]\s*/, "");
  const text = offline
    ? "小秘书正在使用你的 Codex，但你的电脑未连接（可能已关机或断网）。你的消息已保留，没有扣点数。"
    : reason === "disabled"
      ? `小秘书这次对话设为使用你的 Codex，但现在用不了：${said || "「我的 Codex」现在用不了。"}你的消息已保留，没有扣点数。`
      : `小秘书正在使用你的 Codex，但这一步没有完成：${said || "Codex 出错了。"}你的消息已保留，没有扣点数。`;
  return (
    <div className="asst-local-fail" role="status">
      <p className="asst-local-fail-title">
        <Plug off />
        {personaName}暂时无法回复
      </p>
      <p>{text}</p>
      <div className="asst-state-actions">
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={onPlatform}>
          改用平台模型继续
        </button>
        {reason !== "disabled" && (
          <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={onRetry}>
            重试
          </button>
        )}
      </div>
      <p className="asst-local-fail-note">改用平台模型只影响这次对话，从秘书池扣除。想一直使用平台模型，可在「自带模型」页关闭「小秘书默认使用我的 Codex」。</p>
    </div>
  );
}
