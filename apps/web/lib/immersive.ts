/**
 * 沉浸式路由约定:分支图画布(/graph)与分镜画布(/graph/shot/{id})时,
 * 站点顶部栏与创作端侧边栏自动隐藏,页面自身铺满视口。
 * SSR 同样生效(usePathname 服务端可得),无壳闪烁。
 */
export function isImmersivePath(pathname: string | null | undefined): boolean {
  return !!pathname && /\/graph(\/shot\/[^/]+)?\/?$/.test(pathname);
}
