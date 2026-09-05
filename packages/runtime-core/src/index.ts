/**
 * 凌波运行时核心 —— 零框架依赖的纯逻辑层。
 * 规划:图解释器(变量/条件/端口路由/存档序列化)+ 分镜状态机(拍级推进、确定性回放)。
 * 当前为 M0 占位。
 */
import { SCHEMA_VERSION } from "@actiwave/dsl";

export const ENGINE_VERSION = "0.0.1";

export const SUPPORTED_SCHEMA_VERSION = SCHEMA_VERSION;

/** 分镜拍类型(与 dsl 分镜剧本 DSL 对齐,正式 schema 落地后由 dsl 派生)。 */
export type BeatKind = "bg" | "line" | "shot" | "audio" | "choice" | "wait";

/** 引擎对外形态占位:渲染器通过它订阅指令流。正式接口随状态机落地细化。 */
export interface EngineLike {
  readonly engineVersion: string;
  start(): Promise<void>;
  stop(): void;
}
