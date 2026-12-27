-- 回退 0063_android_export:删掉安卓版的导出任务(旧代码不认识这种目标,安装包可以重新导出),把 export_target 换回只有两种目标的类型,
-- 以及 drizzle 迁移表里 0063 这一条记录。
-- created_at 的值必须等于 drizzle/meta/_journal.json 里 0063_android_export 的 when。
BEGIN;
DELETE FROM "c_export_jobs" WHERE "target" = 'android-app';
ALTER TYPE "public"."export_target" RENAME TO "export_target_0063";
CREATE TYPE "public"."export_target" AS ENUM('macos-app', 'windows-app');
ALTER TABLE "c_export_jobs" ALTER COLUMN "target" TYPE "public"."export_target" USING "target"::text::"public"."export_target";
DROP TYPE "public"."export_target_0063";
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1798378917062;
COMMIT;
