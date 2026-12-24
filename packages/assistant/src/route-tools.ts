/**
 * 改章节路线(ADR-097):route_edit。暂存类,和 story_edit 一样只进改动集。
 * - 章节路线管章与章之间:走完一章,玩家从接在它后面的几章里自己挑下一章;章里面怎么走仍是剧情图;
 * - 第一次打开时照现在的走法连好(defaultRoute),玩起来和原来一样,再在上面改;
 * - 一个动作是卡片上的一项:接一条线连同把章加进路线算一项,移出一章连同它的接线算一项,改一章的几个设置各算一项;
 * - 改完还没接好的地方(没有开头、没有下一章、谁也进不去)写在结果里,让模型接着改;绕成圈、接回故事开头的当场拒绝。
 */
import { z } from "zod";
import { chapterShots, defaultRoute, MAX_CHAPTERS, routeNeighbors, routeUpstream, startChapter, type ChapterRoute, type Project, type RouteStop } from "@actiwave/dsl";
import { linkPosition, stopPosition, type RouteField, type RouteOp, type StopField } from "@actiwave/canvas-model";
import { chapterOrThrow, conditionOrThrow, ConditionInput, shotOrThrow, type EditContext } from "./edit-refs";
import { draftBuilder, type EditPlan, type EditTool } from "./edit-tools";
import { candidates } from "./format";
import { lineRoute, routeGaps, shotLookup } from "./route-view";
import { storylineOrThrow } from "./structure-tools";
import { ToolInputError, type ToolSpec } from "./tools";

const ChapterRef = z.string().min(1).max(100);

const RouteEditAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("switch"),
    on: z.boolean().describe("true = 打开(第一次打开会照剧情图现在的走法把各章连好,玩起来和原来一样),false = 关上(接好的线留着,玩起来一章接一章)"),
  }).strict(),
  z.object({
    action: z.literal("connect"),
    from: ChapterRef.describe("走完哪一章(章节名或 id)"),
    to: ChapterRef.describe("之后可以去哪一章;还不在路线上的章会一起加进来"),
  }).strict(),
  z.object({ action: z.literal("disconnect"), from: ChapterRef, to: ChapterRef }).strict(),
  z.object({
    action: z.literal("set_chapter"),
    chapter: ChapterRef,
    opens: z.union([z.enum(["any", "all"]), z.number().int().min(1).max(MAX_CHAPTERS)]).optional()
      .describe("前面接着几章时,走完几章才开:any 走完任意一章(默认),all 全走完,数字 = 走完这么多章"),
    condition: ConditionInput.nullable().optional().describe("开启条件(如好感度够高、去过某一章);null = 去掉条件"),
    whenLocked: z.enum(["show", "hide"]).optional().describe("条件没满足时:show 在选路页上锁着显示(默认),hide 完全不显示"),
    lockedHint: z.string().max(60).optional().describe("锁着时给玩家的一句提示,不要直接写变量名和数字;空字符串 = 去掉"),
    teaser: z.string().max(60).optional().describe("选路页上介绍这一章的一句话,不剧透;空字符串 = 去掉"),
    startsAt: z.string().min(1).max(100).nullable().optional().describe("这一章从哪一镜开始(分镜标题或 id);像开头的镜不止一个时才要写,null = 自动认"),
  }).strict(),
  z.object({
    action: z.literal("remove_chapter"),
    chapter: ChapterRef.describe("移出路线的章;接着它的线一起断开,章和分镜都还在,只是玩家在选路页上去不了"),
  }).strict(),
  z.object({
    action: z.literal("set_page"),
    title: z.string().max(40).optional().describe("选路页的标题,如「接下来驶向哪里」;空字符串 = 用默认的"),
    look: z.enum(["cards", "map"]).optional().describe("选路页的样子:cards 卡片,map 地图(底图和各章的位置由用户在「剧情 › 章节路线」页面上配)"),
    remindMissed: z.boolean().optional().describe("去了某一章就会错过别处时,先不先提醒玩家"),
  }).strict(),
]);
type RouteEditAction = z.infer<typeof RouteEditAction>;

export const RouteEditInput = z.object({
  storyline: z.string().max(100).optional().describe("剧情线的 id 或标题;只有一条线时可以不填"),
  edits: z.array(RouteEditAction).min(1).max(30).describe("按顺序执行"),
}).strict();

export const routeEditSpec: ToolSpec<z.infer<typeof RouteEditInput>> = {
  name: "route_edit",
  label: "改章节路线",
  tier: "stage",
  description:
    "改一条剧情线的章节路线:走完一章之后,玩家可以自己从哪几章里挑下一章。打开或关上(switch)、接线(connect,走完 from 可以去 to)、断开(disconnect)、" +
    "改一章的开启条件和说明(set_chapter)、把一章移出路线(remove_chapter)、改选路页(set_page)。" +
    "例:A 走完可以去 B 或 D,B 之后是 C,最后都到 E,就是 A→B、A→D、B→C、C→E、D→E,E 有两章接过来,走完任意一章就开,想要都走完才开就把 opens 设成 all。" +
    "每章一局只去一次;接在后面的章去过以后,排在它前面还没去的章就错过了。要让 B 和 D 先后都能去,就让它们互不相接、都接在 A 后面,并且都接到同一个更后面的章。" +
    "改之前先用 story_get 看 chapterRoute。章要先有(work_edit_meta 的 addChapters 加章,shot_edit 定分镜归哪一章)。" +
    "这和选择卡不是一回事:章里面的分叉用选择卡和 story_edit。修改只进暂存区,用户确认后才写进作品。",
  input: RouteEditInput,
};

