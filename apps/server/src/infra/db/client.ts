import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../../config";
import * as schema from "./schema";

export const postgresClient = postgres(env.DATABASE_URL, {
  max: 10,
});

export const db = drizzle(postgresClient, { schema });
