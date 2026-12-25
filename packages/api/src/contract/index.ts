/**
 * API 契约层:前后端共享的唯一事实源。
 * server 用她校验请求,前端用她推导类型、校验表单与响应。
 * 依赖全部 Node 安全(zod / @actiwave/db/enums,无 react)——
 * 默认导出可被 server 生产镜像直接 require(pitfalls.md P-06),浏览器内容只在 client/react 子路径。
 * 契约会打进浏览器与导出 App:运行时只从 `@actiwave/db/enums` 取枚举值,表定义只能 `import type`;
 * 要从表派生的列写进 src/derive/table-views.ts,在构建期生成 table-views.gen.ts(P-115)。
 *
 * 文件组织:common = 分页/过滤/端点对象等通用件;user/role = 业务域(含各自端点对象);
 * 本文件只做桶导出,不写业务。新增接口 = 域文件里加 schema + defineEndpoint + 登记进域端点数组。
 */
export * from "./common";
export * from "./creator";
export * from "./work-steps";
export * from "./wizard";
export * from "./themes";
export * from "./localizations";
export * from "./exports";
export * from "./builder";
export * from "./works";
export * from "./llm";
export * from "./assets";
export * from "./codex-images";
export * from "./monitor";
export * from "./role";
export * from "./user";
export * from "./client-app";


export * from "./usage";
export * from "./credits";

export * from "./files";
export * from "./drafts";
export * from "./assistant";
export * from "./codex-link";
export * from "./wiki";
export * from "./zod-messages";
export * from "./price-table";
