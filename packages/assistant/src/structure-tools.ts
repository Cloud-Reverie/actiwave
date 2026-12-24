/**
 * 第二期的结构类写工具(ADR-088):story_edit 改剧情图,shot_create 新建分镜。都是暂存类,和 shot_edit 一样只进改动集。
 * - 剧情图按剧情线改:节点和连线都按分镜认(一镜在一条线上只挂一个节点),「开始」指开始节点;
 * - 一个动作是卡片上的一项:加一镜连同接进来、接出去的连线算一项,拿掉一镜连同它的连线算一项;
 * - 改完整张图过一遍 graphSaveIssues(条件里的变量、结局不能有后续、只能有一个开始;还没有结局不拦),不过就整个调用不暂存,错误写明怎么改;
 *   剧情图页保存时也走这一道校验,所以小秘书不能留下一张存不进去的图;
 * - 新的条件边默认排在同一镜的兜底边(不设条件的那条)前面,不然永远轮不到它。
 */
import { z } from "zod";
import { graphSaveIssues, Shot, withContentIds, type Graph, type GraphNode, type Project, type Storyline } from "@actiwave/dsl";
import { edgePosition, nodeAfter, readEdge, type GraphOp } from "@actiwave/canvas-model";
import type { ChangeDraft } from "./changeset";
import {
  chapterOrThrow,
  conditionOrThrow,
  ConditionInput,
  idsOf,
  shotOrThrow,
  speakerOrThrow,
  type EditContext,
} from "./edit-refs";
import { draftBuilder, type EditPlan, type EditTool } from "./edit-tools";
import { candidates, findStoryline } from "./read-tools";
import { ToolInputError, type ToolSpec } from "./tools";

const START = new Set(["开始", "start", "起点"]);

export function storylineOrThrow(project: Project, ref: string | undefined): Storyline {
  const lines = project.storylines;
  if (!ref?.trim()) {
    if (lines.length === 1) return lines[0]!;
    throw new ToolInputError(`这部作品有 ${lines.length} 条剧情线,要写 storyline:${candidates(lines.map((l) => `${l.title ?? l.id}(${l.id})`))}。`);
  }
  const hit = findStoryline(project, ref);
  if (!hit) throw new ToolInputError(`没有剧情线「${ref}」。现有:${candidates(lines.map((l) => `${l.title ?? l.id}(${l.id})`))}。`);
  return hit;
}

const lineName = (l: Storyline) => l.title?.trim() || l.id;

/** 剧情线上的节点:「开始」或分镜的 id、标题 */
function nodeOrThrow(project: Project, line: Storyline, ref: string): GraphNode {
  if (START.has(ref.trim())) {
    const start = line.graph.nodes.find((n) => n.kind === "start");
    if (start) return start;
  }
  const shot = shotOrThrow(project, ref);
  const node = line.graph.nodes.find((n) => n.kind !== "start" && n.shot === shot.id);
  if (!node) {
    const on = line.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [project.shots.find((s) => s.id === n.shot)?.title ?? n.shot]));
    throw new ToolInputError(`「${shot.title ?? shot.id}」不在剧情线「${lineName(line)}」上。这条线上有:${candidates(on)};要加进来用 add_node。`);
  }
  return node;
}

const nodeLabel = (project: Project, n: GraphNode) => (n.kind === "start" ? "开始" : project.shots.find((s) => s.id === n.shot)?.title ?? n.shot);

/** 新连线排在同一起点的第几条:带条件的排在第一条不设条件的连线前面,不带条件的排最后 */
function defaultPosition(graph: Graph, from: string, guarded: boolean): number {
  const same = graph.edges.filter((e) => e.from === from);
  if (!guarded) return same.length;
  const fallback = same.findIndex((e) => !e.guard);
  return fallback < 0 ? same.length : fallback;
}

