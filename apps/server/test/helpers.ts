import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { assertTestDatabase } from "./database-safety";

/** 每个测试文件开始前清空业务数据(用户级联 user_roles 与内容域 c_*);角色保留 */
export async function truncateUsers(): Promise<void> {
  assertTestDatabase(process.env.DATABASE_URL);
  const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  await client`TRUNCATE TABLE users, c_projects, c_budget_windows CASCADE`;
  await client.end();
}

let counter = 0;

/** 唯一用户名,避免测试间冲突 */
export function uniqueUsername(prefix = "tester"): string {
  counter += 1;
  return `${prefix}_${Date.now().toString(36)}_${counter}`;
}

/** 旧回归夹具模拟「刚读取后编辑」的客户端;并发/缺版本协议测试直接使用 app.inject。 */
export async function freshEditRequest(app: { inject: (input: any) => Promise<any> }, input: any): Promise<any> {
  const method = String(input.method).toUpperCase(), path = String(input.url).split('?')[0];
  if (method === 'POST' && path.endsWith('/publish')) return { ...input, payload: { idempotencyKey: randomUUID(), ...input.payload } };
  if (method === 'POST' && path.startsWith('/api/works/') && path.endsWith('/remix')) return { ...input, payload: { sourceVersion: 1, ...input.payload } };
  if (!path.startsWith('/api/creator/projects/') || !['PATCH', 'PUT'].includes(method) || path.endsWith('/graph') || path.endsWith('/layout')) return input;
  const project = path.match(/^\/api\/creator\/projects\/[^/]+/)![0];
  let revision = 1;
  const codex = path.match(/\/codex\/([^/]+)/);
  const shot = path.match(/\/shots\/([^/]+)/);
  if (codex) { const r = await app.inject({ method: 'GET', url: `${project}/codex`, headers: input.headers }); revision = r.json().entities?.find((e: any) => e.slug === codex[1])?.revision ?? 1; }
  else { const r = await app.inject({ method: 'GET', url: shot ? `${project}/shots/${shot[1]}` : project, headers: input.headers }); revision = r.json().revision ?? 1; }
  if (path.endsWith('/selection')) return { ...input, payload: { selection: input.payload, baseRevision: revision } };
  if (path.includes('/storylines/')) return input;
  return { ...input, payload: { baseRevision: revision, ...input.payload } };
}
