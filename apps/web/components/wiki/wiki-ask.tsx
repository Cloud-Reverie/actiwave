"use client";

/**
 * Wiki 里的「问小秘书」(ADR-093):这个账号能用小秘书时才显示。
 * 有正在做的作品时,小秘书跟着那部作品,能查是哪一拍的问题;没有作品时只回答平台怎么用。
 */
import { useAssistantStatus } from "@actiwave/api/react";
import { AssistantHost } from "@/components/assistant/assistant-dock";
import { PersonaAvatar } from "@/components/assistant/assistant-parts";
import { assistantDock } from "@/lib/assistant-dock";
import { useCurrentWork, useSignedIn } from "./current-work";

const useAsk = () => useAssistantStatus(useSignedIn()).data;

export function WikiAssistant() {
  const signedIn = useSignedIn();
  const current = useCurrentWork();
  return signedIn ? <AssistantHost projectId={current?.work.id ?? null} /> : null;
}

/** 首页最下面那一条 */
export function AskBand() {
  const status = useAsk();
  const current = useCurrentWork();
  if (!status?.enabled) return null;
  return (
    <section className="wiki-ask-band">
      <PersonaAvatar persona={status.persona} size={38} />
      <div>
        <b>没找到？问小秘书</b>
        <p>{current ? "先翻一遍 Wiki，再结合你的作品回答，并告诉你答案出自哪一篇。" : "先翻一遍 Wiki 再回答，并告诉你答案出自哪一篇。"}</p>
      </div>
      <button type="button" className="btn btn-secondary" onClick={() => assistantDock.setOpen(true)}>
        问小秘书
      </button>
    </section>
  );
}

/** 文章右边(窄屏在文章下面)的小卡片 */
export function AskCard() {
  const status = useAsk();
  const current = useCurrentWork();
  if (!status?.enabled) return null;
  return (
    <section className="wiki-ask-card">
      <h2>
        <PersonaAvatar persona={status.persona} size={26} />
        还没解决？
      </h2>
      <p>{current ? "小秘书能看到你的作品，可以帮你查是哪一拍的问题。" : "把你遇到的情况告诉小秘书，它会翻一遍 Wiki 再回答。"}</p>
      <button type="button" className="btn btn-secondary" onClick={() => assistantDock.setOpen(true)}>
        问小秘书
      </button>
    </section>
  );
}

/** 手机:文章底部固定的一个按钮 */
export function AskBar() {
  const status = useAsk();
  if (!status?.enabled) return null;
  return (
    <div className="wiki-ask-bar">
      <button type="button" className="btn btn-secondary" onClick={() => assistantDock.setOpen(true)}>
        <PersonaAvatar persona={status.persona} size={26} />
        还没解决，问小秘书
      </button>
    </div>
  );
}