function edgeAdd(project: Project, line: Storyline, from: GraphNode, to: GraphNode, guard: ConditionInput | undefined, label: string | undefined): Extract<GraphOp, { op: "edge-add" }> {
  const g = line.graph;
  if (!guard) {
    const open = g.edges.find((e) => e.from === from.id && !e.guard);
    if (open && open.to !== to.id) {
      throw new ToolInputError(`「${nodeLabel(project, from)}」往后已经有一条不设条件的连线(去「${nodeLabel(project, g.nodes.find((n) => n.id === open.to)!)}」),再加一条不设条件的永远轮不到;给新连线加 guard,或先 disconnect 原来那条。`);
    }
  }
  const edge = { from: from.id, to: to.id, ...(guard ? { guard: conditionOrThrow(project, guard) } : {}), ...(label?.trim() ? { label: label.trim() } : {}) };
  return { op: "edge-add", edge, at: defaultPosition(g, from.id, !!guard) };
}

function edgeRemoves(line: Storyline, nodeId: string): GraphOp[] {
  // 逐条删,位置按删之前那一刻算(撤销时按同样的位置放回)
  const ops: GraphOp[] = [];
  let edges = line.graph.edges.slice();
  for (;;) {
    const i = edges.findIndex((e) => e.from === nodeId || e.to === nodeId);
    if (i < 0) break;
    const edge = edges[i]!;
    const at = edges.filter((e) => e.from === edge.from).indexOf(edge);
    ops.push({ op: "edge-remove", edge, at });
    edges = edges.filter((_, k) => k !== i);
  }
  return ops;
}

function checkGraph(project: Project, line: Storyline): void {
  const issues = graphSaveIssues(line.graph, { variables: project.variables, shotIds: new Set(project.shots.map((s) => s.id)), chapterIds: new Set((project.chapters ?? []).map((c) => c.id)) });
  if (issues.length) throw new ToolInputError(`改完以后剧情线「${lineName(line)}」存不进去:${issues.slice(0, 3).map((i) => i.message).join(";")}。请换个改法。`);
}

// ---------- story_edit ----------

const Ref = z.string().min(1).max(100);
const Label = z.string().max(200);

const StoryEditAction = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add_node"),
    shot: Ref.describe("要加进剧情线的分镜(id 或标题;刚用 shot_create 建的也行)"),
    after: Ref.optional().describe("从哪一镜接过来(分镜 id、标题,或「开始」)"),
    guard: ConditionInput.optional().describe("从 after 走到这一镜的条件;不填 = 不设条件"),
    label: Label.optional().describe("连线上显示的文字"),
    before: Ref.optional().describe("这一镜往后接哪一镜;不给 guard 且 after 和 before 原来直接相连时,新的一镜插在两者之间(原来那条连线换成经过它)"),
    ending: z.boolean().optional().describe("true = 这一镜是结局(结局不能往后接)"),
  }).strict(),
  z.object({
    action: z.literal("remove_node"),
    shot: Ref.describe("要从剧情线上拿掉的分镜;连着它的连线一起删,分镜本身的内容还在"),
  }).strict(),
  z.object({
    action: z.literal("set_ending"),
    shot: Ref,
    ending: z.boolean().describe("true = 设成结局(要先没有往后的连线),false = 改回普通分镜"),
  }).strict(),
  z.object({
    action: z.literal("connect"),
    from: Ref.describe("起点:分镜 id、标题或「开始」"),
    to: Ref.describe("终点:分镜 id 或标题"),
    guard: ConditionInput.optional(),
    label: Label.optional(),
    position: z.number().int().min(1).max(50).optional().describe("排在起点往后的第几条(从 1 起);不填:带条件的排在不设条件的那条前面,不带条件的排最后"),
  }).strict(),
  z.object({ action: z.literal("disconnect"), from: Ref, to: Ref }).strict(),
  z.object({
    action: z.literal("set_edge"),
    from: Ref,
    to: Ref,
    guard: ConditionInput.nullable().optional().describe("新的条件;null = 去掉条件"),
    label: Label.optional().describe("新的连线文字;空字符串 = 去掉"),
  }).strict(),
  z.object({
    action: z.literal("move_edge"),
    from: Ref,
    to: Ref,
    position: z.number().int().min(1).max(50).describe("挪到起点往后的第几条(从 1 起)"),
  }).strict(),
]);
type StoryEditAction = z.infer<typeof StoryEditAction>;

