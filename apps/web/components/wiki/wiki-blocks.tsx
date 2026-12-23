/** Wiki 正文(服务端渲染):文字直接出在页面里,只有名词小窗、按钮和会变的数字是客户端组件 */
import { FIGURES, termOf, wikiHref, type FigureKey, type WikiBlock, type WikiInline, type WikiSection } from "@actiwave/wiki";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { IconArrowRight, IconPlay } from "@/components/icons";
import { TermHint } from "@/components/term-hint";
import { LiveBlock, WorkButton } from "./wiki-live";

function Inline({ parts, slug }: { parts: WikiInline[]; slug: string }): ReactNode {
  return parts.map((p, i) => {
    if (p.kind === "link")
      return (
        <Link key={i} href={p.to.startsWith("/") ? p.to : wikiHref(p.to)}>
          {p.text}
        </Link>
      );
    if (p.kind === "term") {
      const term = termOf(p.word);
      // 正在看的就是这个词的解释:不用再指向自己
      return !term || term.slug === slug ? <Fragment key={i}>{p.text}</Fragment> : <TermHint key={i} word={p.word} href={wikiHref(term.slug)} />;
    }
    return p.bold ? <b key={i}>{p.text}</b> : <Fragment key={i}>{p.text}</Fragment>;
  });
}

const FIGURE_ART: Record<FigureKey, ReactNode> = {
  playback: (
    <>
      <div>
        <span className="wiki-figure-shot">
          {/* eslint-disable-next-line @next/next/no-img-element -- 站内 SVG */}
          <img src="/illustrations/wiki/parcel.svg" alt="" />
          <i>
            <IconPlay size={17} />
          </i>
        </span>
        有视频：播视频
      </div>
      <div>
        <span className="wiki-figure-shot">
          {/* eslint-disable-next-line @next/next/no-img-element -- 站内 SVG */}
          <img src="/illustrations/wiki/key.svg" alt="" />
        </span>
        只有首帧：显示首帧
      </div>
      <div>
        <span className="wiki-figure-shot text-only">
          <em>第四天，没有人再叫他的名字。</em>
        </span>
        都没有：只有文字
      </div>
    </>
  ),
};

function Block({ block, slug }: { block: WikiBlock; slug: string }) {
  switch (block.kind) {
    case "p":
      return (
        <p>
          <Inline parts={block.inline} slug={slug} />
        </p>
      );
    case "ul":
    case "ol": {
      const List = block.kind;
      return (
        <List>
          {block.items.map((item, i) => (
            <li key={i}>
              <Inline parts={item} slug={slug} />
            </li>
          ))}
        </List>
      );
    }
    case "work":
      return <WorkButton page={block.page} />;
    case "link":
      return (
        <p className="wiki-go">
          <Link className="btn btn-primary" href={block.href}>
            {block.label} <IconArrowRight size={15} />
          </Link>
        </p>
      );
    case "live":
      return <LiveBlock name={block.key} />;
    case "figure":
      return (
        <figure className="wiki-figure" role="img" aria-label={FIGURES[block.key]}>
          {FIGURE_ART[block.key]}
        </figure>
      );
  }
}

export function WikiBody({ sections, slug }: { sections: WikiSection[]; slug: string }) {
  return sections
    .filter((s) => s.blocks.length > 0 || s.title)
    .map((s) => (
      <section key={s.id} id={s.id} className={s.title ? undefined : "wiki-lead"}>
        {s.title && <h2>{s.title}</h2>}
        {s.blocks.map((b, i) => (
          <Block key={i} block={b} slug={slug} />
        ))}
      </section>
    ));
}
