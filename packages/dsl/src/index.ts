/**
 * 凌波内容格式(DSL)包 —— 三层结构:设定集 / 分支图 / 分镜剧本。
 * 当前为 M0 占位:仅版本常量与资产引用示例 schema。
 * 正式 schema 见 artifact/actiwave-architecture-v0.1.md 与 memory/dsl-design.md。
 */
import { z } from "zod";

/** 内容格式主版本号。发布 Bundle 必须携带,运行时据此做向后兼容。 */
export const SCHEMA_VERSION = 0;

/** 资产引用:剧本中所有对资产系统的引用统一走这个结构。 */
export const AssetRef = z.object({
  assetId: z.string().min(1),
  variant: z.string().optional(),
});

export type AssetRef = z.infer<typeof AssetRef>;
