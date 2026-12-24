/**
 * @actiwave/assistant:AI 小秘书的纯逻辑(ADR-086),不依赖 Nest 和数据库。
 * 设置与限额、人设、系统提示与作品上下文、能力注册表的公共部分、P0 的读类工具。
 */
export * from "./settings";
export * from "./personas";
export * from "./voice";
export * from "./prompt";
export * from "./cue";
export * from "./tools";
export * from "./format";
export * from "./search";
export * from "./read-tools";
export * from "./codex-ops";
export * from "./changeset";
export * from "./describe";
export * from "./edit-tools";
export * from "./edit-refs";
export * from "./beat-look";
export * from "./batch-tools";
export { voiceLabel } from "./voice-names";
export * from "./dubbing";
export * from "./shot-rows";
export * from "./structure-tools";
export * from "./route-tools";
export { lineRoute, routeGaps } from "./route-view";
export * from "./l10n";
export * from "./l10n-tools";
export * from "./actions";
export * from "./media";
export * from "./codex-media";
export * from "./draft-tools";
export * from "./prompts-write";
export * from "./memo";
export * from "./compact-limits";
export * from "./compact";
export * from "./direct";
export * from "./gen";
export * from "./board-view";
export * from "./board-tools";
export * from "./asset-list";
export * from "./wiki-tools";
