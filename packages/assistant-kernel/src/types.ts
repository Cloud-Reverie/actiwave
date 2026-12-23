/**
 * 小秘书内核的对外接口(ADR-086)。仓库里只有这个包引用 Pi(pi-ai、pi-agent-core);
 * 这里的类型都是我们自己的,模块的其余部分只认它们。Pi 的消息 JSON 原样存库,对外是不透明的对象。
 */

/**
 * 模型接口的种类:
 * - openai-completions:OpenAI 兼容的 /chat/completions(AICloud 的 DeepSeek 走它)
 * - scripted:按脚本回答的假模型,本地开发和自动化测试用,不发网络请求
 * - responder:由调用方的函数回答每一步(接入我的 Codex 第四期,ADR-092:交给创作者电脑上的 Codex),不流式
 * 以后接 Claude 或 MiniMax 的 Anthropic 兼容接口时再加 anthropic-messages(Pi 的 Anthropic SDK 约 650 KB,用到再打包)。
 */
export type KernelApi = 'openai-completions' | 'scripted' | 'responder';

/** 一次运行用的模型。密钥只在请求时交给 Pi,不进日志、不进事件 */
export interface KernelModel {
  api: KernelApi;
  /** openai-completions 填到 /v1 为止;scripted 不用 */
  baseUrl: string;
  /** 上游的模型名 */
  upstream: string;
  apiKey: string;
  /** 显示名 */
  name?: string;
  /** 模型会不会先思考(决定要不要解析推理内容) */
  reasoning?: boolean;
  /**
   * 上下文长度(输入加输出,token)。openai-completions 不填按 128K 算;
   * 装不下时本轮以 context_full 结束。scripted、responder 不填就不检查
   */
  contextWindow?: number;
  /** 每次调用的输出上限(token),预占按它估;默认 8192 */
  maxTokens?: number;
  /** 渠道是否接受 reasoning_effort 这类思考深度参数;默认不接受 */
  supportsEffort?: boolean;
  /** scripted 专用:按调用给出回答 */
  script?: ScriptedResponder;
  /** responder 专用:回答每一步 */
  respond?: KernelResponder;
}

/** responder 一步看到的东西:系统提示、到目前为止的消息、可用工具的完整定义 */
export interface ResponderCall {
  step: number;
  systemPrompt: string;
  /** 发给模型的消息(不含系统提示) */
  messages: KernelMessage[];
  tools: Array<{ name: string; description: string; parameters: Record<string, unknown> }>;
  signal?: AbortSignal;
}
/**
 * responder 的一步回答。meta 原样交给计费的 CallEnd(谁答的、用了多久这类);
 * notAccepted 表示这一步没有发生费用(电脑不在线之类),预占可以释放
 */
export interface ResponderReply extends ScriptedReply {
  meta?: Record<string, unknown>;
  notAccepted?: boolean;
}
export type KernelResponder = (call: ResponderCall) => Promise<ResponderReply>;

/** 假模型一次调用看到的东西 */
export interface ScriptedCall {
  /** 本轮第几次模型调用,从 1 起 */
  step: number;
  /** 发给模型的消息(不含开头的 system 消息) */
  messages: KernelMessage[];
  /** 这次请求里可用的工具名 */
  tools: string[];
  /** 这次请求的系统提示(测试用它核对人设和侧重有没有放进去) */
  systemPrompt?: string;
  /** 这次模型调用的停止信号(测试用它确认「停止」已经送到正在进行的调用) */
  signal?: AbortSignal;
}
/** 假模型的一次回答 */
export interface ScriptedReply {
  text?: string;
  thinking?: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
  /** 用量;不填按字数估 */
  usage?: Partial<KernelUsage>;
  /** 模拟输出到了上限被截断(stopReason 是 length) */
  truncated?: boolean;
  /** 模拟出错:这次调用以错误结束 */
  error?: string;
}
export type ScriptedResponder = (call: ScriptedCall) => ScriptedReply | Promise<ScriptedReply>;

/** 工具执行的结果 */
export interface KernelToolResult {
  /** 给模型看的文本 */
  text: string;
  /** 给界面和日志的结构化细节(要能 JSON 序列化) */
  details?: unknown;
  /** 以出错的工具结果还给模型 */
  isError?: boolean;
  /** 这一批工具都要求结束时,本轮在这批工具之后结束(ask_user 这类) */
  terminate?: boolean;
}

