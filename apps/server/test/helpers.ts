import postgres from "postgres";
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
