import { z } from "zod";
import { API_ROUTES, type ApiRouteDoc } from "./api-registry";

/**
 * OpenAPI 3.1 规范组装:从路由注册表 + zod 契约 schema 自动生成。
 * zod v4 原生 toJSONSchema,OpenAPI 3.1 的 schema 即 JSON Schema,无需转换库。
 */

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

function buildOperation(route: ApiRouteDoc) {
  const operation: Record<string, unknown> = {
    summary: route.summary,
    tags: [route.tag],
    description: route.permission
      ? `需要权限:${route.permission}(登录后按角色判权)`
      : undefined,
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
      ...(route.auth ? { 401: errorResponse("未登录或凭证失效") } : {}),
      ...(route.permission ? { 403: errorResponse("权限不足") } : {}),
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
      parameters.push({ name, in: "query", required: required.has(name), schema });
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
  for (const route of API_ROUTES) {
    (paths[route.path] ??= {})[route.method.toLowerCase()] = buildOperation(route);
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "千幕 API",
      version: "0.1.0",
      description:
        "由 @qianmu/api zod 契约自动生成(单一事实源),请勿手改本文档内容。",
    },
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        ErrorModel: schemaToJson(ErrorModelSchema),
      },
    },
    paths,
  };
}
