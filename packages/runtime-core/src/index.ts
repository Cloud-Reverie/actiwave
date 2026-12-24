/**
 * 凌波运行时核心 —— 零框架依赖的纯逻辑层(多端复用:web 嵌入 / 独立导出 / 未来原生壳共用)。
 * 引擎语义见 engine.ts 头注;平台差异(渲染/音频/存档存储/输入)收在壳层 port,不渗透核心。
 */
export * from "./engine";
export * from "./progress";
export * from "./voyage";
export * from "./paths";
export * from "./play-check";
export { outcomeMark, playFrom, routeWalker, type Arrival, type ChapterOutcome, type RouteWalk, type RouteWalker, type WalkedChapter, type WalkStep, type WalkStop } from "./route-walk";
export * from "./codex";
export * from "./localize";
export type { MapSpot, RouteLeg } from "@actiwave/dsl";
