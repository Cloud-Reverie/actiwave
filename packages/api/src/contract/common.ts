import { z } from "zod";

/**
 * 契约通用件:分页、过滤、列表查询/响应模板。
 * 与任何业务域无关,新列表直接组合这里的工厂;业务 schema 放各域文件。
 */

// ---------- 表单辅助 ----------

/**
 * 可选非空文本:表单未填时给的是空串而非 undefined,统一归一为 undefined。
 * 用 transform 而非 preprocess,保证输入/输出类型一致(react-hook-form 泛型友好)。
 */
export const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `最多 ${max} 个字符`)
    .optional()
    .transform((v) => (v === "" ? undefined : v));

// ---------- 分页 ----------

/**
 * 分页查询参数(query 里是字符串,服务端 coerce;含默认值)。
 * 列表有筛选条件时用 .extend() 叠加,不另起炉灶。
 */
export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

/** 分页响应信封:items 的元素 schema 按列表注入 */
export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const PagedSchema = <T extends z.ZodType>(
  item: T,
): z.ZodType<Paged<z.output<T>>> =>
  z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
  });

// ---------- 列表过滤 ----------

export const FILTER_OPERATIONS = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "like",
  "in",
  "isNull",
] as const;
export type FilterOperation = (typeof FILTER_OPERATIONS)[number];

/** 单条过滤条件;value 由字段白名单里的 schema 在运行时校验 */
export interface ListFilterCondition<F extends string = string> {
  field: F;
  op: FilterOperation;
  value?: unknown;
}

/** 字段过滤配置:允许的操作符 + 值的 schema */
export interface FieldFilterConfig {
  ops: readonly FilterOperation[];
  value: z.ZodType;
}

/** 白名单 → JSON 安全元数据(ops + 值的 JSON Schema);响应元数据与文档共用 */
export function serializeFilterable<F extends Record<string, FieldFilterConfig>>(
  filterable: F,
): Record<keyof F, { ops: FilterOperation[]; valueSchema: Record<string, unknown> }> {
  return Object.fromEntries(
    Object.entries(filterable).map(([field, conf]) => [
      field,
      {
        ops: [...conf.ops],
        valueSchema: z.toJSONSchema(conf.value, {
          io: "input",
          unrepresentable: "any",
        }) as Record<string, unknown>,
      },
    ]),
  ) as Record<keyof F, { ops: FilterOperation[]; valueSchema: Record<string, unknown> }>;
}

/** 条件数组 schema:field ∈ 白名单、op ∈ 字段允许集、value 按字段 schema 校验 */
function createFilterConditionsSchema<
  F extends Record<string, FieldFilterConfig>,
>(filterable: F): z.ZodType<ListFilterCondition<keyof F & string>[]> {
  const keys = Object.keys(filterable) as [string, ...string[]];
  const condition = z
    .object({
      field: z.enum(keys),
      op: z.enum(FILTER_OPERATIONS),
      value: z.unknown().optional(),
    })
    .superRefine((val, ctx) => {
      const conf = filterable[val.field];
      if (!conf) {
        ctx.addIssue({
          code: "custom",
          message: `未知过滤字段:${val.field}`,
          path: ["field"],
        });
        return;
      }
      if (!conf.ops.includes(val.op)) {
        ctx.addIssue({
          code: "custom",
          message: `字段 ${val.field} 不支持操作符 ${val.op}`,
          path: ["op"],
        });
        return;
      }
      if (val.op === "isNull") return;
      const valueSchema =
        val.op === "in" ? z.array(conf.value).min(1).max(1000) : conf.value;
      const result = valueSchema.safeParse(val.value);
      if (!result.success) {
        for (const issue of result.error.issues) {
          ctx.addIssue({
            code: "custom",
            message: `字段 ${val.field} 的值不合法:${issue.message}`,
            path: ["value"],
          });
        }
      }
    });
  return condition.array().max(10, "最多 10 个过滤条件");
}

/**
 * 列表查询模板 = 分页 + 过滤(多条件 AND 语义)。
 * filters 以 JSON 字符串挂在 query 上:
 *   ?filters=[{"field":"username","op":"like","value":"x"}]
 * 字段白名单即契约:未声明字段 / 未授权操作符 / 值类型不符全部 400。
 */
export function createListQuerySchema<
  F extends Record<string, FieldFilterConfig>,
>(
  filterable: F,
): z.ZodType<PaginationQuery & { filters?: ListFilterCondition<keyof F & string>[] }> {
  return PaginationQuerySchema.extend({
    filters: z
      .string()
      .optional()
      .transform((s, ctx): unknown => {
        if (s === undefined || s === "") return undefined;
        try {
          return JSON.parse(s);
        } catch {
          ctx.addIssue({ code: "custom", message: "filters 必须是合法 JSON" });
          return z.NEVER;
        }
      })
      .pipe(createFilterConditionsSchema(filterable).optional()),
  });
}

/**
 * 列表响应模板 Filtered<T> = Paged 信封 + 过滤元数据:
 * - availableFilters:字段白名单(ops + 值 JSON Schema),调用方据此渲染过滤 UI / 对照;
 * - appliedFilters:本次实际生效的条件(服务端回显),供客户端展示已选条件。
 */
export interface Filtered<T, F extends string = string> extends Paged<T> {
  availableFilters: Record<
    F,
    { ops: FilterOperation[]; valueSchema: Record<string, unknown> }
  >;
  appliedFilters: ListFilterCondition<F>[];
}

export function createFilteredSchema<
  F extends Record<string, FieldFilterConfig>,
  T extends z.ZodType,
>(
  filterable: F,
  item: T,
): z.ZodType<Filtered<z.output<T>, keyof F & string>> {
  const metaSchema = z.object({
    ops: z.array(z.enum(FILTER_OPERATIONS)),
    valueSchema: z.record(z.string(), z.unknown()),
  });
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
    availableFilters: z.record(
      z.enum(Object.keys(filterable) as [string, ...string[]]),
      metaSchema,
    ),
    appliedFilters: createFilterConditionsSchema(filterable),
  });
}

// ---------- 端点对象(路径 + 方法 + 请求/响应 schema + 文档元数据) ----------

/**
 * 一个端点的全部契约信息聚合在一处:路由、请求、响应、权限、文档元数据。
 * server(文档生成/漂移检查)与 client(路径来源)都从这里取,不再各自维护路径。
 */
export interface EndpointDef {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** 含 /api 前缀的完整路径;路径参数写 {id} */
  path: string;
  summary: string;
  tag: string;
  /** 需要 Bearer 登录 */
  auth?: boolean;
  params?: Record<string, z.ZodType>;
  query?: z.ZodType;
  body?: z.ZodType;
  response?: z.ZodType;
  successStatus?: number;
  /** 除 400/401/403 外的额外错误码 → 说明 */
  extraErrors?: Record<number, string>;
  /** 列表过滤白名单:文档据此渲染 filters 参数的字段/操作符对照 */
  filterFields?: { component: string; config: Record<string, FieldFilterConfig> };
}

export function defineEndpoint(def: EndpointDef): EndpointDef {
  return def;
}

/**
 * 端点模板 → 实际请求路径:替换 {param} 占位并编码。
 * 缺参数直接抛错(宁可炸在调用处,不发 "/api/x/{id}" 这种字面量请求)。
 */
export function fillPath(
  template: string,
  params: Record<string, string>,
): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = params[key];
    if (value === undefined) {
      throw new Error(`端点路径参数缺失: ${key}(模板 ${template})`);
    }
    return encodeURIComponent(value);
  });
}
