"use client";

/**
 * 顶栏搜索在作品页里的形态:搜本作品的人物、场景、物品、分镜,选中直接跳过去(设计稿 P3)。
 * 末项保留「在公开作品中搜」,原来的全站搜索不丢。数据在第一次聚焦时才取(作品页预取多半已备好)。
 */
import { creatorProjectQueries } from "@actiwave/api/react";
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { IconSearch } from "@/components/icons";
import { searchWork, WORK_SEARCH_KIND_LABEL } from "@/lib/work-search";

export function WorkSearch({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [wanted, setWanted] = useState(false);
  const root = useRef<HTMLFormElement>(null);
  const listId = useId();
  const codex = useQuery({ ...creatorProjectQueries.codex(projectId), enabled: wanted, refetchOnWindowFocus: false });
  const appearances = useQuery({ ...creatorProjectQueries.codexAppearances(projectId), enabled: wanted });
  const hits = useMemo(
    () => searchWork(projectId, q, codex.data?.entities, appearances.data),
    [projectId, q, codex.data, appearances.data],
  );
  const loading = wanted && (codex.isLoading || appearances.isLoading);
  // 结果 + 末项「在公开作品中搜」
  const options = q.trim() ? [...hits.map((h) => ({ key: h.key, href: h.href })), { key: "public", href: `/?${new URLSearchParams({ q: q.trim() })}` }] : [];
  const show = open && options.length > 0;

  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    setQ("");
    (document.activeElement as HTMLElement | null)?.blur();
    router.push(href);
  };

  let group = "";
  return (
    <form
      ref={root}
      className="header-search work-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const target = options[Math.min(active, options.length - 1)];
        if (target) go(target.href);
      }}
    >
      <input
        role="combobox"
        aria-label="在本作品里搜索人物、场景、分镜"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show ? `${listId}-${active}` : undefined}
        placeholder="搜本作品的人物、场景、分镜…"
        maxLength={100}
        value={q}
        onFocus={() => {
          setWanted(true);
          setOpen(true);
        }}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            if (open && q) setOpen(false);
            else (e.target as HTMLInputElement).blur();
          } else if (e.key === "ArrowDown" && options.length) {
            e.preventDefault();
            setOpen(true);
            setActive((i) => (i + 1) % options.length);
          } else if (e.key === "ArrowUp" && options.length) {
            e.preventDefault();
            setActive((i) => (i - 1 + options.length) % options.length);
          }
        }}
      />
      <button type="submit" aria-label="搜索">
        <IconSearch size={15} />
      </button>
      {show && (
        <div className="work-search-panel">
          <ul id={listId} role="listbox" aria-label="搜索结果">
            {hits.map((h, i) => {
              const head = h.kind !== group ? WORK_SEARCH_KIND_LABEL[h.kind] : null;
              group = h.kind;
              return (
                <li
                  key={h.key}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`work-search-option${i === active ? " is-active" : ""}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => go(h.href)}
                >
                  {head && <span className="work-search-kind">{head}</span>}
                  <span className="work-search-label">{h.label}</span>
                  {h.hint && <span className="work-search-hint">{h.hint}</span>}
                </li>
              );
            })}
            {hits.length === 0 && (
              <li className="work-search-empty" role="presentation">
                {loading ? "读取中…" : "本作品里没有找到"}
              </li>
            )}
            <li
              id={`${listId}-${hits.length}`}
              role="option"
              aria-selected={active === hits.length}
              className={`work-search-option work-search-public${active === hits.length ? " is-active" : ""}`}
              onPointerEnter={() => setActive(hits.length)}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => go(options[options.length - 1]!.href)}
            >
              在公开作品中搜「{q.trim()}」
            </li>
          </ul>
        </div>
      )}
    </form>
  );
}