export const StoryEditInput = z.object({
  storyline: z.string().max(100).optional().describe("剧情线的 id 或标题;只有一条线时可以不填"),
  edits: z.array(StoryEditAction).min(1).max(20).describe("按顺序执行"),
}).strict();

export const storyEditSpec: ToolSpec<z.infer<typeof StoryEditInput>> = {
  name: "story_edit",
  label: "改剧情图",
  tier: "stage",
  description:
    "改一条剧情线的剧情图:把分镜加进剧情线并接上连线(add_node)、从剧情线上拿掉一镜(remove_node,连线一起删,分镜内容还在)、" +
    "设成结局或改回普通分镜(set_ending)、加连线(connect)、删连线(disconnect)、改连线的条件和文字(set_edge)、调同一镜往后连线的先后(move_edge)。" +
    "同一镜往后的连线按先后判断条件,第一条满足的通行,不设条件的那条是兜底。条件写变量名、比较和值,变量要先在作品里声明。" +
    "改之前先用 story_get 读这条线。新分镜先用 shot_create 建(它也能顺手接进剧情线)。" +
    "选择卡上选项的跳转在分镜里,用 shot_edit 改;分镜归哪一章、结局基调和提示也用 shot_edit。修改只进暂存区,用户确认后才写进作品。",
  input: StoryEditInput,
};

