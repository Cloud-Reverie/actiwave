"use client";

/**
 * 顶栏的小秘书入口(设计稿「入口按钮的几种样子」):放在「开始创作」左边,只在作品里显示,小秘书没开放时不显示。
 * 面板打开时高亮;收起后她还在干活显示转圈;有结果等你看显示小圆点。手机只留头像。
 */
import { PERSONAS } from "@actiwave/api";
import { useAssistantStatus } from "@actiwave/api/react";
import { useEffect, useState } from "react";
import { assistantDock, useAssistantDock } from "@/lib/assistant-dock";
import { PersonaAvatar, Spinner } from "./assistant-parts";

export function AssistantEntry() {
  const status = useAssistantStatus();
  const dock = useAssistantDock();
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);
  if (!status.data?.enabled) return null;
  const persona = PERSONAS[status.data.persona];
  const key = mac ? "⌘J" : "Ctrl+J";
  return (
    <button
      type="button"
      className={`asst-entry${dock.open ? " open" : ""}`}
      aria-pressed={dock.open}
      aria-label={`小秘书(${key})${dock.busy && !dock.open ? ",正在回答" : ""}${dock.waiting && !dock.open ? ",有新回答" : ""}`}
      title={dock.open ? `收起小秘书(${key})` : `打开小秘书(${key})`}
      onClick={() => assistantDock.toggle()}
    >
      <span className="asst-entry-avatar">
        <PersonaAvatar persona={persona} size={24} />
        {dock.waiting && !dock.open && <span className="asst-entry-dot" aria-hidden />}
      </span>
      <span className="asst-entry-label">小秘书</span>
      {dock.busy && !dock.open ? <Spinner /> : <kbd className="asst-entry-key">{key}</kbd>}
    </button>
  );
}
