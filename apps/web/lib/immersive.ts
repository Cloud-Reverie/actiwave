/**
 * 沉浸式路由约定:画布栈三层(作品 /create/projects/{id}、分支图 /graph、
 * 分镜 /graph/shot/{id})时,站点顶部栏与创作端侧边栏自动隐藏,页面自身铺满视口。
 * 播放页(/works/{id}/play 草稿试玩 /create/projects/{id}/play)同样沉浸(ADR-028)。
 * SSR 同样生效(usePathname 服务端可得),无壳闪烁。
 * 注意:作品列表 /create/projects(无 id 段)不是画布,不沉浸。
 */
export function isImmersivePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    /\/graph(\/shot\/[^/]+)?\/?$/.test(pathname) ||
    /\/codex\/?$/.test(pathname) ||
    /^\/create\/projects\/[^/]+\/play\/?$/.test(pathname) ||
    /^\/works\/[^/]+\/play\/?$/.test(pathname) ||
    /^\/create\/projects\/[^/]+\/?$/.test(pathname)
  );
}
