#!/usr/bin/env bash
# 接入我的 Codex 回退演练(ADR-092):在生产服务器上起一个一次性的数据库容器(不联网、数据在内存里),
# 还原最新一份生产备份,跑 0056 迁移,写几条连接器数据,再跑回退 SQL,确认库回到迁移前的样子;
# 再迁一次、再回退一次,最后删掉容器。不碰生产的容器、数据卷、目录和命令。不打印任何密钥。
# 用法:bash codex-link-0056.sh <放 0056_codex_link.sql 和 0056_codex_link.down.sql 的目录> [快照目录]
# 备份如果拍在 0055 上线之前(只到 0054,比如 0055 那次部署前的快照),目录里再放 0055_assistant_home.sql,
# 脚本先把它补上(和那次部署一样一个事务、写迁移记录),再演练 0056。
# 本地试跑:PGX_LOCAL=1 REHEARSAL_DB=<库名> bash codex-link-0056.sh <目录> <快照目录>(用本机的 psql 和 pg_dump)
set -euo pipefail
FILES=$(cd "$1" && pwd)
UP="$FILES/0056_codex_link.sql"
DOWN="$FILES/0056_codex_link.down.sql"
WHEN=1797774974254
PREV_WHEN=1797738678759
OLDER_WHEN=1797688744371
PREV_UP="$FILES/0055_assistant_home.sql"
NAME=actiwave-rehearsal-codex-pg
DB=${REHEARSAL_DB:-actiwave}
[[ -f "$UP" && -f "$DOWN" ]] || { echo "缺 0056 的迁移或回退文件"; exit 1; }
SNAP=${2:-$(find /opt/actiwave/backups/snapshots -mindepth 2 -maxdepth 2 -name database.sql.gz -printf '%h\n' 2>/dev/null | LC_ALL=C sort | tail -n 1)}
[[ -f "$SNAP/database.sql.gz" ]] || { echo "找不到备份快照"; exit 1; }
WORK=$(mktemp -d)

if [[ -z "${PGX_LOCAL:-}" ]]; then
  cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -rf "$WORK"; }
  trap cleanup EXIT
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  echo "== 起一次性数据库容器 $NAME(postgres:17-alpine,不联网,数据放内存)"
  docker run -d --name "$NAME" --network none --tmpfs /var/lib/postgresql/data:rw,size=2g \
    -e POSTGRES_USER=actiwave -e POSTGRES_PASSWORD="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')" -e POSTGRES_DB=postgres \
    postgres:17-alpine >/dev/null
  for _ in $(seq 1 60); do docker exec "$NAME" pg_isready -U actiwave -d postgres >/dev/null 2>&1 && break; sleep 1; done
  sleep 2
  pgx() { docker exec -i "$NAME" psql -X -q -v ON_ERROR_STOP=1 -U actiwave "$@"; }
  dumpschema() { docker exec "$NAME" pg_dump -U actiwave -d "$DB" --schema-only --no-comments | grep -v '^\\\(un\)\?restrict '; }
else
  trap 'rm -rf "$WORK"' EXIT
  pgx() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
  dumpschema() { pg_dump -d "$DB" --schema-only --no-comments | grep -v '^\\\(un\)\?restrict '; }
fi
val() { pgx -d "$DB" -At -c "$1"; }

echo "== 还原 $(basename "$SNAP")"
pgx -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB" >/dev/null
start=$SECONDS
gunzip -c "$SNAP/database.sql.gz" | pgx -d "$DB" >/dev/null
echo "   用时 $((SECONDS - start)) 秒;已有的连接器表:$(val "select count(*) from information_schema.tables where table_name like 'c_codex_link_%' or table_name = 'c_ai_plan_features'")"

LAST=$(val "select max(created_at) from drizzle.__drizzle_migrations")
if [[ "$LAST" == "$OLDER_WHEN" && -f "$PREV_UP" ]]; then
  echo "== 备份只到 0054(拍在 0055 上线之前),先补上 0055"
  { echo "BEGIN;"; cat "$PREV_UP"; echo ";"; echo "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('$(sha256sum "$PREV_UP" | cut -d' ' -f1)', $PREV_WHEN);"; echo "COMMIT;"; } | pgx -d "$DB" >/dev/null
  LAST=$(val "select max(created_at) from drizzle.__drizzle_migrations")
fi
[[ "$LAST" == "$PREV_WHEN" ]] || { echo "   备份里最后一条迁移是 $LAST,不是 0055($PREV_WHEN),停下"; exit 1; }

