import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@qianmu/db";
import { env } from "../../config";

export const postgresClient = postgres(env.DATABASE_URL, {
  max: 10,
});

export const db = drizzle(postgresClient, { schema });
