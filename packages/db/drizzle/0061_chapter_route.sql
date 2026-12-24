-- 章节路线(ADR-095):每条剧情线可选一份,章与章之间怎么走由它决定;没有的线照旧一章接一章。
-- 与分支图分列存:选路页的样子、开启条件改起来频繁,不占画布的乐观锁(route_version 自己数),也不进画布的历史版本。
-- 旧代码不认识这两列,照常读写其余列。回退:packages/db/rollback/0061_chapter_route.down.sql(会丢掉已经接好的路线)。
ALTER TABLE "c_storyboard_maps" ADD COLUMN "route" jsonb;--> statement-breakpoint
ALTER TABLE "c_storyboard_maps" ADD COLUMN "route_version" integer DEFAULT 0 NOT NULL;