counts() { val "select (select count(*) from users)||' 用户 / '||(select count(*) from c_projects)||' 作品 / '||(select count(*) from c_shots)||' 分镜 / '||(select count(*) from c_ai_ledger)||' 账本 / '||(select count(*) from c_ai_channels)||' 渠道 / '||(select count(*) from c_ai_models)||' 模型 / '||(select count(*) from c_ai_prices)||' 价目 / '||(select count(*) from c_ai_skill_settings)||' 技能设置 / '||(select count(*) from c_assistant_threads)||' 小秘书对话 / '||(select count(*) from casbin_rule)||' 授权规则 / '||(select count(*) from drizzle.__drizzle_migrations)||' 迁移记录'"; }
BEFORE_COUNTS=$(counts)
dumpschema > "$WORK/before.sql"
echo "   迁移前:$BEFORE_COUNTS;最后一条迁移是 0055"

HASH=$(sha256sum "$UP" | cut -d' ' -f1)
migrate_up() {
  { echo "BEGIN;"; cat "$UP"; echo ";"; echo "INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('$HASH', $WHEN);"; echo "COMMIT;"; } | pgx -d "$DB" >/dev/null
}
echo "== 跑 0056(和部署时一样一个事务,写迁移记录)"
start=$SECONDS
migrate_up
echo "   用时 $((SECONDS - start)) 秒;新表 $(val "select count(*) from information_schema.tables where table_name like 'c_codex_link_%' or table_name = 'c_ai_plan_features'") 张,「创作者本机」渠道 $(val "select count(*) from c_ai_channels where protocol = 'creator-local'") 个,0 价模型 $(val "select count(*) from c_ai_models where key in ('codex-local-text', 'codex-local-image')") 个,价目 $(val "select count(*) from c_ai_prices where model_key in ('codex-local-text', 'codex-local-image')") 条,创作者授权 $(val "select count(*) from casbin_rule where v0 = 'creator' and v1 = '/api/creator/codex-link/*'") 条"
echo "   开了「自带模型」的套餐 $(val "select count(*) from c_ai_plan_features") 个(应为 0,默认都关)"

echo "== 写几条连接器数据(真实的用户、作品和套餐)"
val "insert into c_ai_plan_features (plan_id, feature) select id, 'codex.local' from c_ai_plans order by created_at limit 1" >/dev/null
val "with u as (select owner_id as uid, id as pid from c_projects order by created_at limit 1),
  d as (insert into c_codex_link_devices (id, user_id, name, os, token_hash, agents_md_bytes) select gen_random_uuid(), uid, '演练的电脑', 'darwin', md5(random()::text), 939 from u returning id, user_id),
  t as (insert into c_codex_link_tokens (token_hash, user_id, expires_at, used_at, device_id) select md5(random()::text), user_id, now() + interval '10 minutes', now(), id from d returning user_id),
  p as (insert into c_codex_link_prefs (user_id) select user_id from d returning user_id)
  insert into c_codex_link_jobs (id, user_id, device_id, kind, status, skill, project_id, payload, deadline_at)
  select gen_random_uuid(), d.user_id, d.id, 'text', 'done', 'prompt.write', u.pid, '{}'::jsonb, now() + interval '5 minutes' from d, u" >/dev/null
val "update c_ai_channels set options = options || '{\"textLanes\": 3}'::jsonb where protocol = 'creator-local'" >/dev/null
val "update c_ai_skill_settings set allow_creator_local = false where skill = (select skill from c_ai_skill_settings order by skill limit 1)" >/dev/null
val "update c_assistant_threads set model_route = 'local' where id = (select id from c_assistant_threads order by created_at limit 1)" >/dev/null
echo "   套餐功能 $(val "select count(*) from c_ai_plan_features") 条,电脑 $(val "select count(*) from c_codex_link_devices") 台,任务 $(val "select count(*) from c_codex_link_jobs") 个,偏好 $(val "select count(*) from c_codex_link_prefs") 条,走本机的小秘书对话 $(val "select count(*) from c_assistant_threads where model_route = 'local'") 个"

check_back() {
  local label=$1
  dumpschema > "$WORK/after.sql"
  local after; after=$(counts)
  if diff -q "$WORK/before.sql" "$WORK/after.sql" >/dev/null && [[ "$after" == "$BEFORE_COUNTS" ]]; then
    echo "   $label:结构和迁移前逐字相同;$after"
  else
    echo "   $label:和迁移前不一样!"; echo "   迁移前 $BEFORE_COUNTS"; echo "   现在   $after"
    diff "$WORK/before.sql" "$WORK/after.sql" | head -40 || true
    exit 2
  fi
}
echo "== 跑回退 SQL"
pgx -d "$DB" < "$DOWN" >/dev/null
check_back "回退后"
echo "== 再迁一次(回退后重新部署新版本的情形),再回退一次"
migrate_up
echo "   重新建出新表 $(val "select count(*) from information_schema.tables where table_name like 'c_codex_link_%' or table_name = 'c_ai_plan_features'") 张,里面 $(val "select count(*) from c_codex_link_devices") 台电脑"
pgx -d "$DB" < "$DOWN" >/dev/null
check_back "第二次回退后"
echo "== 演练通过"
