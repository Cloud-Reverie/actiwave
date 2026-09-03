import { defineConfig } from "drizzle-kit";

try {
  process.loadEnvFile?.();
} catch {
  // .env 不存在时用默认值
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/infra/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://qianmu:qianmu@localhost:5432/qianmu",
  },
});
