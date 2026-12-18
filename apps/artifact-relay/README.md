# 产物下载中转（ADR-081）

替生产 agent 代下国内对象存储上的成图（目前是 MiniMax-H3-Image 的 SenseCore OSS）。部署在离国内近的机器上，不进生产 compose，也不随 Deploy 构建。

## 接口

- `POST /fetch`，`Authorization: Bearer <RELAY_TOKEN>`，请求体 `{"url":"https://..."}`。上游的状态码、类型和字节原样返回，带 `x-relay-upstream: 1`；中转自己的错误带 `x-relay-error`（`unauthorized`、`host-not-allowed`、`too-large`、`busy`、`redirect`、`upstream-unreachable`）。
- `GET /health` → `ok`。

## 配置

| 变量 | 说明 |
| --- | --- |
| `RELAY_TOKEN` | 必填。和生产 `.env` 的 `ARTIFACT_RELAY_TOKEN` 相同，放密码库 |
| `RELAY_ALLOWED_HOSTS` | 必填。逗号分隔，点开头表示它和它的子域，默认 `.sensecoreapi-oss.cn` |
| `RELAY_MAX_BYTES` / `RELAY_MAX_JOBS` / `RELAY_TIMEOUT_MS` / `RELAY_ATTEMPTS` | 可选，默认 300 MB / 8 / 5 分钟 / 3 次 |

## 部署（在中转机上）

1. 把本目录放到 `/opt/artifact-relay`，`.env` 只写 `RELAY_TOKEN=` 和 `RELAY_ALLOWED_HOSTS=`（令牌由本人从密码库填：`sudo /opt/artifact-relay/set-token.sh` 后粘贴，不回显、不进命令历史；新加坡机没有任何编辑器）。
2. `docker compose up -d --build`。容器只读根文件系统、去掉全部权限、非 root、限 512 MB，只听 `127.0.0.1:8095`。
3. 由那台机器已有的反向代理带 TLS 转进来。新加坡机（2026-12-18）：Caddy 是 Moonwell compose 里的容器，在桥接网络上，访问不到宿主机回环。做法：
   - 中转只在自己的网络 `relay_edge` 上（compose 已写好），不加入 `moonwell_moonwell`，免得碰到同机的 Moonwell 和 Beszel。
   - 把 Caddy 接进 `relay_edge`：先 `docker network connect relay_edge moonwell-caddy-1`，再在 Moonwell 仓库的 compose 里给 caddy 加上这个外部网络，否则下次部署 Moonwell 会丢。
   - Caddyfile 加一个站点（同样要提交进 Moonwell 仓库），证书照抄 Moonwell 站点的 DNS-01 写法：
     ```
     relay.actiwave.ai {
       tls { dns cloudflare {env.CLOUDFLARE_API_TOKEN} }
       reverse_proxy artifact-relay:8080
     }
     ```
   - Caddyfile 是单文件挂载：换了文件（sed -i、rsync）容器里看到的还是旧内容，reload 不生效，要重启 caddy（443 断几秒）。改完进容器确认内容。
   - 证书用 DNS-01：Caddy 用的 Cloudflare 令牌要能改 `actiwave.ai` 这个域的 DNS（Zone · DNS · Edit）。Moonwell 的令牌原先只为 `softwind.ai` 建的话，要在 Cloudflare 里给它加上 `actiwave.ai`，否则证书申请失败。
   - Cloudflare 的 `actiwave.ai` 域加 `relay` 的 A 记录指向这台机器，开代理（橙云）。Cloudflare 免费版等源站响应最多 100 秒，中转是边下边转发，不受影响。
   - 新加坡机的 443 只放行 Cloudflare 网段（INPUT 的 CF443 链，加上 Docker 转发走的 DOCKER-USER 链），所以只能经 Cloudflare 访问，也不能用 HTTP-01 / TLS-ALPN-01 申请证书。
4. 先在中转机上自测：`curl -s localhost:8095/health`；再从生产服务器用令牌请求一次 `/fetch`（别把带签名的地址打印出来）。
5. 生产 `.env` 填 `ARTIFACT_RELAY_URL`（中转的 https 根地址）和 `ARTIFACT_RELAY_TOKEN`，跑一次 Deploy。agent 启动日志会写「产物下载中转:… 走中转」。

## 停用

生产 `.env` 清空 `ARTIFACT_RELAY_URL` 再部署，agent 就回到直连；中转机上 `docker compose down`。
