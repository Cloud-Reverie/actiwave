"use client";

/** 凌波 Wiki 的导航:文章页左边的目录,手机上的顶栏(返回、搜索、目录) */
import { articlesOf, WIKI_CATEGORIES, wikiHref, wikiMeta, type WikiCategory } from "@actiwave/wiki/meta";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconList, IconSearch } from "@/components/icons";
import { SideSheet } from "@/components/side-sheet";
import { CATEGORY_ICONS } from "@/components/wiki/category-icons";

export const slugFromPath = (pathname: string | null): string | null => /^\/wiki\/([^/]+)/.exec(pathname ?? "")?.[1] ?? null;

function Tree({ slug, onPick }: { slug: string | null; onPick?: () => void }) {
  const current = slug ? wikiMeta(slug)?.category : undefined;
  const [opened, setOpened] = useState<Partial<Record<WikiCategory, boolean>>>({});
  // 换到别的分类的文章时,那一类展开;手动展开的留着
  useEffect(() => {
    if (current) setOpened((v) => ({ ...v, [current]: true }));
  }, [current]);
  return (
    <ul className="wiki-tree">
      {WIKI_CATEGORIES.map((c) => {
        const Icon = CATEGORY_ICONS[c.key];
        const open = opened[c.key] ?? c.key === current;
        return (
          <li key={c.key}>
            <button type="button" aria-expanded={open} onClick={() => setOpened((v) => ({ ...v, [c.key]: !open }))}>
              <Icon size={15} />
              {c.label}
              {open ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
            </button>
            {open && (
              <ul>
                {articlesOf(c.key).map((m) => (
                  <li key={m.slug}>
                    <Link href={wikiHref(m.slug)} aria-current={m.slug === slug ? "page" : undefined} onClick={onPick}>
                      {m.title}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** 桌面和平板:文章页左边常驻的目录;首页不显示 */
export function WikiSidebar() {
  const slug = slugFromPath(usePathname());
  if (!slug) return null;
  return (
    <nav className="wiki-side" aria-label="Wiki 目录">
      <Link className="wiki-side-home" href="/wiki">
        凌波 Wiki
      </Link>
      <Tree slug={slug} />
    </nav>
  );
}

/** 手机:代替全站顶栏的一行 */
export function WikiBar() {
  const pathname = usePathname();
  const router = useRouter();
  const slug = slugFromPath(pathname);
  const [listing, setListing] = useState(false);
  useEffect(() => setListing(false), [pathname]);
  // 首页的返回:有来处就回去,直接打开的回站点首页
  const back = () => (window.history.length > 1 ? router.back() : router.push("/"));
  return (
    <header className="wiki-bar">
      {slug ? (
        <Link href="/wiki" aria-label="回到 Wiki 首页">
          <IconChevronLeft size={20} />
        </Link>
      ) : (
        <button type="button" aria-label="返回" onClick={back}>
          <IconChevronLeft size={20} />
        </button>
      )}
      <Link className="wiki-bar-title" href="/wiki">
        凌波 Wiki
      </Link>
      <Link href="/wiki#search" aria-label="搜索 Wiki">
        <IconSearch size={20} />
      </Link>
      <button type="button" aria-label="目录" aria-haspopup="dialog" onClick={() => setListing(true)}>
        <IconList size={20} />
      </button>
      <SideSheet open={listing} title="Wiki 目录" onClose={() => setListing(false)} guardChanges={false}>
        <Tree slug={slug} onPick={() => setListing(false)} />
      </SideSheet>
    </header>
  );
}
