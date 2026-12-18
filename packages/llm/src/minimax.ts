/** MiniMax provider(OpenAI 兼容;spike 事实见 docs/archive/plans/agents-mvp-plan-2026-09.md 第 4 节):
 *  - 国内站 https://api.minimax.chat/v1(国际站 .io 是另一套账号体系)
 *  - chat/completions + stream:true;content 内联 <think> 推理段,必须过滤
 *  - usage 在非流式响应与流式末尾 chunk
 *  协议实现与 AICloud 共用(openai-compatible.ts)。 */
import { OpenAICompatibleProvider, type OpenAICompatibleConfig } from "./openai-compatible";

export type MiniMaxConfig = OpenAICompatibleConfig;

export class MiniMaxProvider extends OpenAICompatibleProvider {
  readonly name = "minimax";
  protected readonly label = "MiniMax";

  constructor(cfg: MiniMaxConfig) {
    super(cfg, "https://api.minimax.chat/v1");
  }
}
