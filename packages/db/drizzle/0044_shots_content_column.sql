-- 分镜内容列 doc 改名为 content(ADR-079)。drizzle-kit 生成的改名语句手工改成带条件的:
-- 只在旧列名还在、并且表里没有数据时改。全新的库(测试、CI、新环境)在这里改名,和表定义、结构快照对齐;
-- 生产库有数据,这一条什么都不做,停服之前旧服务照常读写 doc,由首批上线的内容迁移在停掉旧服务之后、
-- 转换内容的同一个事务里改名(apps/server/src/content-migration)。表是空的才加锁再查一次,有数据的库不加锁。
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'c_shots' AND column_name = 'doc')
     AND NOT EXISTS (SELECT 1 FROM "c_shots") THEN
    LOCK TABLE "c_shots" IN ACCESS EXCLUSIVE MODE;
    IF NOT EXISTS (SELECT 1 FROM "c_shots") THEN
      ALTER TABLE "c_shots" RENAME COLUMN "doc" TO "content";
    END IF;
  END IF;
END $$;
