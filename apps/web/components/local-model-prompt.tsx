"use client";

/**
 * 「我的 Codex」这次没做成时的说明(ADR-092):任何情况下都不自动改用平台模型,先说明原因,
 * 给「改用平台模型」(注明这次大约多少点)和「重试」两个出口;ChatGPT 用量到上限时「重试」换成「稍后再试」。
 * 没完成的任务不扣点数。同时失败的几次请求共用一次回答。
 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type LocalModelChoice, type LocalModelProblem } from "@actiwave/api/client";
import { estimateText } from "@actiwave/canvas-model";
import { installLocalModelHandler } from "@/lib/local-model-ask";
import { Modal } from "./modal";

const TITLE: Record<LocalModelProblem["reason"], string> = {
  offline: "电脑未连接",
  timeout: "Codex 没有按时完成",
  quota: "ChatGPT 用量已达上限",
  codex: "Codex 出错了",
  rejected: "结果未通过检查",
  unsupported: "这台电脑做不了这件事",
  cancelled: "已取消",
  disabled: "「我的 Codex」用不了",
};

export function LocalModelPrompt() {
  const [problem, setProblem] = useState<LocalModelProblem | null>(null);
  const waiting = useRef<((choice: LocalModelChoice) => void)[]>([]);
  const finish = (choice: LocalModelChoice) => {
    waiting.current.splice(0).forEach((resolve) => resolve(choice));
    setProblem(null);
  };
  useEffect(() => {
    const uninstall = installLocalModelHandler(
      (next) =>
        new Promise<LocalModelChoice>((resolve) => {
          waiting.current.push(resolve);
          setProblem((now) => now ?? next);
        }),
    );
    return () => {
      uninstall();
      waiting.current.splice(0).forEach((resolve) => resolve("cancel"));
    };
  }, []);
  const skill = problem?.skill ?? "";
  const fallback = useQuery({
    queryKey: ["creator", "codex-link", "fallback", skill],
    queryFn: () => api.codexLinkFallback(skill),
    enabled: !!skill,
    staleTime: 60_000,
  });
  if (!problem) return null;
  const model = fallback.data?.model;
  const price = model?.estimateMpt != null ? ` · ${estimateText({ listMpt: model.estimateListMpt ?? model.estimateMpt, mpt: model.estimateMpt })}` : "";
  const noPlatform = fallback.isSuccess && !model;
  return (
    <Modal title={TITLE[problem.reason]} onClose={() => finish("cancel")}>
      <p>{problem.message.replace(/^我的 Codex：/, "")}</p>
      <p className="local-model-hint">
        不会自动改用平台模型，这次没完成的任务不扣点数。
        {model ? `改用平台模型会用「${model.name}」，按实际用量扣点数。` : noPlatform ? "这个功能现在没有可用的平台模型。" : ""}
      </p>
      <div className="slot-confirm-actions">
        <button type="button" className="btn btn-secondary" disabled={noPlatform} onClick={() => finish("platform")}>
          改用平台模型{price}
        </button>
        {problem.reason === "quota" ? (
          <button type="button" className="btn btn-secondary" onClick={() => finish("cancel")}>
            稍后再试
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => finish("retry")}>
            重试
          </button>
        )}
      </div>
    </Modal>
  );
}