function storyEditPlan(input: z.infer<typeof StoryEditInput>, ctx: EditContext): EditPlan {
  const ids = idsOf(ctx);
  const b = draftBuilder(ctx);
  const lineId = storylineOrThrow(ctx.work.project, input.storyline).id;
  const line = () => b.work.project.storylines.find((l) => l.id === lineId)!;
  const push = (ops: GraphOp[]) => b.push({ res: "graph", line: lineId, ops });
  for (const edit of input.edits as StoryEditAction[]) {
    const project = b.work.project;
    const l = line();
    switch (edit.action) {
      case "add_node": {
        const shot = shotOrThrow(project, edit.shot);
        if (l.graph.nodes.some((n) => n.kind !== "start" && n.shot === shot.id)) throw new ToolInputError(`「${shot.title ?? shot.id}」已经在剧情线「${lineName(l)}」上了;要改连线用 connect、disconnect。`);
        if (edit.ending && edit.before) throw new ToolInputError("结局不能往后接,ending 和 before 不能一起给。");
        if (!edit.after && (edit.guard || edit.label)) throw new ToolInputError("guard、label 是从 after 接过来那条连线的,要和 after 一起给。");
        const node = { id: ids.id("n"), kind: edit.ending ? "ending" as const : "shot" as const, shot: shot.id };
        const ops: GraphOp[] = [{ op: "node-add", node }];
        const withNode: Storyline = { ...l, graph: { ...l.graph, nodes: [...l.graph.nodes, node] } };
        const from = edit.after ? nodeOrThrow(project, l, edit.after) : undefined;
        const to = edit.before ? nodeOrThrow(project, l, edit.before) : undefined;
        const direct = from && to && !edit.guard ? readEdge(l.graph, from.id, to.id) : undefined;
        if (from && to && direct) {
          // 插在两镜之间(没给条件时):原来直连的那条换成经过新的一镜,先后不变,原来的条件和文字留在前一段。
          // 先加新连线(排在原来那条前面)再删原来那条,撤销时原来那条正好回到原处
          const at = edgePosition(l.graph, from.id, to.id)!;
          const label = edit.label !== undefined ? edit.label.trim() || undefined : direct.label;
          ops.push(
            { op: "edge-add", edge: { from: from.id, to: node.id, ...(direct.guard ? { guard: direct.guard } : {}), ...(label ? { label } : {}) }, at },
            { op: "edge-remove", edge: direct, at: at + 1 },
            { op: "edge-add", edge: { from: node.id, to: to.id }, at: 0 },
          );
        } else {
          if (from) ops.push(edgeAdd(project, withNode, from, node, edit.guard, edit.label));
          if (to) ops.push({ op: "edge-add", edge: { from: node.id, to: to.id }, at: 0 });
        }
        push(ops);
        break;
      }
      case "remove_node": {
        const node = nodeOrThrow(project, l, edit.shot);
        if (node.kind === "start") throw new ToolInputError("开始节点不能拿掉。");
        push([...edgeRemoves(l, node.id), { op: "node-remove", node: { id: node.id, kind: node.kind, shot: node.shot }, after: nodeAfter(l.graph, node.id) }]);
        break;
      }
      case "set_ending": {
        const node = nodeOrThrow(project, l, edit.shot);
        if (node.kind === "start") throw new ToolInputError("开始节点不能设成结局。");
        const value = edit.ending ? "ending" as const : "shot" as const;
        if (node.kind === value) break;
        if (value === "ending" && l.graph.edges.some((e) => e.from === node.id)) {
          const next = l.graph.edges.filter((e) => e.from === node.id).map((e) => nodeLabel(project, l.graph.nodes.find((n) => n.id === e.to)!));
          throw new ToolInputError(`「${nodeLabel(project, node)}」往后还连着 ${candidates(next)};结局不能有后续,先 disconnect 这些连线。`);
        }
        push([{ op: "node-kind", node: node.id, old: node.kind, value }]);
        break;
      }
      case "connect": {
        const from = nodeOrThrow(project, l, edit.from);
        const to = nodeOrThrow(project, l, edit.to);
        const op = edgeAdd(project, l, from, to, edit.guard, edit.label);
        if (edit.position !== undefined) op.at = edit.position - 1;
        push([op]);
        break;
      }
      case "disconnect": {
        const from = nodeOrThrow(project, l, edit.from);
        const to = nodeOrThrow(project, l, edit.to);
        const edge = readEdge(l.graph, from.id, to.id);
        if (!edge) throw new ToolInputError(`「${nodeLabel(project, from)}」和「${nodeLabel(project, to)}」之间没有连线(或不止一条)。`);
        push([{ op: "edge-remove", edge, at: edgePosition(l.graph, from.id, to.id)! }]);
        break;
      }
      case "set_edge": {
        const from = nodeOrThrow(project, l, edit.from);
        const to = nodeOrThrow(project, l, edit.to);
        const edge = readEdge(l.graph, from.id, to.id);
        if (!edge) throw new ToolInputError(`「${nodeLabel(project, from)}」和「${nodeLabel(project, to)}」之间没有连线(或不止一条);要加用 connect。`);
        if (edit.guard === undefined && edit.label === undefined) throw new ToolInputError("set_edge 要给 guard 或 label。");
        if (edit.guard !== undefined) {
          const value = edit.guard ? conditionOrThrow(project, edit.guard) : undefined;
          push([{ op: "edge-set", from: from.id, to: to.id, field: "guard", ...(edge.guard ? { old: edge.guard } : {}), ...(value ? { value } : {}) }]);
        }
        if (edit.label !== undefined) {
          const now = readEdge(line().graph, from.id, to.id)!;
          const value = edit.label.trim() || undefined;
          if (value !== now.label) push([{ op: "edge-set", from: from.id, to: to.id, field: "label", ...(now.label ? { old: now.label } : {}), ...(value ? { value } : {}) }]);
        }
        break;
      }
      case "move_edge": {
        const from = nodeOrThrow(project, l, edit.from);
        const to = nodeOrThrow(project, l, edit.to);
        const at = edgePosition(l.graph, from.id, to.id);
        if (at === undefined) throw new ToolInputError(`「${nodeLabel(project, from)}」和「${nodeLabel(project, to)}」之间没有连线(或不止一条)。`);
        const count = l.graph.edges.filter((e) => e.from === from.id).length;
        const target = Math.min(edit.position, count) - 1;
        if (target !== at) push([{ op: "edge-move", from: from.id, to: to.id, at: target, oldAt: at }]);
        break;
      }
    }
  }
  checkGraph(b.work.project, line());
  return { drafts: b.drafts };
}

// ---------- shot_create ----------

