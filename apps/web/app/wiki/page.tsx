import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { articlesOf, categoryLabel, searchWiki, WIKI_CATEGORIES, wikiHref } from "@actiwave/wiki";
import { IconSearch } from "@/components/icons";
import { CATEGORY_ICONS } from "@/components/wiki/category-icons";
import { AskBand } from "@/components/wiki/wiki-ask";
import { DoingCard } from "@/components/wiki/wiki-live";

export const metadata: Metadata = { title: "凌波 Wiki · 凌波 ActiWave", description: "平台怎么用、名词是什么意思、点数怎么算，都在这里。" };

const Q_MAX = 60;

export default async function WikiHomePage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim().slice(0, Q_MAX) ?? "";
  return (
    <div className="wiki-scroll">
      <main className="wiki-home">
        <h1>凌波 Wiki</h1>
        <p className="wiki-sub">平台怎么用、名词是什么意思、点数怎么算，都在这里。</p>
        <Form action="/wiki" className="wiki-search" role="search">
          <IconSearch size={19} />
          {/* key:从顶栏换了问题再搜时,框里跟着变 */}
          <input key={query} id="search" name="q" defaultValue={query} aria-label="搜索 Wiki" placeholder="例如：试玩时为什么没有画面" maxLength={Q_MAX} />
          <button type="submit" className="btn btn-primary">
            搜索
          </button>
        </Form>
        {query ? <Results query={query} /> : <Shelves />}
        <AskBand />
      </main>
    </div>
  );
}

function Shelves() {
  return (
    <>
      <DoingCard />
      <div className="wiki-shelves">
        {WIKI_CATEGORIES.map((c) => {
          const Icon = CATEGORY_ICONS[c.key];
          return (
            <section key={c.key}>
              <h2>
                <Icon size={18} />
                {c.label}
              </h2>
              <ul>
                {articlesOf(c.key).map((m) => (
                  <li key={m.slug}>
                    <Link href={wikiHref(m.slug)}>{m.title}</Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Results({ query }: { query: string }) {
  const hits = searchWiki(query);
  return (
    <section className="wiki-results" aria-label="搜索结果">
      <p className="wiki-results-head">
        {hits.length > 0 ? `和「${query}」有关的 ${hits.length} 篇` : `没有找到和「${query}」有关的文章，换个说法试试。`}
        <Link href="/wiki">看全部文章</Link>
      </p>
      <ul>
        {hits.map(({ article, section, snippet }) => (
          <li key={article.slug}>
            <Link href={wikiHref(article.slug)}>
              <b>{article.title}</b>
              <span>
                {categoryLabel(article.category)}
                {section ? ` · ${section}` : ""}
              </span>
              <p>{snippet}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
