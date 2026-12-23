import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { categoryLabel, WIKI_INDEX, wikiArticle, wikiMeta } from "@actiwave/wiki";
import { IconChevronRight } from "@/components/icons";
import { AskBar, AskCard } from "@/components/wiki/wiki-ask";
import { WikiBody } from "@/components/wiki/wiki-blocks";
import { Toc } from "@/components/wiki/wiki-live";

type Props = { params: Promise<{ slug: string }> };

export const generateStaticParams = () => WIKI_INDEX.map(({ slug }) => ({ slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const meta = wikiMeta((await params).slug);
  return meta ? { title: `${meta.title} · 凌波 Wiki`, description: meta.summary } : {};
}

function dayText(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${m} 月 ${d} 日`;
}

export default async function WikiArticlePage({ params }: Props) {
  const article = wikiArticle((await params).slug);
  if (!article) notFound();
  const live = article.sections.some((s) => s.blocks.some((b) => b.kind === "live" && b.key !== "join"));
  const toc = article.sections.flatMap((s) => (s.title ? [{ id: s.id, title: s.title }] : []));
  return (
    <div className="wiki-scroll">
      <div className="wiki-article">
        <main>
          <p className="wiki-crumb">
            <Link href="/wiki">Wiki</Link>
            <IconChevronRight size={12} />
            {categoryLabel(article.category)}
          </p>
          <h1>{article.title}</h1>
          <p className="wiki-updated">{live ? `说明更新于 ${dayText(article.updated)}，数字随后台设置变化` : `更新于 ${dayText(article.updated)}`}</p>
          <WikiBody sections={article.sections} slug={article.slug} />
        </main>
        <aside>
          {toc.length > 1 && <Toc items={toc} />}
          <AskCard />
        </aside>
      </div>
      <AskBar />
    </div>
  );
}
