/**
 * 把 drizzle-zod 派生出的 zod schema 印成源码(P-115,见 table-views.ts)。
 *
 * 只认 drizzle-zod 对本项目列类型产出的几种节点。遇到不认识的节点、校验或多出来的定义字段直接抛错:
 * 宁可让生成失败,也不印出比原 schema 宽松的代码。用到新的列类型(如 varchar 长度、jsonb)时在这里补一种印法。
 */
import { z } from "zod";

type Def = Record<string, unknown> & { type: string };
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def;

/** 每种节点允许出现的定义字段;多出来的字段说明 schema 带了这里不会印的约束 */
const ALLOWED: Record<string, readonly string[]> = {
  object: ["type", "shape"],
  string: ["type"],
  "string:uuid": ["type", "format", "check", "abort", "pattern"],
  nullable: ["type", "innerType"],
  enum: ["type", "entries"],
  "number:safeint": ["type", "format", "check", "abort", "checks"],
  date: ["type"],
  boolean: ["type"],
};

const UUID = defOf(z.uuid());
const INT = defOf(z.int());

/** `@actiwave/db/enums` 的导出:枚举值和某个元组完全一致时印成元组名,和契约其他地方的写法一致 */
export type EnumTuples = Record<string, unknown>;

interface Ctx {
  enums: EnumTuples;
  usedEnums: Set<string>;
}

function print(schema: unknown, ctx: Ctx, indent: string): string {
  const def = defOf(schema);
  const kind = def.format ? `${def.type}:${String(def.format)}` : def.type;
  const allowed = ALLOWED[kind];
  if (!allowed) throw new Error(`不认识的 zod 节点 ${kind}:在 print-zod.ts 里补上这种列类型的印法`);
  // pick/omit 之后的 object 会带一个空的 checks 数组,空数组等于没有
  const present = (k: string) => def[k] !== undefined && !(Array.isArray(def[k]) && def[k].length === 0);
  const extra = Object.keys(def).filter((k) => present(k) && !allowed.includes(k));
  if (extra.length) throw new Error(`zod 节点 ${kind} 带了不会印的定义字段:${extra.join(", ")}`);

  switch (kind) {
    case "object": {
      const inner = indent + "  ";
      const lines = Object.entries(def.shape as Record<string, unknown>).map(([key, value]) => `${inner}${key}: ${print(value, ctx, inner)},`);
      return `z.object({\n${lines.join("\n")}\n${indent}})`;
    }
    case "string":
      return "z.string()";
    case "string:uuid":
      if (String(def.pattern) !== String(UUID.pattern) || def.check !== UUID.check || def.abort !== UUID.abort) {
        throw new Error("uuid 列的校验和 z.uuid() 不一致,不能印成 z.uuid()");
      }
      return "z.uuid()";
    case "nullable":
      return `${print(def.innerType, ctx, indent)}.nullable()`;
    case "enum": {
      const values = Object.values(def.entries as Record<string, unknown>);
      const key = JSON.stringify(values);
      const name = Object.keys(ctx.enums).find((n) => Array.isArray(ctx.enums[n]) && JSON.stringify(ctx.enums[n]) === key);
      if (!name) return `z.enum(${key})`;
      ctx.usedEnums.add(name);
      return `z.enum(${name})`;
    }
    case "number:safeint": {
      if (def.check !== INT.check || def.abort !== INT.abort) throw new Error("整数列的校验和 z.int() 不一致");
      const bounds = ((def.checks as unknown[] | undefined) ?? []).map((check) => {
        const { check: type, value, inclusive, ...rest } = defOf(check) as Def & { check: string; value: number; inclusive: boolean };
        if (Object.values(rest).some((v) => v !== undefined)) throw new Error(`整数校验 ${type} 带了不会印的定义字段:${Object.keys(rest).join(", ")}`);
        if (type === "greater_than") return inclusive ? `.gte(${value})` : `.gt(${value})`;
        if (type === "less_than") return inclusive ? `.lte(${value})` : `.lt(${value})`;
        throw new Error(`不认识的整数校验 ${type}`);
      });
      return `z.int()${bounds.join("")}`;
    }
    case "date":
      return "z.date()";
    case "boolean":
      return "z.boolean()";
    default:
      throw new Error(`不认识的 zod 节点 ${kind}`);
  }
}

/** 单个 schema 的源码(测试拿它比较生成文件里的 schema 与 drizzle-zod 派生的 schema) */
export function printSchema(schema: unknown, enums: EnumTuples): string {
  return print(schema, { enums, usedEnums: new Set() }, "");
}

/** 整个生成文件 src/contract/table-views.gen.ts 的内容 */
export function renderTableViews(views: Record<string, unknown>, enums: EnumTuples): string {
  const ctx: Ctx = { enums, usedEnums: new Set() };
  const body = Object.entries(views).map(([name, schema]) => `export const ${name} = ${print(schema, ctx, "")};`);
  const imports = ['import { z } from "zod";'];
  if (ctx.usedEnums.size) imports.push(`import { ${[...ctx.usedEnums].sort().join(", ")} } from "@actiwave/db/enums";`);
  return [
    "// 生成文件,不要手改(P-115)。来源:src/derive/table-views.ts 用 drizzle-zod 从 @actiwave/db 表定义派生。",
    "// 表定义或 table-views.ts 变了之后运行 pnpm --filter @actiwave/api test -u 重新生成。",
    ...imports,
    "",
    body.join("\n\n"),
    "",
  ].join("\n");
}
