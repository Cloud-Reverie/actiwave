/**
 * AICloud(京东云模型网关 aicloud-api.jdocloud.com)文本模型:OpenAI 兼容 POST /v1/chat/completions。
 * 依据网关文档「创建聊天对话请求」与 2026-12-18 的真实调用(deepseek-v4.1-flash-1214):
 *  - 渠道 baseUrl 填网关根(和视频共用一个渠道,误填 /v1、/v3 后缀也能用),文本请求发到 {根}/v1
 *  - 推理模型的思考段单独放在 reasoning_content(不内联 <think>),正文只读 content
 *  - 思考也计 completion_tokens;网关的 enable_thinking 缺省 false,但 DeepSeek 实测缺省仍会短暂思考
 *  - 流式每个 chunk 都带累计 usage;200 响应里的 error 对象也是失败
 *  - 图片输入取决于模型,这里一律不收(写提示词只发文字)
 */
import { OpenAICompatibleProvider, type OpenAICompatibleConfig } from "./openai-compatible";

export type AICloudChatConfig = OpenAICompatibleConfig;

/** 网关根 → OpenAI 兼容接口根(去掉误填的 /v1、/v3 后缀与末尾斜杠,再接 /v1) */
export function aicloudChatBase(baseUrl: string | undefined): string {
  return `${(baseUrl ?? "https://aicloud-api.jdocloud.com").replace(/\/+$/, "").replace(/\/v[13]$/, "")}/v1`;
}

/**
 * 上下文长度(输入加输出,token):网关 GET /v1/models 的 context_window,2026-12-23 读到的值。
 * 按模型系列认,同一系列换日期版本不用改;带厂商前缀的写法(deepseek/deepseek-v4.1-flash)也认。
 */
const CHAT_CONTEXT_WINDOWS: ReadonlyArray<[RegExp, number]> = [
  [/^deepseek-v4(\.\d+)?-/, 1_000_000],
  [/^qwen4-max/, 1_000_000],
  [/^minimax-m4/, 1_000_000],
];

/** 这个上游模型的上下文长度;表里没有的返回 undefined,由调用方按保守的默认值处理 */
export function aicloudContextWindow(upstream: string): number | undefined {
  const id = upstream.trim().toLowerCase().replace(/^[^/]+\//, "");
  return CHAT_CONTEXT_WINDOWS.find(([family]) => family.test(id))?.[1];
}

export class AICloudChatProvider extends OpenAICompatibleProvider {
  readonly name = "aicloud";
  protected readonly label = "AICloud";

  constructor(cfg: AICloudChatConfig) {
    super({ ...cfg, baseUrl: aicloudChatBase(cfg.baseUrl) }, aicloudChatBase(undefined));
  }
}
