"use client";

/** 文章里要读现在数据的几块:价格和额度、打开作品的按钮、首页「你正在做」、文章目录 */
import { useWikiFacts } from "@actiwave/api/react";
import { liveView, type LiveKey } from "@actiwave/wiki/facts";
import type { WorkPage } from "@actiwave/wiki";
import { wikiHref, wikiMeta } from "@actiwave/wiki/meta";
import Link from "next/link";
import { useEffect, useState } from "react";
import { IconArrowRight, IconRefresh } from "@/components/icons";
import { useToken } from "@/lib/token";
import { shortTitle, useCurrentWork, useDoing, workLink } from "./current-work";

export function LiveBlock({ name }: { name: LiveKey }) {
  const token = useToken();
  const { data, isError, refetch } = useWikiFacts(typeof token === "string", token !== undefined);
  if (isError)
    return (
      <p className="wiki-live-wait">
        现在读不到最新的数字。
        <button type="button" className="link-btn" onClick={() => void refetch()}>
          再试一次
        </button>
      </p>
    );
  if (!data) return <p className="wiki-live-wait">正在读取现在的数字…</p>;
  const view = liveView(name, data);
  return (
    <div className="wiki-live">
      {view.text.map((t) => (
        <p key={t}>{t}</p>
      ))}
      {view.note && (
        <p className="wiki-live-note">
          <IconRefresh size={14} /> {view.note}
        </p>
      )}
      {view.table && (
        <div className="wiki-table">
          <table>
            <thead>
              <tr>
                {view.table.head.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.table.rows.map(([what, model, cost]) => (
                <tr key={`${what}${model}`}>
                  <td>{what}</td>
                  <td>{model}</td>
                  <td>{cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view.cards && (
        <div className="wiki-cards">
          {view.cards.map((c) => (
            <section key={c.label}>
              <p>{c.label}</p>
              <strong>{c.value}</strong>
              <p>{c.note}</p>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** 打开正在做的作品的某一页;还没有作品时不显示(文章里的文字已经写了去哪里) */
export function WorkButton({ page }: { page: WorkPage }) {
  const current = useCurrentWork();
  if (!current) return null;
  const { href, label } = workLink(page, current.work);
  return (
    <p className="wiki-go">
      <Link className="btn btn-primary" href={href}>
        {label} <IconArrowRight size={15} />
      </Link>
      {current.total > 1 && <Link href="/create/projects">选别的作品</Link>}
    </p>
  );
}

/** 首页:按正在做的作品做到哪一步,推荐三篇 */
export function DoingCard() {
  const current = useCurrentWork();
  const doing = useDoing(current?.work.id);
  if (!current || !doing) return null;
  const { work } = current;
  return (
    <section className="wiki-doing">
      {/* eslint-disable-next-line @next/next/no-img-element -- 本地存储直出,非 next/image 托管 */}
      {work.coverUrl && <img src={work.coverUrl} alt="" width={128} height={72} />}
      <div>
        <p>
          {doing.before}《{shortTitle(work.title)}》{doing.after}，这几篇用得上
        </p>
        <ul>
          {doing.slugs.map((slug) => (
            <li key={slug}>
              <Link href={wikiHref(slug)}>{wikiMeta(slug)!.title}</Link>
            </li>
          ))}
        </ul>
      </div>
      <Link className="btn btn-secondary" href={`/create/projects/${work.id}/overview`}>
        回到作品
      </Link>
    </section>
  );
}

/** 「这一页」:有几节、现在看到哪一节 */
export function Toc({ items }: { items: Array<{ id: string; title: string }> }) {
  const [at, setAt] = useState(items[0]?.id);
  useEffect(() => {
    const root = document.querySelector(".wiki-scroll");
    const marks = items.map((i) => document.getElementById(i.id)).filter((el): el is HTMLElement => !!el);
    if (!root || !marks.length) return;
    const pick = () => {
      const top = root.getBoundingClientRect().top + 96;
      const end = root.scrollTop + root.clientHeight >= root.scrollHeight - 4;
      const passed = marks.filter((el) => el.getBoundingClientRect().top <= top);
      setAt((end && root.scrollTop > 0 ? marks.at(-1) : (passed.at(-1) ?? marks[0]))!.id);
    };
    pick();
    root.addEventListener("scroll", pick, { passive: true });
    return () => root.removeEventListener("scroll", pick);
  }, [items]);
  return (
    <nav className="wiki-toc" aria-label="这一页">
      <b>这一页</b>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <a href={`#${i.id}`} aria-current={i.id === at ? "true" : undefined}>
              {i.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
