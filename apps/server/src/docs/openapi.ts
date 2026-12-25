import { z } from "zod";
import {
  roleEndpoints,
  creatorEndpoints,
  worksEndpoints,
  assetEndpoints,
  codexImageEndpoints,
  exportEndpoints,
  clientAppEndpoints,
  builderEndpoints,
  llmEndpoints,
  creditEndpoints,
  usageEndpoints,
  monitorEndpoints,
  wizardEndpoints,
  themeEndpoints,
  localizationEndpoints,
  draftEndpoints,
  assistantEndpoints,
  codexLinkEndpoints,
  wikiEndpoints,
  serializeFilterable,
  type EndpointDef,
  type FieldFilterConfig,
  userEndpoints,
} from "@actiwave/api";

/**
 * OpenAPI 3.1 规范组装:遍历契约端点对象自动生成。
 * zod v4 原生 toJSONSchema,OpenAPI 3.1 的 schema 即 JSON Schema,无需转换库。
 * 端点的 path/method/schema/权限全部来自 @actiwave/api(单一事实源),此处不再维护路由表。
 */

/** 基础设施路由(健康检查)不属于业务契约,在本模块声明并入文档 */
const healthEndpoint: EndpointDef = {
  method: "GET",
  path: "/api/health",
  summary: "健康检查",
  tag: "健康检查",
  response: z.object({ ok: z.boolean(), service: z.string() }),
  successStatus: 200,
};

const healthDeepEndpoint: EndpointDef = {
  method: "GET",
  path: "/api/health/deep",
  summary: "深度健康检查(DB/队列/存储探针,任一失败整体 503;ADR-041)",
  tag: "健康检查",
  response: z.object({
    ok: z.boolean(),
    service: z.string(),
    probes: z.array(
      z.object({
        name: z.enum(["database", "queue", "storage"]),
        ok: z.boolean(),
        latencyMs: z.number().int(),
      }),
    ),
  }),
  successStatus: 200,
  extraErrors: { 503: "依赖探针失败(DB/队列/存储)" },
};

/** 全量端点(健康检查 + 各契约域端点);漂移测试与规范组装共用 */
export const API_ROUTES: EndpointDef[] = [
  healthEndpoint,
  healthDeepEndpoint,
  ...userEndpoints,
  ...roleEndpoints,
  ...creatorEndpoints,
  ...wizardEndpoints,
  ...themeEndpoints,
  ...localizationEndpoints,
  ...draftEndpoints,
  ...assistantEndpoints,
  ...codexLinkEndpoints,
  ...wikiEndpoints,
  ...worksEndpoints,
  ...llmEndpoints,
  ...creditEndpoints,
  ...usageEndpoints,
  ...assetEndpoints,
  ...codexImageEndpoints,
  ...exportEndpoints,
  ...clientAppEndpoints,
  ...builderEndpoints,
  ...monitorEndpoints,
];

const ErrorModelSchema = z.object({
  message: z.string(),
  issues: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional(),
});

function schemaToJson(schema: z.ZodType): Record<string, unknown> {
  // io: output = 校验后的数据形状;transform 等不可表达构造已剥离
  return z.toJSONSchema(schema, {
    io: "output",
    unrepresentable: "any",
  }) as Record<string, unknown>;
}

function errorResponse(description: string) {
  return {
    description,
    content: {
      "application/json": {
        schema: { $ref: "#/components/schemas/ErrorModel" },
      },
    },
  };
}

/** filters 参数文档:字段/操作符白名单写成描述,并生成可对照的组件 schema */
function filtersParameter(
  filterFields: { component: string; config: Record<string, FieldFilterConfig> },
  extraSchemas: Record<string, unknown>,
) {
  const { component, config } = filterFields;
  const serialized = serializeFilterable(config);
  const fieldDocs = Object.entries(serialized)
    .map(([field, meta]) => `${field}(${meta.ops.join("|")})`)
    .join("、");
  extraSchemas[component] = {
    type: "object",
    description: "过滤字段白名单;ops 为该字段允许的操作符,valueSchema 为取值类型",
    properties: serialized,
  };
  return {
    name: "filters",
    in: "query",
    required: false,
    description:
      `过滤条件 JSON 数组,多条件 AND,最多 10 条。` +
      `可用字段:${fieldDocs}。` +
      `字段/操作符/取值类型对照见 components.schemas.${component}。` +
      `示例:[{"field":"status","op":"eq","value":"banned"}]`,
    schema: { type: "string", description: "过滤条件 JSON 数组" },
  };
}

function buildOperation(
  route: EndpointDef,
  extraSchemas: Record<string, unknown>,
) {
  const operation: Record<string, unknown> = {
    summary: route.summary,
    tags: [route.tag],
    description: route.auth ? "需要登录。授权由路径规则判定(Casbin)。" : undefined,
    responses: {
      [route.successStatus ?? 200]: route.response
        ? {
            description: "成功",
            content: {
              "application/json": { schema: schemaToJson(route.response) },
            },
          }
        : { description: "成功(无响应体)" },
      400: errorResponse("参数校验失败"),
      ...(route.auth
        ? {
            401: errorResponse("未登录或凭证失效"),
            403: errorResponse("角色不足"),
          }
        : {}),
      ...Object.fromEntries(
        Object.entries(route.extraErrors ?? {}).map(([code, desc]) => [
          code,
          errorResponse(desc),
        ]),
      ),
    },
  };

  const parameters = Object.entries(route.params ?? {}).map(([name, schema]) => ({
    name,
    in: "path",
    required: true,
    schema: schemaToJson(schema),
  }));
  if (route.query) {
    const queryJson = schemaToJson(route.query);
    const required = new Set(
      (queryJson.required as string[] | undefined) ?? [],
    );
    for (const [name, schema] of Object.entries(
      (queryJson.properties as Record<string, Record<string, unknown>>) ?? {},
    )) {
      // filters 参数单独渲染(字段白名单文档),跳过自动展开
      if (route.filterFields && name === "filters") continue;
      parameters.push({ name, in: "query", required: required.has(name), schema });
    }
    if (route.filterFields) {
      parameters.push(filtersParameter(route.filterFields, extraSchemas));
    }
  }
  if (parameters.length > 0) operation.parameters = parameters;

  if (route.body) {
    operation.requestBody = {
      required: true,
      content: {
        "application/json": { schema: schemaToJson(route.body) },
      },
    };
  }
  if (route.auth) {
    operation.security = [{ bearerAuth: [] }];
  }
  return operation;
}

export function buildOpenApiSpec() {
  const paths: Record<string, Record<string, unknown>> = {};
  const extraSchemas: Record<string, unknown> = {};
  for (const route of API_ROUTES) {
    (paths[route.path] ??= {})[route.method.toLowerCase()] = buildOperation(
      route,
      extraSchemas,
    );
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "凌波 API",
      version: "0.1.0",
      description:
        "由 @actiwave/api 契约端点对象自动生成(单一事实源),请勿手改本文档内容。",
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        ErrorModel: schemaToJson(ErrorModelSchema),
        ...extraSchemas,
      },
    },
    paths,
  };
}
