import {
  and,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  type Column,
  type SQL,
} from "drizzle-orm";
import type { ListFilterCondition } from "@actiwave/api";

/**
 * 列表过滤引擎:把契约里的过滤条件数组翻译成 Drizzle where 条件。
 * 只操作查询构建器,不拼原始 SQL;字段合法性由契约白名单校验,
 * 这里的 columns 映射(字段 → 列)是第二道闸:未映射的字段直接忽略不到达数据库。
 * 值的运行时类型已由契约按字段 schema 校验,此处统一断言以匹配各列的重载。
 */
export function applyFilters<F extends string>(
  conditions: ListFilterCondition<F>[] | undefined,
  columns: Record<F, Column>,
): SQL | undefined {
  const parts = (conditions ?? [])
    .map((c) => {
      const column: Column | undefined = columns[c.field];
      if (!column) return undefined;
      const value = c.value as never;
      switch (c.op) {
        case "eq":
          return eq(column, value);
        case "ne":
          return ne(column, value);
        case "gt":
          return gt(column, value);
        case "gte":
          return gte(column, value);
        case "lt":
          return lt(column, value);
        case "lte":
          return lte(column, value);
        // like = 包含匹配(大小写不敏感);值中的通配符 % _ 转义,保证纯子串语义
        case "like": {
          const escaped = String(c.value).replace(/[\\%_]/g, "\\$&");
          return ilike(column, `%${escaped}%`);
        }
        case "in":
          return inArray(column, value);
        case "isNull":
          return isNull(column);
        default:
          return undefined;
      }
    })
    .filter((p): p is SQL => p !== undefined);
  return parts.length > 0 ? and(...parts) : undefined;
}
