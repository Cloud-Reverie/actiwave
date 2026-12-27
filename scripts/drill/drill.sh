#!/usr/bin/env bash
# 上线演练的隔离栈(ADR-079;docs/operations/deploy.md「上线演练」)。在生产服务器上以 root 运行,和生产并排:
#   目录 /opt/actiwave-drill、编排项目 actiwave-drill(自己的数据库容器和数据卷)、端口 127.0.0.1:13001/13002/18080、
#   镜像名 actiwave-drill-*、两条命令 /usr/local/sbin/actiwave-drill-{deploy-images,launch}(make-release.sh 改名后的副本)。
# 生产的目录、容器、数据卷、镜像标签、装好的两条命令、宿主 nginx 都不动;读的只有生产的备份文件、镜像(打演练自己的标签)
# 和存储卷(只读挂进 db-restore 的一次性容器,补演练库里备份没收的 ready 文件)。
# 演练库里的渠道密钥是用生产的 APP_SECRET 加密的,演练栈的 APP_SECRET 是新生成的,解不开,所以演练不会调用付费渠道。
#
#   drill.sh prepare                     建目录、演练用的 .env(随机生成,不打印)、只在本机的备份开关、演练 nginx,记下生产的现状
#   drill.sh release <40位提交号>        把 archives/<提交号>.tar.gz(git archive)解成 releases/<短号>/{pristine,src},src 按演练改名
#   drill.sh install <短号>              用这份源码装演练的两条命令(相当于她在生产上做的重装)
#   drill.sh images-from-prod <短号>     生产正在运行的这一版镜像打上演练的标签,存成 releases/<短号>/images.tar.gz
#   drill.sh shell-assets <短号> <目录>  目录里没有通用壳的发布包时,从生产 builder 镜像里取出来重新打包
#   drill.sh images-build <短号> <目录>  用 pristine 源码和目录里的通用壳 zip 构建四个镜像,存成 images.tar.gz(和 Deploy 一样两种标签)
#   drill.sh db-restore [快照目录]       演练库和演练存储卷换成生产备份(默认最新一份)的副本;停掉演练的应用服务
#   drill.sh reset <上线前的短号>        回到「重装之后、平常 Deploy 之前」:清掉上线记录、正在运行的这一版、演练标签,再 db-restore
#   drill.sh trial <短号> [快照目录]     副本试跑:另还原一份到 actiwave_trial,用新镜像跑 SQL 迁移、journal、dry-run、run,记用时
#   drill.sh deploy <短号>               模拟 Deploy:源码和镜像放进 incoming/,调演练的部署命令,日志在 logs/
#   drill.sh arm <阶段> <动作>           后台等下一次上线走到某个阶段时动手:term | kill | kill-migration | stop-nginx | restart-docker
#   drill.sh hangup-when <文字>          后台等部署日志出现这段文字时,给部署命令的整个进程组发挂断信号(模拟 SSH 断开)
#   drill.sh nginx start|stop            演练 nginx(切换要经过它验两段)
#   drill.sh watch start|stop            每半秒经演练 nginx 读一次 /api/works,记下状态码变化的时刻(量停服多久)
#   drill.sh old-on-migrated <上线前的短号>  上线后把旧镜像整套起在迁移过的库上,看分镜读写是不是都报错、数据不动,再换回新版本
#   drill.sh status | report | prod-check | teardown
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 077

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DRILL=/opt/actiwave-drill
PROD=/opt/actiwave
PROJECT=actiwave-drill
PROD_PROJECT=actiwave-prod
SERVICES=(server web agent builder)
NGINX_CONTAINER=actiwave-drill-nginx
NGINX_IMAGE=nginx:1.27-alpine
NGINX_PORT=18080
SERVER_PORT=13001
WEB_PORT=13002
MIGRATION_CONTAINER=actiwave-drill-content-migration
DEPLOY_CMD=/usr/local/sbin/actiwave-drill-deploy-images
LAUNCH_CMD=/usr/local/sbin/actiwave-drill-launch
LOGS=$DRILL/logs

