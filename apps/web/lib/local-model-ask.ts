/**
 * 「我的 Codex」失败时问创作者(ADR-092):API 客户端收到本机失败就调 askLocalModel,
 * 页面上挂着的 LocalModelPrompt 弹出说明,创作者选「重试」「改用平台模型」或关掉。
 * 同时失败的几次请求共用一次回答。没挂弹层时(登录页等)当作关掉。
 */
import type { LocalModelChoice, LocalModelProblem } from "@actiwave/api/client";

type Handler = (problem: LocalModelProblem) => Promise<LocalModelChoice>;
let handler: Handler | null = null;

export function installLocalModelHandler(next: Handler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

export function askLocalModel(problem: LocalModelProblem): Promise<LocalModelChoice> {
  return handler ? handler(problem) : Promise.resolve("cancel");
}
