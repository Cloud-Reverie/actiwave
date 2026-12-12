import Link from "next/link";
import { notFound } from "next/navigation";
import { WorksListQuerySchema, WorksListResponseSchema } from "@actiwave/api";
import { WorkCard } from "./work-card";
import { PublicCollection } from "./public-collection";
export type PublicSearch = {
  q?: string;
  cursor?: string;
  remixable?: string;
  name?: string;
};
export async function PublicWorks({
  search,
  authorId,
}: {
  search: PublicSearch;
  authorId?: string;
}) {
  const query = WorksListQuerySchema.safeParse({
    q: search.q,
    cursor: search.cursor,
    remixable: search.remixable,
    authorId,
    limit: 24,
  });
  // 创作者主页的 id 不合法 = 链接错了,直接走 404,而不是提示「清除筛选」
  if (authorId && !query.success && query.error.issues.some((i) => i.path[0] === "authorId")) notFound();
  let error: string | null = null;
  let result: {
    items: import("@actiwave/api").WorksListItem[];
    nextCursor: string | null;
  } = { items: [], nextCursor: null };
  const params = new URLSearchParams({ limit: "24" });
  if (query.success) {
    for (const key of ["q", "cursor", "authorId", "remixable"] as const) {
      const value = query.data[key];
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    try {
      const res = await fetch(
        `${process.env.API_INTERNAL_URL ?? "http://localhost:3001"}/api/works?${params}`,
        { cache: "no-store" },
      );
      if (!res.ok) throw new Error();
      result = WorksListResponseSchema.parse(await res.json());
    } catch {
      error = "暂时无法加载作品，请稍后重试。";
    }
  } else error = "搜索条件无效，请清除筛选后重试。";
  const path = authorId ? `/creator/${encodeURIComponent(authorId)}` : "/";
  const link = (cursor?: string) => {
    const q = new URLSearchParams();
    if (search.q) q.set("q", search.q);
    if (search.remixable === "true") q.set("remixable", "true");
    if (authorId && search.name) q.set("name", search.name);
    if (cursor) q.set("cursor", cursor);
    return `${path}${q.size ? "?" + q : ""}`;
  };
  const remixToggle = (() => {
    const q = new URLSearchParams();
    if (search.q) q.set("q", search.q);
    if (search.remixable !== "true") q.set("remixable", "true");
    if (authorId && search.name) q.set("name", search.name);
    return `${path}${q.size ? "?" + q : ""}`;
  })();
  const name = result.items[0]?.author.nickname ?? search.name ?? "创作者";
  const header = authorId ? (
    <div className="creator-banner">
      <span className="creator-avatar">{name.slice(0, 1)}</span>
      <div>
        <div className="eyebrow">CREATOR</div>
        <h1>{name}的故事空间</h1>
        <p>在这里，与你分享每一个选择。</p>
      </div>
    </div>
  ) : (
    <section className="discovery-hero">
      <div className="hero-orbit" aria-hidden />
      <div className="hero-copy">
        <div className="eyebrow">ACT ON WAVES, WHERE STORIES RISE</div>
        <h1>
          让想象，<span>自由生长。</span>
        </h1>
        <p>用 AI 创作属于你的互动影游，让每一个选择都有回响。</p>
        <div className="hero-buttons">
          <Link className="btn btn-primary" href="/create/new">
            开始创作 →
          </Link>
          <a className="btn btn-secondary" href="#public-works">
            探索故事
          </a>
        </div>
      </div>
    </section>
  );
  return (
    <PublicCollection
      scope={authorId ? "creator" : "public"}
      header={header}
      filters={
        <>
          <div className="public-title" id="public-works">
            <h2>{authorId ? "已发布作品" : "发现好故事"}</h2>
            <span className="hint">走进故事，写下你的选择。</span>
          </div>
          {/* 宽屏顶栏已有搜索框,这里的输入框只在手机/抽屉档显示(顶栏那档藏了搜索) */}
          <form
            className="public-search"
            action={path}
            method="get"
            role="search"
          >
            <input
              name="q"
              defaultValue={search.q ?? ""}
              maxLength={100}
              aria-label="搜索作品标题"
              placeholder="搜索作品标题…"
              enterKeyHint="search"
            />
            {search.remixable === "true" && <input type="hidden" name="remixable" value="true" />}
          </form>
          <Link
            className={`filter-chip${search.remixable === "true" ? " active" : ""}`}
            href={remixToggle}
            aria-pressed={search.remixable === "true"}
            scroll={false}
          >
            只看可改编
          </Link>
        </>
      }
      pager={
        search.cursor || result.nextCursor ? (
          <>
            <span className="spacer" />
            {search.cursor && (
              <Link className="btn btn-secondary btn-sm" href={link()}>
                返回首批
              </Link>
            )}
            {result.nextCursor && (
              <Link
                className="btn btn-secondary btn-sm"
                href={link(result.nextCursor)}
              >
                下一批 →
              </Link>
            )}
          </>
        ) : null
      }
    >
      {error ? (
        <div className="list-state public-empty" role="alert">
          <h2>作品暂时未能抵达</h2>
          <p>{error}</p>
          <a
            className="btn btn-secondary"
            href={query.success ? link(search.cursor) : path}
          >
            重新加载
          </a>
        </div>
      ) : result.items.length ? (
        result.items.map((w) => <WorkCard key={w.id} work={w} />)
      ) : (
        <div className="list-state public-empty">
          <h2>
            {search.q || search.remixable
              ? "还没有找到这个故事"
              : authorId
                ? "这里还没有公开作品"
                : "故事，正待开始"}
          </h2>
          <p>
            {search.q || search.remixable
              ? "试试其他标题，或清除筛选。"
              : authorId
                ? "这位创作者还没有发布公开作品，先去看看别的故事吧。"
                : "这里将展示创作者发布的公开作品。"}
          </p>
          <Link
            className="btn btn-primary"
            href={search.q || search.remixable ? path : authorId ? "/" : "/create/new"}
          >
            {search.q || search.remixable ? "清除筛选" : authorId ? "去发现作品" : "开始创作"}
          </Link>
        </div>
      )}
    </PublicCollection>
  );
}