function routeEditPlan(input: z.infer<typeof RouteEditInput>, ctx: EditContext): EditPlan {
  const b = draftBuilder(ctx);
  const lineId = storylineOrThrow(ctx.work.project, input.storyline).id;
  const project = () => b.work.project;
  const line = () => project().storylines.find((l) => l.id === lineId)!;
  const push = (ops: RouteOp[]) => b.push({ res: "route", line: lineId, ops });
  const title = (id: string) => project().chapters?.find((c) => c.id === id)?.title ?? id;
  const route = (): ChapterRoute => {
    const r = lineRoute(project(), line());
    if (!r) throw new ToolInputError("这条剧情线还没有章节路线,先用 switch 打开(on=true),它会照现在的走法把各章连好,再接着改。");
    return r;
  };
  const stopOrThrow = (r: ChapterRoute, ref: string): RouteStop => {
    const chapter = chapterOrThrow(project(), ref);
    const stop = r.stops.find((s) => s.chapter === chapter.id);
    if (!stop) throw new ToolInputError(`「${chapter.title}」不在路线上。路线上有:${candidates(r.stops.map((s) => title(s.chapter)))};要加进来用 connect 接上。`);
    return stop;
  };
  /** 改一个字段:和现在一样就不动 */
  const set = <T>(old: T | undefined, value: T | undefined) => ({ ...(old !== undefined ? { old } : {}), ...(value !== undefined ? { value } : {}) });
  const setStop = (chapter: string, field: StopField, value: unknown) => {
    const old = line().route!.stops.find((s) => s.chapter === chapter)![field];
    if (JSON.stringify(old) !== JSON.stringify(value)) push([{ op: "stop-set", chapter, field, ...set<unknown>(old, value) }]);
  };
  const setRoute = (field: RouteField, value: unknown) => {
    route(); // 还没有路线时在这里报错
    const old = line().route![field];
    if (JSON.stringify(old) !== JSON.stringify(value)) push([{ op: "route-set", field, ...set<unknown>(old, value) }]);
  };

  for (const edit of input.edits as RouteEditAction[]) {
    switch (edit.action) {
      case "switch": {
        const now = lineRoute(project(), line());
        if (now && (now.stops.length > 0 || !edit.on)) { setRoute("on", edit.on); break; }
        if (!edit.on) break;
        const opened = defaultRoute(line().graph, (project().chapters ?? []).map((c) => c.id), shotLookup(project()));
        if (opened.stops.length < 2) {
          throw new ToolInputError(`章节路线管的是章与章之间怎么走,这条线上至少要有两章放了分镜,现在${opened.stops.length ? "只有一章" : "一章都没有"}。先用 work_edit_meta 的 addChapters 加章,再用 shot_edit 把分镜归到各章。`);
        }
        push([...(now ? [{ op: "route-remove" as const, route: line().route! }] : []), { op: "route-create", route: opened }]);
        break;
      }
      case "connect": {
        const r = route();
        const from = chapterOrThrow(project(), edit.from).id;
        const to = chapterOrThrow(project(), edit.to).id;
        if (from === to) throw new ToolInputError("一章不能接到自己。");
        if (linkPosition(r, from, to) >= 0) break;
        if (startChapter(line().graph, shotLookup(project())) === to) throw new ToolInputError(`故事从「${title(to)}」开始,不能再接到它前面。`);
        if (routeUpstream(r, from).has(to)) throw new ToolInputError(`「${title(from)}」本来就排在「${title(to)}」后面,接回去会绕成圈,两章都打不开;要换先后就先断开原来的线。`);
        const added = [from, to].filter((c) => stopPosition(r, c) < 0);
        push([
          ...added.map((chapter, i): RouteOp => ({ op: "stop-add", stop: { chapter }, at: line().route!.stops.length + i })),
          { op: "link-add", link: { from, to }, at: line().route!.links.length },
        ]);
        break;
      }
      case "disconnect": {
        const r = route();
        const from = stopOrThrow(r, edit.from).chapter;
        const to = stopOrThrow(r, edit.to).chapter;
        const at = linkPosition(line().route!, from, to);
        if (at < 0) throw new ToolInputError(`「${title(from)}」后面没有接「${title(to)}」。它后面接着:${candidates(routeNeighbors(r).after.get(from)!.map(title)) || "没有"}。`);
        push([{ op: "link-remove", link: { from, to }, at }]);
        break;
      }
      case "remove_chapter": {
        const { chapter } = stopOrThrow(route(), edit.chapter);
        const raw = line().route!;
        if (startChapter(line().graph, shotLookup(project())) === chapter) throw new ToolInputError(`故事从「${title(chapter)}」开始,它不能移出路线。`);
        const ops: RouteOp[] = [];
        let links = raw.links.slice();
        for (let i = links.findIndex((l) => l.from === chapter || l.to === chapter); i >= 0; i = links.findIndex((l) => l.from === chapter || l.to === chapter)) {
          ops.push({ op: "link-remove", link: links[i]!, at: i });
          links = links.filter((_, k) => k !== i);
        }
        const at = stopPosition(raw, chapter);
        push([...ops, { op: "stop-remove", stop: raw.stops[at]!, at }]);
        break;
      }
      case "set_chapter": {
        const r = route();
        const stop = stopOrThrow(r, edit.chapter);
        const { chapter } = stop;
        const { action: _action, chapter: _chapter, ...fields } = edit;
        if (Object.values(fields).every((v) => v === undefined)) throw new ToolInputError("set_chapter 要给 opens、condition、whenLocked、lockedHint、teaser 或 startsAt。");
        const prev = routeNeighbors(r).before.get(chapter)!.length;
        if (edit.opens !== undefined) {
          if (typeof edit.opens === "number" && edit.opens > prev) throw new ToolInputError(`「${title(chapter)}」前面只接着 ${prev} 章,不能要求走完 ${edit.opens} 章;先把线接好。`);
          setStop(chapter, "open", edit.opens === "any" || edit.opens === 1 ? undefined : edit.opens);
        }
        if (edit.condition !== undefined) {
          if (edit.condition && prev === 0) throw new ToolInputError(`「${title(chapter)}」前面没有接别的章,玩家不是从选路页进来的,开启条件用不上;先用 connect 接到它前面的章后面。`);
          const condition = edit.condition ? conditionOrThrow(project(), edit.condition) : undefined;
          setStop(chapter, "condition", condition);
          // 条件去掉了,没满足时怎么显示、提示什么也一起去掉
          if (!condition) for (const field of ["lockedDisplay", "lockedHint"] as const) setStop(chapter, field, undefined);
        }
        const gated = !!route().stops.find((s) => s.chapter === chapter)!.condition;
        if ((edit.whenLocked === "hide" || edit.lockedHint?.trim()) && !gated) throw new ToolInputError(`「${title(chapter)}」没有开启条件,不会锁着,whenLocked 和 lockedHint 要和 condition 一起用。`);
        if (edit.whenLocked !== undefined) setStop(chapter, "lockedDisplay", edit.whenLocked === "hide" ? "hide" : undefined);
        if (edit.lockedHint !== undefined) setStop(chapter, "lockedHint", edit.lockedHint.trim() || undefined);
        if (edit.teaser !== undefined) setStop(chapter, "teaser", edit.teaser.trim() || undefined);
        if (edit.startsAt !== undefined) setStop(chapter, "entry", edit.startsAt === null ? undefined : entryOrThrow(project(), lineId, chapter, edit.startsAt));
        break;
      }
      case "set_page": {
        if (edit.title === undefined && edit.look === undefined && edit.remindMissed === undefined) throw new ToolInputError("set_page 要给 title、look 或 remindMissed。");
        if (edit.title !== undefined) setRoute("title", edit.title.trim() || undefined);
        if (edit.look !== undefined) setRoute("look", edit.look === "map" ? "map" : undefined);
        if (edit.remindMissed !== undefined) setRoute("warn", edit.remindMissed ? undefined : false);
        break;
      }
    }
  }
  const now = lineRoute(project(), line());
  const gaps = now?.on ? routeGaps(project(), lineId) : [];
  const notes = [
    now && !now.on ? "这条线的章节路线现在关着,玩家还不能自己挑;要让它生效就 switch 打开。" : "",
    gaps.length ? `还没接好的地方(不改的话发布前会被拦下):${gaps.slice(0, 5).join(" ")}${gaps.length > 5 ? ` 等 ${gaps.length} 处` : ""}` : "",
  ].filter(Boolean);
  return { drafts: b.drafts, ...(notes.length ? { note: notes.join(" ") } : {}) };
}

/** 一章从哪一镜开始:要归这一章、在这条线上 */
function entryOrThrow(project: Project, lineId: string, chapter: string, ref: string): string {
  const shot = shotOrThrow(project, ref);
  const inside = chapterShots(project.storylines.find((l) => l.id === lineId)!.graph, chapter, shotLookup(project));
  if (!inside.includes(shot.id)) {
    const names = inside.map((id) => project.shots.find((s) => s.id === id)?.title ?? id);
    throw new ToolInputError(`「${shot.title ?? shot.id}」不在这一章里。这一章的分镜:${candidates(names) || "还没有"}。`);
  }
  return shot.id;
}

export const ROUTE_TOOLS: EditTool[] = [{ spec: routeEditSpec, plan: routeEditPlan } as EditTool];
