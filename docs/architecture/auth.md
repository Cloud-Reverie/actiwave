# 认证与授权

> 相关决策：ADR-004、ADR-008～ADR-012、ADR-041。代码：`apps/server/src/common/guards/`、`common/casbin/`、`modules/auth`、`modules/users`、`modules/admin`。

## 认证

- 用户名 + 密码注册登录，密码 argon2id。注册后默认角色 `user`。
- 登录返回 JWT（HS256，`JWT_SECRET` 签名，有效期 `JWT_EXPIRES_IN`，默认 7 天），载荷只有 `sub`。前端存在 localStorage（`apps/web/lib/token.ts`），请求头 `Authorization: Bearer`。
- 全局 `JwtAuthGuard`：除 `@Public()` 路由外都要令牌；每次请求按 `sub` 查库取用户和角色，`banned` 返回 403。
- 登录防爆破：连续 5 次失败锁定 15 分钟（账号状态 `locked`，到期后下次正确登录自动解锁），管理端可手动解锁；nginx 对登录/注册另有每 IP 10 次/分钟限流。
- 改密不会使已签发的令牌失效；没有 refresh 令牌和吊销机制。
- 账号删除（ADR-049）：`DELETE /api/users/me` 需当前密码；账号置为 `deleted`，用户名改为 `deleted-<id>`、清空昵称邮箱头像、密码作废，移除角色、云存档与屏蔽关系，名下公开作品下线（发布快照与文件保留）。守卫对 `deleted` 返回 401，残留令牌即刻失效。
- `@Public()` 路由若带了有效令牌，守卫会顺带挂上用户（例如举报记录举报人）；令牌无效或缺失按游客处理，不会拒绝。
- 开通创作者（`POST /api/users/me/become-creator`）受 `CREATOR_INVITE_CODES` 控制：列表=须提交其一，`*`=开放，未设置时开发开放、生产关闭（只能管理员授予）。开通页就在创作端的访问守卫里：不是创作者的人点「开始创作」当场填邀请码，`GET` 同一路径说明要不要邀请码（ADR-094）。见 ADR-045。

## 授权

两层，缺一不可：

1. **路由级（Casbin）**：全局 `PermissionsGuard` 以（用户 id，路由模板，HTTP 方法）调用 `enforce`。路由模板取自 Nest 元数据（如 `/api/creator/projects/:id`），与策略的 `keyMatch2` 模式同构，不解析原始 URL。默认拒绝，命中 allow 放行，命中 deny 直接拒绝。
2. **资源级（service）**：作品、资产等按 owner 校验，非作者一律返回 404。新增接口必须自行做这一步，Casbin 不负责。

策略存储：`casbin_rule` 表存路径规则（p）和角色继承（g）；`user_roles` 存用户与角色绑定，由自定义 Adapter 一并加载到进程内 enforcer。角色或规则变化后调用 `CasbinService.reload()` 全量重载（注册、开通创作者、管理端修改都会触发）。

角色金字塔：`user` ← `creator` ← `admin`（继承上级全部规则）。所有规则挂在具体角色上，没有 `*` 主体；没有角色的账号没有任何 API 权限。

页面访问也走同一张策略表：前端用 `GET /api/users/can?path=&method=` 自查，`RequireAccess` 按当前路径决定是否渲染（`apps/web/lib/auth-guards.tsx`）。

## 公开接口

`@Public()` 的路由：`auth/*`、`health/*`、`docs/*`、`works` 的 GET（公开作品、详情、Bundle、文件清单）与举报 POST、`files/*`（所有存储文件匿名可读）、`builder/*`（改用 `BUILDER_TOKEN` 鉴权）。

## 已知问题

- 角色同时存在于数据库和内存 enforcer，靠 `reload()` 同步；不支持多实例。
- 令牌在 localStorage 中且有效期长，XSS 可窃取。
- 锁定逻辑对已知用户名可被他人触发；已锁定账号返回 429、未知用户返回 401，可用于枚举用户名。
- `/api/files/*` 无访问控制，私有草稿素材和私有作品导出包只要拿到 URL 即可下载。