say() { printf '%s\n' "$*"; }
step() { say "== [$(date -u +%H:%M:%SZ)] $*"; }
die() { printf '演练脚本停下:%s\n' "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "要以 root 运行"

short_of() { [[ "$1" =~ ^[0-9a-f]{7}$ ]] || die "短号要是 7 位十六进制:$1"; printf '%s\n' "$1"; }
rel_dir() { local s; s=$(short_of "$1"); [[ -d "$DRILL/releases/$s/src" ]] || die "没有 releases/$s(先 drill.sh release)"; printf '%s\n' "$DRILL/releases/$s"; }

# 只认演练的编排文件:项目名不是 actiwave-drill 就不执行
compose_at() {
  local dir=$1; shift
  grep -qx 'name: actiwave-drill' "$dir/docker/docker-compose.prod.yml" || die "$dir 的编排文件不是演练版"
  docker compose -f "$dir/docker/docker-compose.prod.yml" --env-file "$DRILL/.env" --profile toolbox "$@"
}
any_compose_dir() {
  local d
  for d in "$DRILL/src" "$DRILL"/releases/*/src; do
    [[ -f "$d/docker/docker-compose.prod.yml" ]] && grep -qx 'name: actiwave-drill' "$d/docker/docker-compose.prod.yml" && { printf '%s\n' "$d"; return 0; }
  done
  die "还没有演练版的源码(先 drill.sh release)"
}

pg_of() {
  local ids
  ids=$(docker ps -q --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=postgres")
  [[ -n "$ids" && $(wc -l <<<"$ids") -eq 1 ]] || return 1
  printf '%s\n' "$ids"
}
dpsql() {
  local db=$1 sql=$2 pg
  pg=$(pg_of "$PROJECT") || die "演练的数据库容器没在运行"
  docker exec "$pg" psql -X -q -At -v ON_ERROR_STOP=1 -U actiwave -d "$db" -c "$sql"
}
env_value() { sed -n "s/^$1=//p" "$DRILL/.env" | tail -n 1; }

latest_snapshot() {
  find "$PROD/backups/snapshots" -mindepth 2 -maxdepth 2 -name database.sql.gz -printf '%h\n' 2>/dev/null | LC_ALL=C sort | tail -n 1
}

stop_drill_apps() {
  local svc ids
  # 小秘书 worker(ADR-090)用 server 的镜像,不在 SERVICES 里(那份按镜像列),也要停:它连着库
  for svc in "${SERVICES[@]}" assistant; do
    ids=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$svc")
    [[ -n "$ids" ]] && docker stop -t 60 $ids >/dev/null
  done
  docker rm -f "$MIGRATION_CONTAINER" >/dev/null 2>&1 || true
}

switch_unit_active() { [[ -n "$(systemctl list-units --no-legend --plain 'actiwave-drill-switch-*' 2>/dev/null)" ]]; }
exists_container() { [[ -n "$(docker ps -aq --filter "name=^$1\$")" ]]; }
running_container() { [[ -n "$(docker ps -q --filter "name=^$1\$")" ]]; }

# ---------------- 生产现状(只读) ----------------
prod_state() {
  local c svc
  say "[容器]"
  for c in $(docker ps -aq --filter "label=com.docker.compose.project=$PROD_PROJECT"); do
    docker inspect -f '{{.Name}} image={{.Image}} state={{.State.Status}} started={{.State.StartedAt}} restarts={{.RestartCount}}' "$c"
  done | LC_ALL=C sort
  say "[镜像标签]"
  for svc in "${SERVICES[@]}"; do
    say "actiwave-prod-$svc:latest $(docker image inspect -f '{{.Id}}' "actiwave-prod-$svc:latest" 2>/dev/null || echo 无)"
    say "actiwave-rollback/$svc:previous $(docker image inspect -f '{{.Id}}' "actiwave-rollback/$svc:previous" 2>/dev/null || echo 无)"
  done
  say "actiwave-toolbox:current $(docker image inspect -f '{{.Id}}' actiwave-toolbox:current 2>/dev/null || echo 无)"
  say "[数据卷]"; docker volume ls -q --filter "label=com.docker.compose.project=$PROD_PROJECT" | LC_ALL=C sort
  say "[装好的两条命令]"; sha256sum /usr/local/sbin/actiwave-deploy-images /usr/local/sbin/actiwave-launch 2>&1
  say "[目录]"
  say "running: $(ls -A "$PROD/running" 2>/dev/null | tr '\n' ' ')"
  say "launches: $(ls -A "$PROD/launches" 2>/dev/null | tr '\n' ' ')"
  say "RELEASE_COMMIT: $(cat "$PROD/RELEASE_COMMIT" 2>/dev/null || echo 无)"
  say "src: $(stat -c '%Y' "$PROD/src" 2>/dev/null || echo 无)"
  say "locks: $(stat -c '%n %i' "$PROD"/*.lock 2>/dev/null | tr '\n' ' ')"
  say "[宿主 nginx 配置]"; find /etc/nginx -type f -printf '%p %T@\n' 2>/dev/null | LC_ALL=C sort | sha256sum | cut -c1-16
  say "[生产健康]"; curl -s -m 5 -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/api/health || true
}

cmd_prod_check() {
  [[ -f "$DRILL/prod-baseline.txt" ]] || die "没有 prod-baseline.txt(prepare 时记的)"
  prod_state >"$DRILL/prod-now.txt"
  if diff -u "$DRILL/prod-baseline.txt" "$DRILL/prod-now.txt"; then
    say "生产和演练开始前一样(容器、镜像标签、数据卷、两条命令、目录、宿主 nginx 配置)"
  else
    say "上面是和演练开始前不一样的地方(started/restarts 变了是 Docker 重启那一项预期内的)"
  fi
}

# ---------------- 准备 ----------------
cmd_prepare() {
  local port
  install -d -m 700 "$DRILL" "$DRILL/releases" "$DRILL/archives" "$LOGS" "$DRILL/incoming" "$DRILL/apple-signing" "$DRILL/nginx"
  # 第一次准备时三个端口都要空着;已经起过演练栈(重复执行 prepare)就不查
  if ! exists_container "$NGINX_CONTAINER" && [[ -z "$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT")" ]]; then
    for port in "$SERVER_PORT" "$WEB_PORT" "$NGINX_PORT"; do
      [[ -z "$(ss -ltnH "sport = :$port")" ]] || die "端口 $port 已被占用"
    done
  fi
  if [[ ! -f "$DRILL/.env" ]]; then
    {
      printf 'PGPASSWORD=%s\n' "$(openssl rand -hex 24)"
      printf 'JWT_SECRET=%s\n' "$(openssl rand -hex 32)"
      printf 'APP_SECRET=%s\n' "$(openssl rand -hex 32)"
      printf 'BUILDER_TOKEN=%s\n' "$(openssl rand -hex 24)"
      printf 'PUBLIC_ORIGIN=http://127.0.0.1:%s\n' "$NGINX_PORT"
    } >"$DRILL/.env.tmp"
    mv "$DRILL/.env.tmp" "$DRILL/.env"
    say "   已生成演练用的 .env(随机值,不打印;和生产的不同,演练库里的渠道密钥解不开)"
  fi
  # 只在本机的备份:不配异机目的地,也没有心跳地址
  printf 'BACKUP_ENABLED=1\n' >"$DRILL/backup.env"
  cat >"$DRILL/nginx/drill.conf" <<EOF
server {
    listen 127.0.0.1:$NGINX_PORT;
    client_max_body_size 20m;
    location /api/ {
        proxy_pass http://127.0.0.1:$SERVER_PORT;
        proxy_set_header Host \$host;
        proxy_read_timeout 180s;
        proxy_buffering off;
    }
    location / {
        proxy_pass http://127.0.0.1:$WEB_PORT;
        proxy_set_header Host \$host;
    }
}
EOF
  chmod 644 "$DRILL/nginx/drill.conf"
  if ! docker image inspect "$NGINX_IMAGE" >/dev/null 2>&1; then
    docker pull -q "$NGINX_IMAGE" >/dev/null && : >"$DRILL/pulled-nginx-image"
  fi
  cmd_nginx start
  if [[ ! -f "$DRILL/prod-baseline.txt" ]]; then
    prod_state >"$DRILL/prod-baseline.txt"
    say "   已记下生产的现状(prod-baseline.txt),拆之前用 prod-check 对比"
  fi
  say "   准备好了:$DRILL"
}

cmd_nginx() {
  case "${1:-}" in
    start)
      if exists_container "$NGINX_CONTAINER"; then docker start "$NGINX_CONTAINER" >/dev/null
      else
        docker run -d --name "$NGINX_CONTAINER" --label actiwave.drill=1 --network host --restart unless-stopped \
          -v "$DRILL/nginx/drill.conf:/etc/nginx/conf.d/default.conf:ro" "$NGINX_IMAGE" >/dev/null
      fi
      say "   演练 nginx 在 127.0.0.1:$NGINX_PORT" ;;
    stop) docker stop "$NGINX_CONTAINER" >/dev/null; say "   演练 nginx 已停" ;;
    *) die "用法:drill.sh nginx start|stop" ;;
  esac
}

cmd_release() {
  local sha=${1:-} short rel archive
  [[ "$sha" =~ ^[0-9a-f]{40}$ ]] || die "要完整的 40 位提交号"
  short=${sha:0:7}
  archive="$DRILL/archives/$sha.tar.gz"
  [[ -f "$archive" ]] || die "没有 $archive(在自己电脑上 git archive --format=tar.gz $sha | ssh ... 'cat > $archive')"
  rel="$DRILL/releases/$short"
  rm -rf "$rel"
  install -d -m 700 "$rel/pristine"
  tar -xzf "$archive" -C "$rel/pristine"
  [[ -f "$rel/pristine/docker/docker-compose.prod.yml" ]] || die "压缩包里不是仓库根目录"
  cp -a "$rel/pristine" "$rel/src"
  bash "$HERE/make-release.sh" "$rel/src"
  printf '%s\n' "$sha" >"$rel/COMMIT"
  say "   releases/$short 准备好了"
}

cmd_install() {
  local rel; rel=$(rel_dir "$1")
  bash "$rel/src/scripts/install-deploy-commands.sh" "$rel/src/scripts"
  grep -q '/opt/actiwave-drill' "$DEPLOY_CMD" && grep -q '/opt/actiwave-drill' "$LAUNCH_CMD" || die "装上去的不是演练版"
  [[ -e "$DRILL/launch-switch.lock" ]] || die "缺切换锁文件"
}

save_tarball() {
  local short=$1 out=$2 svc refs=()
  for svc in "${SERVICES[@]}"; do refs+=("actiwave-drill-$svc:latest" "actiwave-drill-$svc:$short"); done
  docker save "${refs[@]}" | gzip -1 >"$out.tmp"
  mv "$out.tmp" "$out"
  say "   镜像包 $(du -h "$out" | cut -f1)"
}

cmd_images_from_prod() {
  local rel short svc id running cid ver
  rel=$(rel_dir "$1"); short=$1
  for svc in "${SERVICES[@]}"; do
    id=$(docker image inspect -f '{{.Id}}' "actiwave-prod-$svc:$short" 2>/dev/null) || die "生产没有 actiwave-prod-$svc:$short"
    cid=$(docker ps -q --filter "label=com.docker.compose.project=$PROD_PROJECT" --filter "label=com.docker.compose.service=$svc" | head -n 1)
    running=$([[ -n "$cid" ]] && docker inspect -f '{{.Image}}' "$cid" || true)
    [[ "$running" == "$id" ]] || die "生产正在运行的 $svc 不是 $short 这一版"
    docker image tag "$id" "actiwave-drill-$svc:$short"
    docker image tag "$id" "actiwave-drill-$svc:latest"
  done
  ver=$(tr -dc '0-9A-Za-z._-' <"$rel/src/apps/toolbox/VERSION")
  id=$(docker image inspect -f '{{.Id}}' "actiwave-toolbox:v$ver" 2>/dev/null) || die "生产没有 actiwave-toolbox:v$ver"
  docker image tag "$id" "actiwave-drill-toolbox:v$ver"
  save_tarball "$short" "$rel/images.tar.gz"
}

cmd_shell_assets() {
  local rel short=$1 out=${2:?用法:drill.sh shell-assets <短号> <输出目录>} cid tmp
  rel=$(rel_dir "$short")
  install -d -m 700 "$out"
  tmp=$(mktemp -d "$DRILL/.shell-XXXXXX")
  cid=$(docker create --name actiwave-drill-shellcopy --label actiwave.drill=1 "actiwave-prod-builder:latest")
  docker cp "$cid:/opt/actiwave-shell/macos-app" "$tmp/macos-app"
  docker cp "$cid:/opt/actiwave-shell/windows-app" "$tmp/windows-app"
  docker cp "$cid:/opt/actiwave-shell/android-app/actiwave-shell-android.apk" "$out/"
  docker rm "$cid" >/dev/null
  python3 -I - "$tmp/macos-app" "$out/actiwave-shell-macos-universal.zip" "$tmp/windows-app" "$out/actiwave-shell-windows-x64.zip" <<'PY'
import os, stat, sys, zipfile
args = sys.argv[1:]
for src, out in zip(args[0::2], args[1::2]):
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for root, dirs, files in os.walk(src):
            for name in sorted(dirs + files):
                p = os.path.join(root, name)
                rel = os.path.relpath(p, src)
                st = os.lstat(p)
                if stat.S_ISLNK(st.st_mode):
                    zi = zipfile.ZipInfo(rel); zi.create_system = 3; zi.external_attr = (st.st_mode & 0xFFFF) << 16
                    z.writestr(zi, os.readlink(p))
                elif stat.S_ISDIR(st.st_mode):
                    zi = zipfile.ZipInfo(rel + "/"); zi.create_system = 3; zi.external_attr = ((st.st_mode & 0xFFFF) << 16) | 0x10
                    z.writestr(zi, b"")
                else:
                    zi = zipfile.ZipInfo.from_file(p, rel); zi.compress_type = zipfile.ZIP_DEFLATED
                    with open(p, "rb") as f:
                        z.writestr(zi, f.read())
PY
  rm -rf "$tmp"
  say "   通用壳已从生产 builder 镜像取出并打包到 $out(版本以生产那一版为准:$(grep -m1 '"version"' "$rel/pristine/apps/shell/src-tauri/tauri.conf.json" | tr -d ' ,'))"
}

cmd_images_build() {
  local rel short=$1 assets=${2:?用法:drill.sh images-build <短号> <通用壳发布包所在目录>} svc start log prev=()
  rel=$(rel_dir "$short")
  [[ -f "$assets/actiwave-shell-macos-universal.zip" && -f "$assets/actiwave-shell-windows-x64.zip" && -f "$assets/actiwave-shell-android.apk" ]] || die "$assets 里缺通用壳的发布包(两个 zip、一个 apk)"
  install -d "$rel/pristine/apps/builder/shell-assets"
  cp "$assets"/actiwave-shell-* "$rel/pristine/apps/builder/shell-assets/"
  log="$LOGS/build-$short-$(date -u +%Y%m%dT%H%M%SZ).log"
  for svc in server agent web builder; do
    step "构建 $svc(日志 $log)"
    start=$SECONDS
    DOCKER_BUILDKIT=1 docker build -f "$rel/pristine/apps/$svc/Dockerfile" -t "actiwave-drill-$svc:$short" "$rel/pristine" >>"$log" 2>&1 \
      || { tail -n 30 "$log"; die "$svc 构建失败"; }
    say "   $svc $((SECONDS - start)) 秒"
  done
  # 镜像包和 Deploy 的一样带 :latest 和 :<短号>;存完把 :latest 指回原来的(上线前那一版)
  for svc in "${SERVICES[@]}"; do prev+=("$(docker image inspect -f '{{.Id}}' "actiwave-drill-$svc:latest" 2>/dev/null || true)"); done
  for svc in "${SERVICES[@]}"; do docker image tag "actiwave-drill-$svc:$short" "actiwave-drill-$svc:latest"; done
  save_tarball "$short" "$rel/images.tar.gz"
  local i=0
  for svc in "${SERVICES[@]}"; do
    if [[ -n "${prev[$i]}" ]]; then docker image tag "${prev[$i]}" "actiwave-drill-$svc:latest"; else docker image rm "actiwave-drill-$svc:latest" >/dev/null; fi
    i=$((i + 1))
  done
}

# ---------------- 数据库 ----------------
restore_into() {
  local db=$1 snap=$2 pg start
  pg=$(pg_of "$PROJECT") || die "演练的数据库容器没在运行"
  [[ "$db" =~ ^[a-z_][a-z0-9_]*$ ]] || die "库名不对:$db"
  dpsql postgres "drop database if exists $db with (force)" >/dev/null
  dpsql postgres "create database $db" >/dev/null
  start=$SECONDS
  gunzip -c "$snap/database.sql.gz" | docker exec -i "$pg" psql -X -q -v ON_ERROR_STOP=1 -U actiwave -d "$db" >/dev/null
  say "   已把 $(basename "$snap") 还原进 $db($((SECONDS - start)) 秒):作品 $(dpsql "$db" 'select count(*) from c_projects') 部,分镜 $(dpsql "$db" 'select count(*) from c_shots') 个"
}

# 演练存储卷换成同一份备份的文件(restore-storage.mjs):快照列的从生产备份对象池复制,库里其余 ready 文件从生产存储卷补。
# 生产的对象池、存储卷、快照的 manifest.json 都只读挂进去(快照目录里的 environment.secret 不进容器);脚本自己再查一遍是只读挂载、不是同一个目录,不对就什么都不动。
restore_storage() {
  local dir=$1 snap=$2 prod_store
  [[ -f "$HERE/restore-storage.mjs" ]] || die "没有 $HERE/restore-storage.mjs"
  [[ -f "$snap/manifest.json" && -d "$PROD/backups/blobs" ]] || die "快照没有 manifest.json,或没有生产的备份对象池"
  prod_store=$(docker volume inspect -f '{{.Mountpoint}}' "${PROD_PROJECT}_storage") || die "找不到生产的存储卷"
  [[ -d "$prod_store" ]] || die "生产存储卷的目录不在"
  step "演练存储卷换成同一份备份的文件"
  compose_at "$dir" run --rm --no-deps -T --entrypoint node \
    -v "$HERE/restore-storage.mjs:/repo/apps/server/scripts/drill-restore-storage.mjs:ro" \
    -v "$snap/manifest.json:/drill-manifest.json:ro" -v "$PROD/backups/blobs:/drill-pool:ro" -v "$prod_store:/drill-prod-storage:ro" \
    -e DRILL_STORAGE_RESTORE=actiwave-drill server scripts/drill-restore-storage.mjs || die "演练存储卷没换好"
}

cmd_db_restore() {
  local snap=${1:-} dir db
  [[ -n "$snap" ]] || snap=$(latest_snapshot)
  [[ -f "$snap/database.sql.gz" ]] || die "找不到备份快照"
  snap=$(cd "$snap" && pwd -P)
  dir=$(any_compose_dir)
  step "停掉演练的应用服务,起演练的数据库"
  stop_drill_apps
  compose_at "$dir" up -d --wait postgres >/dev/null
  for db in $(dpsql postgres "select datname from pg_database where datname not in ('postgres', 'template0', 'template1')"); do
    [[ "$db" =~ ^[a-z_][a-z0-9_]*$ ]] || die "演练库里有看不懂的库名"
    dpsql postgres "drop database $db with (force)" >/dev/null
    say "   删掉演练库里的 $db"
  done
  restore_into actiwave "$snap"
  restore_storage "$dir" "$snap"
  say "   库一级设置:$(dpsql postgres "select count(*) from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase where d.datname = 'actiwave'") 条,库一级授权:$(dpsql postgres "select coalesce(array_length(datacl, 1), 0) from pg_database where datname = 'actiwave'")"
}

cmd_reset() {
  local old rel svc tag
  rel=$(rel_dir "$1"); old=$1
  switch_unit_active && die "还有演练的切换任务在跑"
  step "回到「重装之后、平常 Deploy 之前」"
  docker compose -p "$PROJECT" down --remove-orphans >/dev/null 2>&1 || true
  docker rm -f "$MIGRATION_CONTAINER" >/dev/null 2>&1 || true
  rm -rf "${DRILL:?}/src" "$DRILL"/running/* "$DRILL"/running/.tmp-* "$DRILL"/launches/* "$DRILL"/launches/.tmp-* "$DRILL"/incoming/* "$DRILL"/backups
  rm -f "$DRILL"/RELEASE_COMMIT "$DRILL"/deploy-restore-pending* "$DRILL"/deploy-restore.log "$DRILL"/kept-databases.txt
  for tag in $(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^actiwave-drill-(rollback|prelaunch)/' || true); do docker image rm "$tag" >/dev/null; done
  for svc in "${SERVICES[@]}"; do docker image tag "actiwave-drill-$svc:$old" "actiwave-drill-$svc:latest"; done
  # db-restore 要一份演练版的编排文件,src 刚删掉,用这一版的
  local snap=${2:-}
  [[ -n "$snap" ]] || snap=$(latest_snapshot)
  compose_at "$rel/src" up -d --wait postgres >/dev/null
  cmd_db_restore "$snap"
}

cmd_trial() {
  local rel short=$1 snap=${2:-} log net envf start action image
  rel=$(rel_dir "$short")
  image="actiwave-drill-server:$short"
  docker image inspect "$image" >/dev/null 2>&1 || die "没有 $image(先 images-build)"
  [[ -n "$snap" ]] || snap=$(latest_snapshot)
  log="$LOGS/trial-$short-$(date -u +%Y%m%dT%H%M%SZ).log"
  {
    step "副本试跑:新镜像 $short,备份 $(basename "$snap"),库 actiwave_trial"
    compose_at "$(any_compose_dir)" up -d --wait postgres >/dev/null
    restore_into actiwave_trial "$snap"
    net="${PROJECT}_default"
    docker network inspect "$net" >/dev/null 2>&1 || die "没有网络 $net"
    envf=$(mktemp "$DRILL/.trial-env-XXXXXX")
    printf 'DATABASE_URL=postgres://actiwave:%s@postgres:5432/actiwave_trial\nNODE_ENV=production\n' "$(env_value PGPASSWORD)" >"$envf"
    for action in "scripts/migrate.mjs --sql-only" "scripts/content-migrate.mjs journal" "scripts/content-migrate.mjs dry-run" "scripts/content-migrate.mjs run" "scripts/content-migrate.mjs gate"; do
      step "node $action"
      start=$(date +%s%N)
      # shellcheck disable=SC2086
      if ! docker run --rm --network "$net" --env-file "$envf" "$image" node $action; then
        rm -f "$envf"; die "$action 没通过"
      fi
      say "   用时 $(( ($(date +%s%N) - start) / 1000000 )) 毫秒(含容器启动)"
    done
    rm -f "$envf"
    say "   迁移后:作品 $(dpsql actiwave_trial 'select count(*) from c_projects') 部,分镜 $(dpsql actiwave_trial 'select count(*) from c_shots') 个,完成记录 $(dpsql actiwave_trial 'select count(*) from content_migrations') 条"
    dpsql postgres "drop database actiwave_trial with (force)" >/dev/null
    say "   试跑库已删"
  } 2>&1 | tee "$log"
  say "日志:$log"
}

# ---------------- 部署与打断 ----------------
cmd_deploy() {
  local rel short=$1 sha log start rc
  rel=$(rel_dir "$short"); sha=$(cat "$rel/COMMIT")
  [[ -f "$rel/images.tar.gz" ]] || die "没有 releases/$short/images.tar.gz"
  [[ -x "$DEPLOY_CMD" ]] || die "演练的部署命令还没装(drill.sh install)"
  install -d -m 700 "$DRILL/incoming"
  rsync -a --delete "$rel/src/" "$DRILL/incoming/src/"
  cp "$rel/images.tar.gz" "$DRILL/incoming/images.tar.gz.tmp" && mv -f "$DRILL/incoming/images.tar.gz.tmp" "$DRILL/incoming/images.tar.gz"
  log="$LOGS/deploy-$short-$(date -u +%Y%m%dT%H%M%SZ).log"
  ln -sfn "$log" "$LOGS/deploy-latest.log"
  say "== 模拟 Deploy:$short(日志 $log)"
  start=$SECONDS
  set +e
  "$DEPLOY_CMD" "$sha" 2>&1 | tee "$log"
  rc=${PIPESTATUS[0]}
  set -e
  say "== 部署命令退出码 $rc,用时 $((SECONDS - start)) 秒" | tee -a "$log"
  say "== 结尾查一次状态(和 Deploy 作业最后一步一样)" | tee -a "$log"
  "$DEPLOY_CMD" status 2>&1 | tee -a "$log" || true
  return "$rc"
}

latest_record() { find "$DRILL/launches" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' 2>/dev/null | { grep -E '^[0-9]{8}T[0-9]{6}Z' || true; } | LC_ALL=C sort | tail -n 1; }

cmd_arm() {
  local phase=${1:?用法:drill.sh arm <阶段> <动作>} action=${2:?用法:drill.sh arm <阶段> <动作>}
  case "$action" in term|kill|kill-migration|stop-nginx) ;; restart-docker) [[ "${DRILL_PROD_DOWNTIME_OK:-}" == yes ]] || die "restart-docker 会停掉生产的全部容器:确认可以停服后带 DRILL_PROD_DOWNTIME_OK=yes" ;; *) die "不认识的动作:$action" ;; esac
  setsid nohup bash "$HERE/drill.sh" _at "$(latest_record)" "$phase" "$action" >>"$LOGS/arm.log" 2>&1 </dev/null &
  say "   已布置:下一次上线走到 $phase 时 $action(日志 $LOGS/arm.log)"
}

cmd__at() {
  local before=$1 phase=$2 action=$3 rec unit deadline=$((SECONDS + 3600))
  step "等新的上线记录(之前最近的是 ${before:-无})走到 $phase,然后 $action"
  while :; do
    (( SECONDS < deadline )) || die "等了一小时没等到"
    rec=$(latest_record)
    if [[ -n "$rec" && "$rec" != "$before" && "$(cat "$DRILL/launches/$rec/phase" 2>/dev/null)" == "$phase" ]]; then break; fi
    sleep 0.2
  done
  unit="actiwave-drill-switch-$rec"
  step "$rec 到了 $phase,$action"
  case "$action" in
    term) systemctl stop --no-block "$unit" ;;
    kill) systemctl kill -s KILL "$unit" ;;
    kill-migration)
      until running_container "$MIGRATION_CONTAINER"; do (( SECONDS < deadline )) || die "迁移容器一直没出现"; sleep 0.1; done
      docker kill "$MIGRATION_CONTAINER" >/dev/null ;;
    stop-nginx) docker stop "$NGINX_CONTAINER" >/dev/null ;;
    restart-docker) systemctl restart docker ;;
  esac
  step "已 $action"
}

cmd_hangup_when() {
  local text=${1:?用法:drill.sh hangup-when <部署日志里的文字>}
  setsid nohup bash "$HERE/drill.sh" _hangup "$text" >>"$LOGS/arm.log" 2>&1 </dev/null &
  say "   已布置:部署日志出现「$text」时挂断(日志 $LOGS/arm.log)"
}

cmd__hangup() {
  local text=$1 pid pgid deadline=$((SECONDS + 3600))
  step "等部署日志出现「$text」"
  until [[ -f "$LOGS/deploy-latest.log" ]] && grep -qF -- "$text" "$LOGS/deploy-latest.log"; do
    (( SECONDS < deadline )) || die "等了一小时没等到"; sleep 0.2
  done
  pid=$(pgrep -o -f "$DEPLOY_CMD [0-9a-f]{40}") || die "找不到正在跑的部署命令"
  pgid=$(ps -o pgid= -p "$pid" | tr -d ' ')
  step "给进程组 $pgid 发挂断信号(部署命令 $pid)"
  kill -HUP -- "-$pgid"
}

cmd_watch() {
  case "${1:-}" in
    start)
      [[ -f "$LOGS/watch.pid" ]] && kill -0 "$(cat "$LOGS/watch.pid")" 2>/dev/null && { say "   已经在记了"; return 0; }
      setsid nohup bash -c '
        prev=""
        while :; do
          code=$(curl -s -o /dev/null -m 2 -w "%{http_code}" "http://127.0.0.1:'"$NGINX_PORT"'/api/works?limit=1" || true)
          if [[ "$code" != "$prev" ]]; then printf "%s %s\n" "$(date -u +%H:%M:%S.%3N)" "$code"; prev=$code; fi
          sleep 0.5
        done' >"$LOGS/watch.log" 2>&1 </dev/null &
      echo $! >"$LOGS/watch.pid"
      say "   开始记 /api/works 的状态码变化($LOGS/watch.log)" ;;
    stop)
      [[ -f "$LOGS/watch.pid" ]] && kill "$(cat "$LOGS/watch.pid")" 2>/dev/null || true
      rm -f "$LOGS/watch.pid"
      cat "$LOGS/watch.log" 2>/dev/null || true ;;
    *) die "用法:drill.sh watch start|stop" ;;
  esac
}

# ---------------- 旧镜像起在迁移过的库上 ----------------
b64url() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }
mint_token() {
  local uid=$1 now h p s
  now=$(date +%s)
  h=$(printf '{"alg":"HS256","typ":"JWT"}' | b64url)
  p=$(printf '{"sub":"%s","iat":%d,"exp":%d}' "$uid" "$now" $((now + 3600)) | b64url)
  s=$(printf '%s.%s' "$h" "$p" | openssl dgst -sha256 -hmac "$(env_value JWT_SECRET)" -binary | b64url)
  printf '%s.%s.%s\n' "$h" "$p" "$s"
}
probe() {
  local label=$1 method=$2 path=$3 body=${4:-} token=$5 code out
  out=$(mktemp "$DRILL/.probe-XXXXXX")
  code=$(curl -s -m 20 -o "$out" -w '%{http_code}' -X "$method" -H "Authorization: Bearer $token" \
    ${body:+-H 'Content-Type: application/json' --data "$body"} "http://127.0.0.1:$NGINX_PORT$path" || true)
  # 只在出错时带上回答的开头(错误码和说明),正常回答里是作品内容,不打印
  if [[ "$code" =~ ^[45] ]]; then say "   $label → HTTP $code $(head -c 200 "$out" | tr '\n' ' ')"; else say "   $label → HTTP $code"; fi
  rm -f "$out"
}
shots_digest() { dpsql actiwave "select md5(coalesce(string_agg(t::text, E'\n' order by t.id), '')) from c_shots t"; }
projects_digest() { dpsql actiwave "select md5(coalesce(string_agg(t::text, E'\n' order by t.id), '')) from c_projects t"; }

cmd_old_on_migrated() {
  local rel old=$1 svc row owner pid sid slug rev token before_s before_p after_s after_p cur=() i deadline log cid
  rel=$(rel_dir "$old")
  [[ -d "$DRILL/src" ]] || die "还没有上线过"
  [[ "$(dpsql actiwave "select count(*) from content_migrations where opened_at is not null" 2>/dev/null)" =~ ^[1-9] ]] || die "库还没有迁移并开放"
  log="$LOGS/old-on-migrated-$(date -u +%Y%m%dT%H%M%SZ).log"
  {
    row=$(dpsql actiwave "select p.owner_id || '|' || p.id || '|' || s.id || '|' || s.slug || '|' || p.revision from c_shots s join c_projects p on p.id = s.project_id order by s.updated_at desc limit 1")
    IFS='|' read -r owner pid sid slug rev <<<"$row"
    before_s=$(shots_digest); before_p=$(projects_digest)
    step "旧镜像($old)整套起在迁移过的库上"
    for svc in "${SERVICES[@]}"; do cur+=("$(docker image inspect -f '{{.Id}}' "actiwave-drill-$svc:latest")"); docker image tag "actiwave-drill-$svc:$old" "actiwave-drill-$svc:latest"; done
    compose_at "$rel/src" up -d --no-build --no-deps "${SERVICES[@]}" >/dev/null 2>&1 || say "   旧服务启动命令报错(下面看能不能连上)"
    deadline=$((SECONDS + 120))
    until curl -sf -m 3 -o /dev/null "http://127.0.0.1:$SERVER_PORT/api/health"; do (( SECONDS < deadline )) || break; sleep 1; done
    say "   旧 server 健康检查:$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$SERVER_PORT/api/health/deep" || true)"
    token=$(mint_token "$owner")
    probe "公开作品列表 GET /api/works" GET "/api/works?limit=1" "" "$token"
    probe "作品详情 GET" GET "/api/creator/projects/$pid" "" "$token"
    probe "读剧本 GET script" GET "/api/creator/projects/$pid/script" "" "$token"
    probe "读分镜 GET shots/:slug" GET "/api/creator/projects/$pid/shots/$slug" "" "$token"
    probe "改分镜 PATCH shots/:id" PATCH "/api/creator/projects/$pid/shots/$sid" "{\"baseRevision\":$rev,\"title\":\"drill\"}" "$token"
    sleep 5
    # 换回新版本会重建容器,旧容器的日志就没了:先存下来,再把报错行摘出来看 500 是不是因为改了名的列
    for svc in "${SERVICES[@]}"; do
      cid=$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$svc" --filter "label=com.docker.compose.oneoff=False" | head -n 1)
      docker logs --since 5m "$cid" >"${log%.log}-$svc.log" 2>&1 || true
      say "   $svc 容器:$(docker ps -a --filter "id=$cid" --format '{{.State}} {{.Status}}');日志 $(wc -l <"${log%.log}-$svc.log") 行,说列不存在的 $(grep -c 'does not exist' "${log%.log}-$svc.log" || true) 行"
    done
    say "   server 日志里的报错行(最多 20 行,每行截到 300 字;全文 ${log%.log}-server.log):"
    { grep -Ei 'error|exception|does not exist' "${log%.log}-server.log" || true; } | head -n 20 | cut -c1-300 | sed 's/^/     /'
    after_s=$(shots_digest); after_p=$(projects_digest)
    [[ "$before_s" == "$after_s" ]] && say "   分镜表一个字节都没变" || say "   !! 分镜表变了"
    [[ "$before_p" == "$after_p" ]] && say "   作品表一个字节都没变" || say "   !! 作品表变了"
    step "换回新版本"
    i=0
    for svc in "${SERVICES[@]}"; do docker image tag "${cur[$i]}" "actiwave-drill-$svc:latest"; i=$((i + 1)); done
    compose_at "$DRILL/src" up -d --no-build --no-deps "${SERVICES[@]}" >/dev/null
    deadline=$((SECONDS + 180))
    until [[ "$(curl -s -m 3 "http://127.0.0.1:$SERVER_PORT/api/health/deep" 2>/dev/null || true)" == *'"opened":true'* ]]; do (( SECONDS < deadline )) || { say "   新 server 三分钟内没报已开放"; break; }; sleep 1; done
    say "   新版本回来了:$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$NGINX_PORT/api/works?limit=1")"
  } 2>&1 | tee "$log"
}

# ---------------- 查看与拆除 ----------------
cmd_status() {
  say "[演练的部署命令查状态]"; "$DEPLOY_CMD" status 2>&1 || true
  say "[演练容器]"; docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Names}} {{.Image}} {{.State}} {{.Status}}'
  docker ps -a --filter "name=^$NGINX_CONTAINER$" --format '{{.Names}} {{.State}}'
  say "[演练库]"; (dpsql postgres "select datname from pg_database where datname not like 'template%' order by 1" 2>/dev/null || echo 数据库没在运行) | tr '\n' ' '; say ""
  say "[切换任务]"; systemctl list-units --no-legend --plain 'actiwave-drill-switch-*' 2>/dev/null || true
}

cmd_report() {
  local rec
  rec=$(latest_record)
  if [[ -n "$rec" ]]; then
    say "[最近的上线记录 $rec]"
    grep -vE '^(previous_image_|old_container_)' "$DRILL/launches/$rec/record" || true
    say "[切换日志的步骤时刻]"; grep -E '^== \[' "$DRILL/launches/$rec/switch.log" 2>/dev/null || true
  fi
  [[ -f "$DRILL/deploy-restore.log" ]] && { say "[部署退出时的恢复]"; cat "$DRILL/deploy-restore.log"; }
  [[ -f "$LOGS/arm.log" ]] && { say "[布置的动作]"; tail -n 20 "$LOGS/arm.log"; }
  [[ -f "$LOGS/watch.log" ]] && { say "[/api/works 状态码变化]"; cat "$LOGS/watch.log"; }
}

cmd_teardown() {
  local tag
  [[ "${1:-}" == --yes ]] || die "拆除要带 --yes(会删掉 $DRILL 和全部演练容器、数据卷、镜像标签)"
  switch_unit_active && die "还有演练的切换任务在跑"
  [[ -f "$DRILL/prod-baseline.txt" ]] && cmd_prod_check
  cmd_watch stop >/dev/null 2>&1 || true
  step "拆演练栈"
  docker compose -p "$PROJECT" down -v --remove-orphans 2>&1 | tail -n 3 || true
  docker rm -f "$NGINX_CONTAINER" "$MIGRATION_CONTAINER" actiwave-drill-shellcopy >/dev/null 2>&1 || true
  for tag in $(docker image ls --format '{{.Repository}}:{{.Tag}}' | grep -E '^actiwave-drill-' || true); do docker image rm "$tag" >/dev/null || true; done
  [[ -f "$DRILL/pulled-nginx-image" ]] && docker image rm "$NGINX_IMAGE" >/dev/null 2>&1 || true
  rm -f "$DEPLOY_CMD" "$LAUNCH_CMD"
  rm -rf "${DRILL:?}"
  say "   演练栈已拆:目录、容器、数据卷、网络、actiwave-drill-* 镜像标签、两条演练命令都删了"
  say "   剩下 $(docker volume ls -q | grep -c '^actiwave-drill' || true) 个演练数据卷、$(docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | wc -l) 个演练容器"
}

CMD=${1:-}
shift || true
case "$CMD" in
  prepare) cmd_prepare ;;
  release) cmd_release "$@" ;;
  install) cmd_install "$@" ;;
  images-from-prod) cmd_images_from_prod "$@" ;;
  shell-assets) cmd_shell_assets "$@" ;;
  images-build) cmd_images_build "$@" ;;
  db-restore) cmd_db_restore "$@" ;;
  reset) cmd_reset "$@" ;;
  trial) cmd_trial "$@" ;;
  deploy) cmd_deploy "$@" ;;
  arm) cmd_arm "$@" ;;
  _at) cmd__at "$@" ;;
  hangup-when) cmd_hangup_when "$@" ;;
  _hangup) cmd__hangup "$@" ;;
  nginx) cmd_nginx "$@" ;;
  watch) cmd_watch "$@" ;;
  old-on-migrated) cmd_old_on_migrated "$@" ;;
  status) cmd_status ;;
  report) cmd_report ;;
  prod-check) cmd_prod_check ;;
  teardown) cmd_teardown "$@" ;;
  *) sed -n '2,30p' "$0"; exit 2 ;;
esac
