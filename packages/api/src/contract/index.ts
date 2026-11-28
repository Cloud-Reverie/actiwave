/**
 * API 契约层:前后端共享的唯一事实源。
 * server 用她校验请求,前端用她推导类型、校验表单与响应。
 * 依赖全部 Node 安全(zod / drizzle-zod / @actiwave/db,无 react)——
 * 默认导出可被 server 生产镜像直接 require(pitfalls.md P-06),浏览器内容只在 client/react 子路径。
 *
 * 文件组织:common = 分页/过滤/端点对象等通用件;user/role = 业务域(含各自端点对象);
 * 本文件只做桶导出,不写业务。新增接口 = 域文件里加 schema + defineEndpoint + 登记进域端点数组。
 */
export * from "./common";
export * from "./creator";
export * from "./wizard";
export * from "./themes";
export * from "./exports";
export * from "./builder";
export * from "./works";
export * from "./llm";
export * from "./assets";
export * from "./monitor";
export * from "./role";
export * from "./user";
export * from "./client-app";

export * from "./budget";

export * from "./files";
export * from "./drafts";
