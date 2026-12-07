#!/usr/bin/env bash
# 在服务器上(root)重载宿主 nginx,并确认新配置真的被加载。
# systemctl reload 只是给主进程发 HUP,主进程拒绝新配置(例如限流共享区换了键:
# "limit_req ... uses the ... key while previously it used ...")时它照样返回 0,
# 旧配置继续跑。这里用 worker 进程是否换新来判断;没换就打印 error.log 末尾并失败。
# nginx 没在运行时直接 enable --now 启动。由 deploy.sh 第 5 步调用。
set -euo pipefail
pidfile=/run/nginx.pid
if ! systemctl is-active --quiet nginx || [ ! -s "$pidfile" ]; then
  systemctl enable --now nginx
  exit 0
fi
workers() { { pgrep -P "$(cat "$pidfile")" || true; } | sort | tr '\n' ' '; }
before=$(workers)
systemctl reload nginx
for _ in $(seq 1 10); do
  sleep 1
  [ "$(workers)" != "$before" ] && exit 0
done
echo "✗ nginx 拒绝了新配置,仍在用旧配置运行(worker 进程未更换)。error.log 末尾:" >&2
tail -n 5 /var/log/nginx/error.log >&2 || true
echo "  若是共享内存区(limit_req_zone)换键或改大小,reload 无法生效,需要 systemctl restart nginx(80/443 中断约 1 秒)。" >&2
exit 1
