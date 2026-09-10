import Link from "next/link";

/**
 * 创作者主页 · 占位页(2026-09-11):改编品卡片「@作者」链接的落点。
 * 仅展示昵称(searchParams.name,可选)与即将上线文案;正式主页(作品列表/关注)后续立项。
 */
export const dynamic = "force-dynamic";

export default async function CreatorHomePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ name?: string }>;
}) {
  const { id } = await params;
  const { name } = await searchParams;
  return (
    <main className="page works-page">
      <h1>@{name ?? "创作者"}</h1>
      <p className="hint">创作者主页即将上线,敬请期待。</p>
      <p className="hint" style={{ fontSize: 12, opacity: 0.6 }}>
        主页标识:{id}
      </p>
      <p style={{ marginTop: 24 }}>
        <Link className="works-empty-cta" href="/">
          ← 返回作品列表
        </Link>
      </p>
    </main>
  );
}