export const ShotCreateInput = z.object({
  title: z.string().trim().min(1).max(100).describe("分镜标题"),
  intent: z.string().max(2000).optional().describe("导演意图:这一镜要达成什么"),
  summary: z.string().max(200).optional().describe("玩家看到的简介"),
  chapter: z.string().max(100).optional().describe("归到哪一章(章节 id 或章节名)"),
  beats: z.array(z.object({
    description: z.string().max(2000).describe("这一拍的情节描述"),
    lines: z.array(z.object({ speaker: z.string().min(1).max(100).describe("人物名或「旁白」"), text: z.string().min(1).max(2000) }).strict()).max(20).optional(),
  }).strict()).min(1).max(30).describe("各拍,按顺序"),
  storyline: z.string().max(100).optional().describe("顺手接进哪条剧情线(只有一条时可以不填);不接就不填 after"),
  after: z.string().max(100).optional().describe("接在哪一镜后面(分镜 id、标题或「开始」);不填 = 先不接进剧情线"),
  guard: ConditionInput.optional().describe("从 after 走到新分镜的条件"),
  label: Label.optional(),
  before: z.string().max(100).optional().describe("新分镜往后接哪一镜;不给 guard 且 after 和 before 原来直接相连时,新分镜插在两者之间"),
  ending: z.boolean().optional().describe("true = 新分镜是结局"),
}).strict();

export const shotCreateSpec: ToolSpec<z.infer<typeof ShotCreateInput>> = {
  name: "shot_create",
  label: "新建分镜",
  tier: "stage",
  description:
    "新建一个分镜并写好各拍的情节和台词;给了 after 就顺手接进剧情线(和 story_edit 的 add_node 一样,可带条件)。" +
    "选择卡、结局信息、进入时效果等建好后用 shot_edit 补(同一轮里改新分镜会并进「新建分镜」这一项)。" +
    "新分镜只进暂存区,用户确认后才建出来。",
  input: ShotCreateInput,
};

function shotCreatePlan(input: z.infer<typeof ShotCreateInput>, ctx: EditContext): EditPlan {
  const ids = idsOf(ctx);
  const b = draftBuilder(ctx);
  const project = ctx.work.project;
  const title = input.title.trim();
  if (project.shots.some((s) => (s.title ?? "").trim() === title)) throw new ToolInputError(`已经有叫「${title}」的分镜了,换个标题。`);
  if (input.ending && input.before) throw new ToolInputError("结局不能往后接,ending 和 before 不能一起给。");
  if (!input.after && (input.guard || input.label || input.before || input.ending)) throw new ToolInputError("guard、label、before、ending 是接进剧情线用的,要和 after 一起给。");
  const id = ids.id("shot");
  const raw = {
    id,
    title,
    intent: input.intent ?? "",
    ...(input.summary?.trim() ? { summary: input.summary.trim() } : {}),
    ...(input.chapter?.trim() ? { chapter: chapterOrThrow(project, input.chapter).id } : {}),
    beats: input.beats.map((beat) => ({
      id: ids.content("beat"),
      description: beat.description,
      dialogue: (beat.lines ?? []).map((l) => ({ id: ids.content("line"), speaker: speakerOrThrow(project, l.speaker), text: l.text })),
    })),
    choices: [],
    effects: [],
  };
  const parsed = Shot.safeParse(withContentIds(raw));
  if (!parsed.success) throw new ToolInputError(`新分镜的内容不对:${parsed.error.issues[0]?.message ?? "形状不对"}。`);
  const doc = { ...parsed.data, board: { nodes: [], beats: [] } };
  b.push({ res: "newshot", shot: id, ops: [{ op: "create", shot: id, doc: doc as unknown as Record<string, unknown> }] } as ChangeDraft);
  if (input.after) {
    const placed = storyEditPlan({
      ...(input.storyline ? { storyline: input.storyline } : {}),
      edits: [{ action: "add_node", shot: id, after: input.after, ...(input.guard ? { guard: input.guard } : {}), ...(input.label ? { label: input.label } : {}), ...(input.before ? { before: input.before } : {}), ...(input.ending ? { ending: true } : {}) }],
    }, { ...ctx, work: b.work });
    for (const d of placed.drafts) b.push(d);
  }
  return { drafts: b.drafts, note: `新分镜 id:${id}` };
}

export const STRUCTURE_TOOLS: EditTool[] = [
  { spec: storyEditSpec, plan: storyEditPlan } as EditTool,
  { spec: shotCreateSpec, plan: shotCreatePlan } as EditTool,
];
