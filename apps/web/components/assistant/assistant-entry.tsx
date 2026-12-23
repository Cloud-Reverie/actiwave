"use client";

/**
 * 顶栏的小秘书入口(设计稿「入口按钮的几种样子」):放在「开始创作」左边,挂着小秘书的页面才显示(作品里、创作端其他页、Wiki),小秘书没开放时不显示。
 * 面板打开时高亮;收起后她还在干活显示转圈;有结果等你看显示小圆点。手机只留头像。
 * 按住往下拖出顶栏就变成浮动图标(assistant-float);浮动图标被拖着时,这里显示「放回顶栏」的空位。
 */
import { useAssistantStatus } from "@actiwave/api/react";
import { useEffect, useState } from "react";
import { assistantDock, useAssistantDock } from "@/lib/assistant-dock";
import { useEntryDrag } from "./assistant-float";
import { PersonaAvatar, Spinner } from "./assistant-parts";

export function AssistantEntry() {
  const status = useAssistantStatus();
  const dock = useAssistantDock();
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);
  const persona = status.data?.persona;
  const drag = useEntryDrag(persona);
  if (!status.data?.enabled || !persona) return null;
  if (dock.placement !== "header") {
    return dock.dragging ? (
      <span className="asst-entry asst-entry-slot" aria-hidden>
        放回顶栏
      </span>
    ) : null;
  }
  const key = mac ? "⌘J" : "Ctrl+J";
  return (
    <>
      <button
        type="button"
        className={`asst-entry${dock.open ? " open" : ""}${drag.dragging ? " lifting" : ""}`}
        aria-pressed={dock.open}
        aria-label={`小秘书（${key}）${dock.busy && !dock.open ? "，正在回答" : ""}${dock.waiting && !dock.open ? "，有新回答" : ""}`}
        title={`${dock.open ? "收起" : "打开"}小秘书（${key}）· 按住向下拖动，可转为浮动图标`}
        style={drag.handlers.style}
        onPointerDown={drag.handlers.onPointerDown}
        onPointerMove={drag.handlers.onPointerMove}
        onPointerUp={drag.handlers.onPointerUp}
        onPointerCancel={drag.handlers.onPointerCancel}
        onLostPointerCapture={drag.handlers.onLostPointerCapture}
        onClickCapture={drag.handlers.onClickCapture}
        onClick={() => assistantDock.toggle()}
      >
        <span className="asst-entry-avatar">
          <PersonaAvatar persona={persona} size={24} />
          {dock.waiting && !dock.open && <span className="asst-entry-dot" aria-hidden />}
        </span>
        <span className="asst-entry-label">小秘书</span>
        {dock.busy && !dock.open ? <Spinner /> : <kbd className="asst-entry-key">{key}</kbd>}
      </button>
      {drag.ghost}
    </>
  );
}
