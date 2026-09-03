import { SCHEMA_VERSION } from "@qianmu/dsl";
import Link from "next/link";

/**
 * 消费端首页(公开,SSR)。一站三区:此处人人可访;
 * 创作端 /create(creator)、管理端 /admin(admin)由各自路由守卫控制。
 */
export default function HomePage() {
  return (
    <>
      <nav className="site-nav">
        <Link className="brand" href="/">
          千幕
        </Link>
        <span className="spacer" />
        <Link href="/account">我的账号</Link>
        <Link href="/create">创作端</Link>
      </nav>
      <main className="page">
        <h1>千幕</h1>
        <p className="hint">千块幕布,千种一幕 —— 互动影游(AVG)创作与发布平台</p>
        <p className="hint">
          作品目录、详情与播放页将在此落地(当前 DSL schema v{SCHEMA_VERSION})。
        </p>
      </main>
    </>
  );
}
