import { describe, expect, it } from "vitest";
import { z } from "zod";
import * as enums from "@actiwave/db/enums";
import * as generated from "../contract/table-views.gen";
import { printSchema, renderTableViews } from "./print-zod";
import { tableViews } from "./table-views";

const REGENERATE = "契约列和表定义对不上:运行 pnpm --filter @actiwave/api test -u 重新生成 src/contract/table-views.gen.ts(P-115)";

describe("契约里取自表定义的列(构建期派生,P-115)", () => {
  it("生成文件与表定义同步", async () => {
    await expect(renderTableViews(tableViews, enums), REGENERATE).toMatchFileSnapshot("../contract/table-views.gen.ts");
  });

  it("生成文件里的 schema 与 drizzle-zod 派生的逐项一致", () => {
    expect(Object.keys(generated).sort(), REGENERATE).toEqual(Object.keys(tableViews).sort());
    for (const [name, derived] of Object.entries(tableViews)) {
      const built = (generated as Record<string, z.ZodType | undefined>)[name];
      if (!built) throw new Error(`${name}:${REGENERATE}`);
      expect(printSchema(built, enums), `${name}:${REGENERATE}`).toBe(printSchema(derived, enums));
      // 与打印器无关的第二道比对:JSON Schema 覆盖格式、取值范围与可空性
      expect(z.toJSONSchema(built, { unrepresentable: "any" }), name).toEqual(z.toJSONSchema(derived, { unrepresentable: "any" }));
    }
  });

  it("打印器遇到不认识的约束就报错,不印出更宽松的 schema", () => {
    expect(() => printSchema(z.object({ title: z.string().max(10) }), enums)).toThrow(/不会印/);
    expect(() => printSchema(z.array(z.string()), enums)).toThrow(/不认识/);
  });
});