/** 注册给内核的一个工具;参数是 JSON Schema,内核按它校验并矫正类型 */
export interface KernelTool {
  name: string;
  label?: string;
  description: string;
  parameters: Record<string, unknown>;
  /** 暂存类工具:和同一步里的其他工具一个一个执行 */
  sequential?: boolean;
  execute(args: unknown, ctx: { callId: string; signal?: AbortSignal }): Promise<KernelToolResult>;
}

/** Pi 的消息 JSON(user / assistant / toolResult),原样存库、原样回传 */
export type KernelMessage = { role: 'user' | 'assistant' | 'toolResult'; [key: string]: unknown };

/** 一次模型调用的用量:input 是没命中缓存的输入,cacheRead / cacheWrite 另算 */
export interface KernelUsage { input: number; output: number; cacheRead: number; cacheWrite: number }

/** 模型调用前的信息,计费用来预占 */
export interface CallStart {
  step: number;
  /** 这次请求的消息体积(字节),预估输入 token 用(一个 token 至少一个字节,宁多勿少) */
  inputBytes: number;
  maxTokens: number;
}
/** 一次模型调用结束的结果 */
export interface CallEnd {
  /** ok:渠道答完了;error:出错(notAccepted 为真表示渠道确定没收下请求);aborted:被取消 */
  outcome: 'ok' | 'error' | 'aborted';
  usage: KernelUsage | null;
  error?: string;
  /** 渠道确定没收下请求(还没出任何内容就连不上、429 或 5xx):没发生费用,预占可以释放,可以换下一个模型 */
  notAccepted?: boolean;
  /** 渠道回的 HTTP 状态码(能从错误里认出来时) */
  status?: number;
  /** responder 回答带的附加信息(原样转交) */
  meta?: Record<string, unknown>;
}
/** 计费在调用前给出的句柄,调用结束时结算 */
export interface CallMeter { finish(end: CallEnd): Promise<void> }

export interface KernelHooks {
  /** 每次模型调用之前(预占额度);抛错则这次调用以错误结束,本轮停止 */
  beforeCall?(call: CallStart): Promise<CallMeter | void>;
  /** 每一步(一次模型回答及其工具结果)结束、这一步的结算(meter.finish)完成之后;返回 'end' 本轮就此结束(费用上限之类) */
  afterStep?(step: { step: number; usage: KernelUsage; stopReason: string }): Promise<'continue' | 'end' | void>;
  /** 事件回调,带等待:落库完成之前不进入下一步 */
  onEvent?(event: KernelEvent): Promise<void> | void;
}

export type KernelEvent =
  | { type: 'step_start'; step: number }
  | { type: 'text_delta'; text: string }
  | { type: 'thinking_delta'; text: string }
  | { type: 'tool_start'; callId: string; name: string; args: unknown }
  | { type: 'tool_end'; callId: string; name: string; isError: boolean; text: string; details: unknown }
  /** 一条完整的消息(用户的提问、模型的回答、工具结果),要落库 */
  | { type: 'message'; message: KernelMessage }
  | { type: 'step_end'; step: number; usage: KernelUsage; stopReason: string };

/** 思考深度;渠道不支持时不传 */
export type KernelEffort = 'low' | 'medium' | 'high';

export interface KernelRunOptions {
  model: KernelModel;
  /** 系统提示词;每轮由代码重建、不存库,同一线程内要逐字节稳定(提示缓存) */
  systemPrompt: string;
  tools: KernelTool[];
  /** 已落库的历史(只追加) */
  history: KernelMessage[];
  /** 新的一句话;不给则从历史续跑(历史最后一条要是用户消息或工具结果) */
  prompt?: string;
  hooks?: KernelHooks;
  signal?: AbortSignal;
  /** 每轮最多几次模型调用 */
  maxSteps?: number;
  effort?: KernelEffort;
}

/**
 * 一轮的结局:
 * - completed:模型不再调工具,正常答完
 * - max_steps:到了步数上限
 * - ended:afterStep 要求结束(费用上限等)
 * - terminated:工具要求停下(等用户回答)
 * - length:输出被截断(连续两步写工具参数时被截断也算)
 * - context_full:对话太长,模型的上下文里剩下的位置不够再回答一次;没有发起调用
 * - aborted:被取消
 * - failed:模型或系统出错
 */
export type KernelStop = 'completed' | 'max_steps' | 'ended' | 'terminated' | 'length' | 'context_full' | 'aborted' | 'failed';

export interface KernelOutcome {
  stop: KernelStop;
  error?: string;
  /** 本轮发起的模型调用次数 */
  steps: number;
  usage: KernelUsage;
  /** 本轮新产生的消息(和 message 事件一致) */
  messages: KernelMessage[];
}
