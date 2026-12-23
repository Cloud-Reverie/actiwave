/**
 * 接口契约(@actiwave/api)用到的部分:后台设置的形状和人设。单独一个入口,契约只打进这几样,
 * 不把工具、改动集这些服务端才用的代码带进播放器的壳(壳的指纹只该随真正进壳的代码变,P-94)。
 */
export * from "./settings";
export * from "./personas";
export * from "./voice";
export * from "./action-card";
export * from "./memo-limits";
export * from "./compact-limits";
