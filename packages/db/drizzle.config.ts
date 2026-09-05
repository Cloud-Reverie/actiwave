import { defineConfig } from "drizzle-kit";

try {
  process.loadEnvFile?.();
} catch {
  // .env 不存在时用默认值
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/index.ts",
  out: "./drizzle",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://actiwave:actiwave@localhost:5432/actiwave",
  },
});
