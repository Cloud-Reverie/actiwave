import postgres from "postgres";
import { assertTestDatabase } from "./database-safety";

// globalSetup 已创建随机库;配置缺失/指向业务库时必须在连接前失败。
assertTestDatabase(process.env.DATABASE_URL);
const pg = postgres(process.env.DATABASE_URL!, { max: 1 });
try {
  for (const [key, name] of [["user", "普通用户"], ["creator", "创作者"], ["admin", "管理员"]]) {
    await pg`INSERT INTO roles (id, key, name, is_system) VALUES (gen_random_uuid(), ${key!}, ${name!}, true) ON CONFLICT DO NOTHING`;
  }
} finally {
  await pg.end();
}
