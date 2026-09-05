/**
 * 沉浸式路由约定:路径以 /graph 结尾(分支图/分镜画布等)时,
 * 站点顶部栏与创作端侧边栏自动隐藏,页面自身铺满视口。
 * SSR 同样生效(usePathname 服务端可得),无壳闪烁。
 */
export function isImmersivePath(pathname: string | null | undefined): boolean {
  return !!pathname && /\/graph\/?$/.test(pathname);
}
