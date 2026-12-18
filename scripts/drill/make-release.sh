#!/usr/bin/env bash
# 上线演练(ADR-079):把一份源码目录改造成「演练栈」用的版本。只改这份副本,仓库里和生产上的脚本都不动。
#   make-release.sh <源码目录>
# 演练和生产在同一台服务器上并排跑,名字一样就会碰到生产,所以按固定的几条规则改名字(见 docs/operations/deploy.md
# 「上线演练」):
#   编排项目 actiwave-prod → actiwave-drill(容器、数据卷、网络、默认镜像名都跟着变)
#   目录 /opt/actiwave → /opt/actiwave-drill(/opt/actiwave-shell 这类别的目录不动);上传目录 /home/deploy/release → /opt/actiwave-drill/incoming
#   镜像标签 actiwave-rollback/ actiwave-prelaunch/ actiwave-toolbox: → 加 drill-;系统任务 actiwave-switch- 和迁移容器名同样加 drill-
#   装在服务器上的两条命令 /usr/local/sbin/actiwave-{deploy-images,launch} → actiwave-drill-*
#   宿主端口:编排里 127.0.0.1:3001/3002 → 13001/13002(容器内部的健康检查不动);脚本里探 server 的 127.0.0.1:3001 → 13001,
#     经 nginx 的 http://127.0.0.1/ → http://127.0.0.1:18080/(演练用的 nginx,不碰宿主那份)
#   部署命令结尾的 docker image prune -f 去掉(Docker 是和生产共用的)
# 改完自查:这几份文件里还留着生产的名字就失败。可以重复执行。
set -euo pipefail
SRC="${1:?用法: make-release.sh <源码目录>}"
[[ -f "$SRC/docker/docker-compose.prod.yml" ]] || { echo "$SRC 不是源码目录(缺 docker/docker-compose.prod.yml)" >&2; exit 2; }

COMPOSE_FILE="$SRC/docker/docker-compose.prod.yml"
SCRIPTS=()
for f in "$SRC"/scripts/backup.sh "$SRC"/scripts/deploy-images.sh "$SRC"/scripts/actiwave-launch.sh \
  "$SRC"/scripts/install-deploy-commands.sh "$SRC"/scripts/launch/*.sh; do
  [[ -f "$f" ]] && SCRIPTS+=("$f")
done

# 所有文件共用的改名
common_rules=(
  -e 's#actiwave-prod#actiwave-drill#g'
  -e 's#/opt/actiwave([^A-Za-z0-9_-]|$)#/opt/actiwave-drill\1#g'
  -e 's#/home/deploy/release#/opt/actiwave-drill/incoming#g'
  -e 's#actiwave-rollback/#actiwave-drill-rollback/#g'
  -e 's#actiwave-prelaunch/#actiwave-drill-prelaunch/#g'
  -e 's#actiwave-toolbox:#actiwave-drill-toolbox:#g'
  -e 's#actiwave-switch-#actiwave-drill-switch-#g'
  -e 's#actiwave-content-migration#actiwave-drill-content-migration#g'
  -e 's#/usr/local/sbin/actiwave-deploy-images#/usr/local/sbin/actiwave-drill-deploy-images#g'
  -e 's#/usr/local/sbin/actiwave-launch([^A-Za-z0-9_-]|$)#/usr/local/sbin/actiwave-drill-launch\1#g'
)

sed -E -i "${common_rules[@]}" \
  -e 's#"127\.0\.0\.1:3001:3001"#"127.0.0.1:13001:3001"#g' \
  -e 's#"127\.0\.0\.1:3002:3002"#"127.0.0.1:13002:3002"#g' \
  "$COMPOSE_FILE"

if (( ${#SCRIPTS[@]} > 0 )); then
  sed -E -i "${common_rules[@]}" \
    -e 's#127\.0\.0\.1:3001([^0-9]|$)#127.0.0.1:13001\1#g' \
    -e 's#http://127\.0\.0\.1/#http://127.0.0.1:18080/#g' \
    -e 's#^docker image prune -f >/dev/null$#: drill: no image prune on the shared Docker host#' \
    "${SCRIPTS[@]}"
fi

# ---- 自查 ----
bad=0
leftover() {
  local pattern=$1 file=$2 hits
  if hits=$(grep -nE -- "$pattern" "$file"); then
    echo "演练改名没改干净:${file#"$SRC"/} 里还有 /$pattern/" >&2
    printf '   %s\n' "$hits" >&2
    bad=1
  fi
}
for f in "$COMPOSE_FILE" "${SCRIPTS[@]}"; do
  leftover 'actiwave-prod' "$f"
  leftover '/opt/actiwave([^A-Za-z0-9_-]|$)' "$f"
  leftover '/home/deploy' "$f"
  leftover 'actiwave-(rollback|prelaunch)/' "$f"
  leftover 'actiwave-toolbox' "$f"
  leftover 'actiwave-switch-' "$f"
  leftover '(^|[^-])actiwave-content-migration' "$f"
  leftover '/usr/local/sbin/actiwave-(deploy-images|launch)' "$f"
  leftover 'docker image prune' "$f"
done
leftover '"127\.0\.0\.1:300[0-9]:' "$COMPOSE_FILE"
grep -qx 'name: actiwave-drill' "$COMPOSE_FILE" || { echo "编排文件的项目名不是 actiwave-drill" >&2; bad=1; }
for f in "${SCRIPTS[@]}"; do
  leftover '127\.0\.0\.1:300[0-9]' "$f"
  leftover 'http://127\.0\.0\.1/' "$f"
  bash -n "$f" || { echo "改过之后语法不对:$f" >&2; bad=1; }
done
(( bad == 0 )) || exit 1
echo "   已改成演练栈用的版本:${SRC}(编排文件 + ${#SCRIPTS[@]} 份脚本)"
