import { SCHEMA_VERSION } from "@actiwave/dsl";

/**
 * 消费端首页(公开,SSR)。一站三区:此处人人可访;
 * 创作端 /create(creator)、管理端 /admin(admin)由各自路由守卫控制。
 */
export default function HomePage() {
  return (
    <>
      <main className="page">
        <h1>凌波 ActiWave</h1>
        <p className="hint">凌波逐浪,梦起千章 —— AI原生互动影游创作平台</p>
        <p className="hint">Act on waves, where stories rise.</p>
        <p className="hint">
          作品目录、详情与播放页将在此落地(当前 DSL schema v{SCHEMA_VERSION})。
        </p>
      </main>
    </>
  );
}
