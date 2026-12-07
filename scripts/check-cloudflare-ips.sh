#!/usr/bin/env bash
# 对比 Cloudflare 公布的回源网段与 scripts/nginx-actiwave.conf 里的 set_real_ip_from 列表。
# 不一致时退出码 1,并列出缺少/多出的网段;更新时 set_real_ip_from 与 geo $actiwave_via_cf 两处都要改。
# 用法:scripts/check-cloudflare-ips.sh
set -euo pipefail
conf="$(dirname "$0")/nginx-actiwave.conf"
want=$( { curl -fsS https://www.cloudflare.com/ips-v4; echo; curl -fsS https://www.cloudflare.com/ips-v6; echo; } | grep -v '^$' | sort -u)
have=$(sed -n 's/^set_real_ip_from \(.*\);$/\1/p' "$conf" | sort -u)
geo=$(awk '/^geo \$realip_remote_addr \$actiwave_via_cf/{f=1;next} f&&/^}/{f=0} f&&$2=="1;"{print $1}' "$conf" | grep -v -e '^127\.0\.0\.1/32$' -e '^::1/128$' | sort -u)
status=0
if [ "$want" != "$have" ]; then
  echo "set_real_ip_from 与 Cloudflare 公布的网段不一致:"; diff <(echo "$want") <(echo "$have") || true; status=1
fi
if [ "$want" != "$geo" ]; then
  echo "geo \$actiwave_via_cf 与 Cloudflare 公布的网段不一致:"; diff <(echo "$want") <(echo "$geo") || true; status=1
fi
[ $status -eq 0 ] && echo "✓ Cloudflare 网段与 nginx 配置一致($(echo "$want" | wc -l) 段)"
exit $status
