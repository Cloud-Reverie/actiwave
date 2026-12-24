/**
 * 发布前检查的故事部分(ADR-094、ADR-097):哪几处会拦住发布、每一种选法走不走得到结局、章节路线有几种先后。
 * 拦不拦的规则和服务端发布时同一套(dsl 的 routeProblems、runtime-core 的 routePlayProblems)。纯函数,页面与测试共用。
 */
import type { PlayProblem } from "@actiwave/dsl";
import { bundleProblems, routeOrderNotes, routePlayProblems, routeSummary, type PathReport, type PlayBundle } from "@actiwave/runtime-core";

export interface StoryVerdict {
  /** 章节路线上要先改好的,一处一条 */
  problems: PlayProblem[];
  /** 不拦发布、说一声的:先后能自己挑的章里把数设死了 */
  notes: PlayProblem[];
  /** 走不到结局的选法数 */
  lost: number;
  ways: number;
  /** 选法太多,没有全部查完 */
  truncated: boolean;
  /** 打开了章节路线、每种先后都能走到结局的剧情线 */
  routes: Array<{ title: string; orders: string }>;
  /** 每条剧情线都由章节路线带着走:「故事走得通」不用另说一遍 */
  routed: boolean;
}

/** report 为 null = 没算出来:只给不用算就知道的 */
export function storyVerdict(bundle: PlayBundle, report: PathReport | null): StoryVerdict {
  const problems = bundleProblems(bundle).route;
  const notes = routeOrderNotes(bundle);
  if (!report) return { problems, notes, lost: 0, ways: 0, truncated: false, routes: [], routed: false };
  problems.push(...routePlayProblems(bundle, report));
  const routes = bundle.storylines.flatMap((l) => {
    const s = l.route ? routeSummary(report, l.id) : null;
    return s?.allEnd ? [{ title: l.title || "剧情线", orders: s.more ? `不止 ${s.orders} 种` : `${s.orders} 种` }] : [];
  });
  return {
    problems,
    notes,
    lost: report.ways - report.outcomes.ending,
    ways: report.ways,
    truncated: report.truncated,
    routes,
    routed: routes.length === bundle.storylines.length,
  };
}
