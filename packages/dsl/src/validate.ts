/**
 * 跨引用校验(单体结构校验在 types.ts 的 zod schema;本文件管"跨块引用完整性")。
 * 纯函数:API 保存路径与编辑器共用——不合法的内容进不了库,编辑器保存前红色提示。
 */
import { displayVar, extractMentions } from "./types";
import type { Chapter, ChapterRoute, Condition, EntityCard, Graph, Project, Shot, Storyline, VariableDecl } from "./types";
import { activeRoute, routeHops, type RouteShot } from "./route";

export interface ValidationIssue {
  /** 出错位置:表名/节点 id/边 from→to 等人话 */
  at: string;
  message: string;
  /**
   * 只是还没写完(没有开头、没有结局),不是写错了:保存一律放行,草稿试玩只拦没有开头的,发布全拦(ADR-094)。
   */
  incomplete?: "start" | "ending";
}

const OPS_NUMERIC = new Set(["gt", "gte", "lt", "lte"]);

/** 变量作用域前缀:全局变量用 "$global"(EntityId 字符集不含 ".",复合键无碰撞) */
const GLOBAL_SCOPE = "$global";

/** 变量复合键:(entity ?? 全局, key) 联合唯一——声明/效果/条件引用统一经此寻址(ADR-028) */
export function varKeyOf(entity: string | undefined, key: string): string {
  return `${entity ?? GLOBAL_SCOPE}.${key}`;
}

/** 「去过某章」在引擎的变量表里的键(ADR-097);和 $global 一样,不会与实体变量撞 */
export function visitKeyOf(chapterId: string): string {
  return `$visited.${chapterId}`;
}

/** 求值类型兼容:守卫比较值与声明类型一致(add 效果仅 number) */
function typeOf(v: unknown): "number" | "boolean" | "string" | "unknown" {
  if (typeof v === "number") return "number";
  if (typeof v === "boolean") return "boolean";
  if (typeof v === "string") return "string";
  return "unknown";
}

/** 遍历条件树的叶子(带路径) */
export function walkCondition(cond: Condition, path: string, visit: (leaf: Condition, path: string) => void): void {
  if ("all" in cond && cond.all) {
    cond.all.forEach((c, i) => walkCondition(c, `${path}.all[${i}]`, visit));
  } else if ("any" in cond && cond.any) {
    cond.any.forEach((c, i) => walkCondition(c, `${path}.any[${i}]`, visit));
  } else if ("not" in cond && cond.not) {
    walkCondition(cond.not, `${path}.not`, visit);
  } else if (cond.var || cond.visited) {
    visit(cond, path);
  }
}

/** 条件里引用得到什么;chapterIds 不传 = 不查「去过某章」(保存图和路线时:章删掉了还存得下,到发布时再拦) */
interface CondRefs {
  vars: Map<string, VariableDecl>;
  chapterIds?: ReadonlySet<string>;
}

/** 检查一个条件引用的变量与章节 */
function checkCondition(cond: Condition, refs: CondRefs, issues: ValidationIssue[], at: string): void {
  walkCondition(cond, at, (leaf, path) => {
    if (leaf.var) checkVarRef(refs.vars, issues, leaf.var, leaf.value, leaf.op, path, leaf.entity);
    else if (leaf.visited && refs.chapterIds && !refs.chapterIds.has(leaf.visited)) issues.push({ at: path, message: `条件里要去过的章节 "${leaf.visited}" 不存在` });
  });
}

/** 检查一处 var 引用(存在性 + 类型匹配)——模块级:项目校验与图校验共用 */
function checkVarRef(
  vars: Map<string, VariableDecl>,
  issues: ValidationIssue[],
  varName: string,
  value: unknown,
  op: string | undefined,
  at: string,
  entity?: string,
): void {
  const decl = vars.get(varKeyOf(entity, varName));
  if (!decl) {
    issues.push({ at, message: `引用了未声明的变量 "${displayVar(entity, varName)}"` });
    return;
  }
  if (typeOf(value) !== decl.type) {
    issues.push({ at, message: `比较值类型(${typeOf(value)})与变量 "${displayVar(entity, varName)}" 声明(${decl.type})不符` });
  }
  if (op && OPS_NUMERIC.has(op) && decl.type !== "number") {
    issues.push({ at, message: `算子 ${op} 仅适用于 number 变量("${displayVar(entity, varName)}" 是 ${decl.type})` });
  }
}

/** 校验入口:返回问题列表(空数组 = 合法)。 */
export function validateProject(project: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const entityIds = new Set(project.codex.map((c) => c.id));
  const shotById = new Map(project.shots.map((s) => [s.id, s]));
  const chapterIds = new Set((project.chapters ?? []).map((c) => c.id));

  // ---------- 1. 变量声明自洽((entity ?? 全局, key) 联合唯一 + 实体引用存在) ----------
  const vars = new Map<string, VariableDecl>();
  for (const v of project.variables) {
    const vk = varKeyOf(v.entity, v.key);
    if (v.entity && !entityIds.has(v.entity)) {
      issues.push({ at: `variables.${vk}`, message: `实体变量归属的实体 "${v.entity}" 不在设定集中` });
    }
    if (vars.has(vk)) issues.push({ at: `variables.${vk}`, message: "变量重复声明" });
    vars.set(vk, v);
    if (typeOf(v.initial) !== v.type) {
      issues.push({ at: `variables.${vk}`, message: `initial 类型(${typeOf(v.initial)})与声明(${v.type})不符` });
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) {
      issues.push({ at: `variables.${vk}`, message: `min(${v.min}) > max(${v.max})` });
    }
    if (v.type !== "number" && (v.min !== undefined || v.max !== undefined)) {
      issues.push({ at: `variables.${vk}`, message: "min/max 仅适用于 number 变量" });
    }
  }

  /** 检查一组效果(set/add + 类型;实体变量经复合键寻址) */
  const checkEffects = (effects: Array<{ key: string; entity?: string; op: string; value: unknown }>, at: string): void => {
    for (const e of effects) {
      const decl = vars.get(varKeyOf(e.entity, e.key));
      if (!decl) {
        issues.push({ at, message: `效果引用了未声明的变量 "${displayVar(e.entity, e.key)}"` });
        continue;
      }
      if (e.op === "add" && decl.type !== "number") {
        issues.push({ at, message: `add 仅适用于 number 变量("${displayVar(e.entity, e.key)}" 是 ${decl.type})` });
      }
      if (typeOf(e.value) !== decl.type) {
        issues.push({ at, message: `效果值类型(${typeOf(e.value)})与变量 "${displayVar(e.entity, e.key)}" 声明(${decl.type})不符` });
      }
    }
  };

  // ---------- 2. 实体卡引用 ----------
  for (const card of project.codex) {
    for (const [i, slot] of card.visual.slots.entries()) {
      if (!slot.asset.assetId) {
        issues.push({ at: `codex.${card.id}.visual.slots[${i}]`, message: "槽位缺 assetId" });
      }
    }
    // 图鉴相关条目(ADR-063):须是设定集里的其他实体
    for (const ref of card.player?.related ?? []) {
      if (ref === card.id) issues.push({ at: `codex.${card.id}.player.related`, message: "相关条目不能是自己" });
      else if (!entityIds.has(ref)) issues.push({ at: `codex.${card.id}.player.related`, message: `相关条目 "${ref}" 不在设定集中` });
    }
  }

  // ---------- 3. 分镜引用(@ 引用存在 + 效果变量) ----------
  const entityNames = new Set<string>(project.codex.flatMap((c) => [c.id, c.name]));
  for (const shot of project.shots) {
    checkEffects(shot.effects, `shots.${shot.id}.effects`);
    const checkMentions = (text: string, at: string): void => {
      for (const token of extractMentions(text)) {
        if (!entityNames.has(token)) {
          issues.push({ at, message: `@"${token}" 不在设定集中(引用实体名或 slug)` });
        }
      }
    };
    shot.beats.forEach((beat, i) => {
      const at = `shots.${shot.id}.beats[${i}]`;
      checkMentions(beat.description, at);
      // 人名题卡(ADR-063 C6):须是设定集里的人物
      if (beat.card) {
        const ent = project.codex.find((e) => e.id === beat.card!.entity);
        if (!ent) issues.push({ at: `${at}.card`, message: `人名题卡的人物 "${beat.card.entity}" 不在设定集中` });
        else if (ent.type !== "character") issues.push({ at: `${at}.card`, message: `人名题卡只能用人物("${ent.name}" 是 ${ent.type})` });
      }
      beat.dialogue.forEach((line, j) => {
        checkMentions(line.speaker, `${at}.dialogue[${j}]`);
        checkMentions(line.text, `${at}.dialogue[${j}].text`);
      });
    });
    // 回响(ADR-063 C7):说话人须是设定集里的人物
    shot.echoes?.forEach((echo, i) => {
      const at = `shots.${shot.id}.echoes[${i}]`;
      const ent = project.codex.find((e) => e.id === echo.speaker);
      if (!ent) issues.push({ at, message: `回响的说话人 "${echo.speaker}" 不在设定集中` });
      else if (ent.type !== "character") issues.push({ at, message: `回响只能由人物来说("${ent.name}" 是 ${ent.type})` });
      checkMentions(echo.text, `${at}.text`);
    });
  }

  // ---------- 4. 剧情流与选角卡(ADR-028) ----------
  const storylineIds = new Set<string>();
  for (const s of project.storylines) {
    if (storylineIds.has(s.id)) issues.push({ at: `storylines.${s.id}`, message: "剧情流 id 重复" });
    storylineIds.add(s.id);
  }
  if (project.storylines.length === 0) {
    issues.push({ at: "storylines", message: "至少需要一条剧情流" });
  }
  if (project.storylines.length >= 2 && !project.selection) {
    issues.push({ at: "selection", message: "存在多条剧情流,必须配选角卡(指定角色↔剧情流绑定)" });
  }
  if (project.selection) {
    const bound = new Set<string>();
    for (const [i, c] of project.selection.candidates.entries()) {
      const at = `selection.candidates[${i}]`;
      const ent = project.codex.find((e) => e.id === c.character);
      if (!ent) issues.push({ at, message: `候选引用的实体 "${c.character}" 不在设定集中` });
      else if (ent.type !== "character") {
        issues.push({ at, message: `候选 "${c.character}" 不是人物实体(是 ${ent.type})` });
      }
      if (!storylineIds.has(c.storyline)) {
        issues.push({ at, message: `候选绑定的剧情流 "${c.storyline}" 不存在` });
      } else if (bound.has(c.storyline)) {
        issues.push({ at, message: `剧情流 "${c.storyline}" 被多个候选重复绑定` });
      } else {
        bound.add(c.storyline);
      }
    }
    // 配了选角卡后入口只有选角画面:未被绑定的线玩家永远进不去(孤儿线,ADR-039 硬拦)
    for (const s of project.storylines) {
      if (!bound.has(s.id)) {
        issues.push({ at: `storylines.${s.id}`, message: `剧情流 "${s.id}" 未被选角卡绑定——玩家无法进入(绑定主角或删除该线)` });
      }
    }
  }

  // ---------- 5. 每条剧情流各校验:图结构(存在性用项目全集)+ 线内选择卡(goto 限本线镜集合) ----------
  const allShotIds = new Set(shotById.keys());
  for (const line of project.storylines) {
    checkGraph(line.graph, { vars, chapterIds, shotIds: allShotIds, atPrefix: `storylines.${line.id}` }, issues);
    const lineShots = new Set(
      line.graph.nodes.filter((n) => n.kind === "shot" || n.kind === "ending").map((n) => n.shot),
    );
    for (const shotId of lineShots) {
      const shot = shotById.get(shotId);
      if (!shot) continue;
      issues.push(
        ...checkShotChoices(shot, { vars, chapterIds, shotIds: lineShots }).map((iss) => ({
          ...iss,
          at: `storylines.${line.id}.shots.${shot.id}.${iss.at}`,
        })),
      );
    }
  }

  // ---------- 6. 结局信息(ADR-063):关键选择所在分镜须在结局所在的某条剧情流里从开始可达 ----------
  for (const shot of project.shots) {
    const hintShot = shot.ending?.hintShot;
    if (!hintShot) continue;
    const at = `shots.${shot.id}.ending.hintShot`;
    if (hintShot === shot.id) {
      issues.push({ at, message: "关键选择所在分镜不能是结局自己" });
      continue;
    }
    if (!shotById.has(hintShot)) {
      issues.push({ at, message: `关键选择所在分镜 "${hintShot}" 不存在` });
      continue;
    }
    const lines = project.storylines.filter((l) => l.graph.nodes.some((n) => n.kind === "ending" && n.shot === shot.id));
    if (lines.length > 0 && !lines.some((l) => reachableShots(l.graph, lineGotos(l, shotById)).has(hintShot))) {
      issues.push({ at, message: `关键选择所在分镜 "${hintShot}" 在结局所在的剧情流里从开始走不到` });
    }
  }

  // ---------- 7. 章节(ADR-064 D5、D6):章节自身 + 分镜归章引用(覆盖检查只在发布时做,见 chapterCoverageIssues) ----------
  issues.push(...checkChapters(project.chapters ?? [], { codex: project.codex, vars, entityNames }));
  for (const shot of project.shots) {
    if (shot.chapter && !chapterIds.has(shot.chapter)) {
      issues.push({ at: `shots.${shot.id}.chapter`, message: `所属章节 "${shot.chapter}" 不存在` });
    }
  }

  // ---------- 8. 章节路线(ADR-097):开启条件引用的变量(关着的路线不查;走不走得通见 routeProblems 与引擎的路线检查) ----------
  for (const line of project.storylines) {
    const route = activeRoute(line.route);
    if (route) issues.push(...checkRouteConditions(route, { vars, chapterIds }, `storylines.${line.id}.route`));
  }

  return issues;
}

function checkRouteConditions(route: ChapterRoute, refs: CondRefs, at: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const s of route.stops) {
    if (s.condition) checkCondition(s.condition, refs, issues, `${at}.stops.${s.chapter}`);
  }
  return issues;
}

/** 保存章节路线时查的:开启条件引用的变量须已声明且类型相符(断头的连线、已删的章由 cleanRoute 去掉);给了 chapterIds 时连「去过某章」的章在不在一起查 */
export function validateRoute(route: ChapterRoute, variables: VariableDecl[], chapterIds?: ReadonlySet<string>): ValidationIssue[] {
  return checkRouteConditions(route, { vars: new Map(variables.map((v) => [varKeyOf(v.entity, v.key), v])), ...(chapterIds ? { chapterIds } : {}) }, "route");
}

/** 一个条件里引用的变量都已声明、比较值与算子和声明的类型相符(AI 起草的评语条件用,ADR-064 E3) */
export function validateCondition(cond: Condition, variables: VariableDecl[], at = "condition", chapterIds?: ReadonlySet<string>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  checkCondition(cond, { vars: new Map(variables.map((v) => [varKeyOf(v.entity, v.key), v])), ...(chapterIds ? { chapterIds } : {}) }, issues, at);
  return issues;
}

/**
 * 章节自身的校验(ADR-064):id 不重复;评语说话人须是人物;评语条件引用的变量须已声明且类型相符;
 * 完成事件与评语里的 @ 引用须在设定集里。保存章节(修改作品接口)与 validateProject 共用。
 */
export function validateChapters(
  chapters: Chapter[],
  ctx: { codex: EntityCard[]; variables: VariableDecl[] },
): ValidationIssue[] {
  const vars = new Map(ctx.variables.map((v) => [varKeyOf(v.entity, v.key), v]));
  const entityNames = new Set<string>(ctx.codex.flatMap((c) => [c.id, c.name]));
  return checkChapters(chapters, { codex: ctx.codex, vars, entityNames });
}

function checkChapters(
  chapters: Chapter[],
  ctx: { codex: EntityCard[]; vars: Map<string, VariableDecl>; entityNames: Set<string> },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const chapterIds = new Set(chapters.map((c) => c.id));
  const checkMentions = (text: string, at: string): void => {
    for (const token of extractMentions(text)) {
      if (!ctx.entityNames.has(token)) issues.push({ at, message: `@"${token}" 不在设定集中(引用实体名或 slug)` });
    }
  };
  const seen = new Set<string>();
  for (const ch of chapters) {
    const at = `chapters.${ch.id}`;
    if (seen.has(ch.id)) issues.push({ at, message: "章节 id 重复" });
    seen.add(ch.id);
    if (!ch.recap) continue;
    checkMentions(ch.recap.event, `${at}.recap.event`);
    ch.recap.quotes.forEach((q, i) => {
      const qat = `${at}.recap.quotes[${i}]`;
      const ent = ctx.codex.find((e) => e.id === q.speaker);
      if (!ent) issues.push({ at: qat, message: `评语的说话人 "${q.speaker}" 不在设定集中` });
      else if (ent.type !== "character") issues.push({ at: qat, message: `评语只能由人物来说("${ent.name}" 是 ${ent.type})` });
      checkMentions(q.text, `${qat}.text`);
      if (q.condition) checkCondition(q.condition, { vars: ctx.vars, chapterIds }, issues, `${qat}.condition`);
    });
  }
  return issues;
}

/** 选择卡选项跳转目标(结构可达性用;不求条件) */
function gotosIn(shot: RouteShot | undefined): string[] {
  return (shot?.choices ?? []).flatMap((c) => c.options.flatMap((o) => (o.goto ? [o.goto] : [])));
}

/** 一条线上从一幕能接着去哪几幕(图边之外的):选项跳转,加上章节路线从本章结束处接到的下几章开头 */
export function lineGotos(line: Pick<Storyline, "graph" | "route">, shotById: ReadonlyMap<string, RouteShot>): (shotId: string) => string[] {
  const hops = routeHops(line.graph, activeRoute(line.route), (id) => shotById.get(id));
  return (id) => [...gotosIn(shotById.get(id)), ...(hops.get(id) ?? [])];
}

/**
 * 章节覆盖(ADR-064 D6):有章节的作品,每条剧情线从开始走得到的分镜都要归章。
 * 发布时是硬错误(拦发布);草稿和试玩只作提示(创作端列出来、可跳转),所以不放进 validateProject。
 * 没有章节的作品恒为空。
 */
export function chapterCoverageIssues(project: Project): ValidationIssue[] {
  if (!project.chapters?.length) return [];
  const shotById = new Map(project.shots.map((s) => [s.id, s]));
  const issues: ValidationIssue[] = [];
  const reported = new Set<string>();
  for (const line of project.storylines) {
    for (const shotId of reachableShots(line.graph, lineGotos(line, shotById))) {
      const shot = shotById.get(shotId);
      if (!shot || shot.chapter || reported.has(shotId)) continue;
      reported.add(shotId);
      issues.push({ at: `shots.${shotId}.chapter`, message: `分镜「${shot.title || shotId}」还没分章(有章节的作品,玩家走得到的分镜都要归章)` });
    }
  }
  return issues;
}

/**
 * 章节软警告(ADR-064 D6;不拦保存与发布):沿连线或选项跳转走向更靠前的章(倒叙)。
 * 倒叙回去不会再出那一章的结算,提醒创作者确认是有意为之。打开了章节路线的线不看:先后由玩家定,没有「更靠前」。
 */
export function chapterWarnings(project: Project): ValidationIssue[] {
  const chapters = project.chapters ?? [];
  if (chapters.length === 0) return [];
  const order = new Map(chapters.map((c, i) => [c.id, i]));
  const shotById = new Map(project.shots.map((s) => [s.id, s]));
  const indexOf = (shotId: string): number | undefined => {
    const ch = shotById.get(shotId)?.chapter;
    return ch === undefined ? undefined : order.get(ch);
  };
  const label = (i: number) => `第 ${i + 1} 章「${chapters[i]!.title}」`;
  const warnings: ValidationIssue[] = [];
  const seen = new Set<string>();
  const check = (from: string, to: string, at: string): void => {
    const a = indexOf(from);
    const b = indexOf(to);
    if (a === undefined || b === undefined || b >= a) return;
    const key = `${from}→${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ at, message: `从${label(a)}连回${label(b)}(倒叙)——回去后不会再出那一章的结算,确认是有意为之` });
  };
  for (const line of project.storylines) {
    if (activeRoute(line.route)) continue;
    const shotOfNode = new Map(line.graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.id, n.shot] as const])));
    for (const e of line.graph.edges) {
      const from = shotOfNode.get(e.from);
      const to = shotOfNode.get(e.to);
      if (from && to) check(from, to, `storylines.${line.id}.edges(${e.from}→${e.to})`);
    }
    for (const shotId of new Set(shotOfNode.values())) {
      for (const goto of gotosIn(shotById.get(shotId))) check(shotId, goto, `shots.${shotId}.choices`);
    }
  }
  return warnings;
}

/**
 * 一条剧情流里从开始可达的分镜:沿图边,以及 gotosOf 给出的选项跳转(跳到本图引用该分镜的节点)。
 * 不求守卫与选项条件,只看结构(创作端下拉与结局信息校验共用)
 */
export function reachableShots(graph: Graph, gotosOf: (shotId: string) => Iterable<string>): Set<string> {
  const nodeOfShot = new Map<string, string>();
  for (const n of graph.nodes) if (n.kind !== "start") nodeOfShot.set(n.shot, n.id);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const start = graph.nodes.find((n) => n.kind === "start");
  const seen = new Set<string>();
  const shots = new Set<string>();
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (!node) continue;
    const next = graph.edges.filter((e) => e.from === id).map((e) => e.to);
    if (node.kind !== "start") {
      shots.add(node.shot);
      for (const goto of gotosOf(node.shot)) if (nodeOfShot.has(goto)) next.push(nodeOfShot.get(goto)!);
    }
    queue.push(...next);
  }
  return shots;
}

/**
 * 一条剧情线里分镜的先后:从「开始」沿连线(和 gotosOf 给出的选项跳转)广度优先,结局排在分镜后面,走不到的放最后。
 */
export function lineShotOrder(graph: Graph, gotosOf: (shotId: string) => Iterable<string> = () => []): string[] {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const nodeOfShot = new Map(graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.shot, n.id] as const])));
  const start = graph.nodes.find((n) => n.kind === "start");
  const order = start ? [start.id] : [];
  const seen = new Set(order);
  const visit = (id: string | undefined) => {
    if (id === undefined || seen.has(id)) return;
    seen.add(id);
    order.push(id);
  };
  for (let i = 0; i < order.length; i++) {
    for (const e of graph.edges) if (e.from === order[i]) visit(e.to);
    const node = byId.get(order[i]!);
    if (node?.kind === "shot") for (const goto of gotosOf(node.shot)) visit(nodeOfShot.get(goto));
  }
  const reached = order.flatMap((id) => byId.get(id) ?? []);
  const loose = graph.nodes.filter((n) => !seen.has(n.id));
  const kinds = [reached, loose].flatMap((nodes) => [nodes.filter((n) => n.kind === "shot"), nodes.filter((n) => n.kind === "ending")]).flat();
  return [...new Set(kinds.map((n) => n.shot))];
}

/** 全作品分镜的先后:各条线依次按 lineShotOrder,同一个分镜只算第一次;不在任何线上的按传入顺序放最后 */
export function storyShotOrder(graphs: readonly Graph[], shotIds: readonly string[], gotosOf?: (shotId: string) => Iterable<string>): string[] {
  const known = new Set(shotIds);
  return [...new Set([...graphs.flatMap((g) => lineShotOrder(g, gotosOf)).filter((id) => known.has(id)), ...shotIds])];
}

/** 玩家从哪里走到这一镜:故事开头、顺着连线接在哪几镜后面、在哪一镜选了什么跳过来;ending = 这一镜是结局 */
export interface ShotLead {
  start: boolean;
  ending: boolean;
  after: string[];
  choices: Array<{ from: string; label: string }>;
}

/** 各镜从哪里走来(「画面与视频」每一组的标题用);没有接进任何剧情线的镜不在结果里 */
export function shotLeads(graphs: readonly Graph[], optionsOf: (shotId: string) => Iterable<{ label: string; goto?: string }>): Map<string, ShotLead> {
  const out = new Map<string, ShotLead>();
  for (const graph of graphs) {
    const shotOf = new Map(graph.nodes.flatMap((n) => (n.kind === "start" ? [] : [[n.id, n.shot] as const])));
    const starts = new Set(graph.nodes.filter((n) => n.kind === "start").map((n) => n.id));
    for (const n of graph.nodes) {
      if (n.kind === "start") continue;
      const lead = out.get(n.shot) ?? { start: false, ending: false, after: [], choices: [] };
      if (n.kind === "ending") lead.ending = true;
      out.set(n.shot, lead);
    }
    for (const e of graph.edges) {
      const lead = out.get(shotOf.get(e.to) ?? "");
      if (!lead) continue;
      const from = shotOf.get(e.from);
      if (starts.has(e.from)) lead.start = true;
      else if (from && !lead.after.includes(from)) lead.after.push(from);
    }
    for (const n of graph.nodes) {
      if (n.kind !== "shot") continue;
      for (const o of optionsOf(n.shot)) {
        const lead = o.goto ? out.get(o.goto) : undefined;
        if (lead && !lead.choices.some((c) => c.from === n.shot && c.label === o.label)) lead.choices.push({ from: n.shot, label: o.label });
      }
    }
  }
  return out;
}

/** 分支图结构校验:start 唯一/ending 至少一/shot 引用存在且每图内唯一/ending 无出边/边端点存在/自环/守卫变量引用/兜底边顺序。
 *  shotIds = 本图可达的分镜集(每线各自调用;跨线共享分镜=镜象,合法) */
function checkGraph(
  graph: Graph,
  ctx: CondRefs & { shotIds: Set<string>; atPrefix?: string },
  issues: ValidationIssue[],
): void {
  const { shotIds } = ctx;
  const atPrefix = ctx.atPrefix ?? "graph";
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const starts = graph.nodes.filter((n) => n.kind === "start");
  if (starts.length !== 1) {
    issues.push({ at: atPrefix, message: `必须有且仅有一个 start 节点(当前 ${starts.length} 个)`, ...(starts.length === 0 ? { incomplete: "start" as const } : {}) });
  }
  if (graph.nodes.length > 0 && !graph.nodes.some((n) => n.kind === "ending")) {
    issues.push({ at: atPrefix, message: "至少需要一个 ending 节点", incomplete: "ending" });
  }
  // shot/ending 节点都引用分镜:存在性 + 唯一性(一个分镜在本图内只挂一个节点;跨图共享=镜象)
  const refBy = new Map<string, string>();
  for (const n of graph.nodes) {
    if (n.kind !== "shot" && n.kind !== "ending") continue;
    if (!shotIds.has(n.shot)) {
      issues.push({ at: `${atPrefix}.${n.id}`, message: `${n.kind === "ending" ? "结局" : "shot"}节点引用的分镜 "${n.shot}" 不存在` });
      continue;
    }
    const other = refBy.get(n.shot);
    if (other) {
      issues.push({ at: `${atPrefix}.${n.id}`, message: `分镜 "${n.shot}" 已被节点 ${other} 引用(一个分镜在本图内只能挂一个节点)` });
    } else {
      refBy.set(n.shot, n.id);
    }
  }
  const endingIds = new Set(graph.nodes.filter((n) => n.kind === "ending").map((n) => n.id));
  for (const [i, e] of graph.edges.entries()) {
    const at = `${atPrefix}.edges[${i}](${e.from}→${e.to})`;
    if (!nodeIds.has(e.from)) issues.push({ at, message: `from 节点 "${e.from}" 不存在` });
    if (!nodeIds.has(e.to)) issues.push({ at, message: `to 节点 "${e.to}" 不存在` });
    if (e.from === e.to) issues.push({ at, message: "自环边" });
    if (endingIds.has(e.from)) issues.push({ at, message: "结局节点不能有出边(结局没有后续)" });
    if (e.guard) checkCondition(e.guard, ctx, issues, `${at}.guard`);
  }
  // 求值按序(首个满足者通行),恒真兜底边之后不得再出现守卫边——否则该守卫永不命中
  const firstUnguarded = new Map<string, number>();
  for (const [i, e] of graph.edges.entries()) {
    if (!e.guard && !firstUnguarded.has(e.from)) firstUnguarded.set(e.from, i);
  }
  for (const [i, e] of graph.edges.entries()) {
    const fu = firstUnguarded.get(e.from);
    if (e.guard && fu !== undefined && i > fu) {
      issues.push({
        at: `${atPrefix}.edges[${i}](${e.from}→${e.to})`,
        message: "守卫边排在了同源兜底边(无守卫)之后——求值按序,该守卫永不命中;请把兜底边移到末尾",
      });
    }
  }
}

/** 仅图结构校验(画布保存路径:一条剧情流的 graph + 变量声明集 + 本线分镜 id 集;空数组 = 合法)。
 *  带 incomplete 的是还没写完,存得进去;拦保存的用 graphSaveIssues */
export function validateGraph(
  graph: Graph,
  ctx: { variables: VariableDecl[]; shotIds: Set<string>; chapterIds?: ReadonlySet<string> },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const vars = new Map(ctx.variables.map((v) => [varKeyOf(v.entity, v.key), v]));
  checkGraph(graph, { vars, shotIds: ctx.shotIds, ...(ctx.chapterIds ? { chapterIds: ctx.chapterIds } : {}) }, issues);
  return issues;
}

/** 新剧情线的起步图:只有「开始」。新建的作品和新加的剧情线都从它起(ADR-094) */
export function blankGraph(): Graph {
  return { nodes: [{ id: "start", kind: "start" }], edges: [] };
}

/** 拦保存的图结构问题:还没写完(没有开头或结局)不算,写到一半也要存得下 */
export function graphSaveIssues(
  graph: Graph,
  ctx: { variables: VariableDecl[]; shotIds: Set<string>; chapterIds?: ReadonlySet<string> },
): ValidationIssue[] {
  return validateGraph(graph, ctx).filter((i) => !i.incomplete);
}

/**
 * 选择卡跨引用校验(ADR-023;不拦保存,试玩与发布时拦):
 * 锚点 beat 存在、一拍至多一卡、goto 目标分镜存在、选项与进镜 effects 变量存在且类型匹配。
 * 分镜页的问题清单(canvas-model shotIssues)与项目级 validateProject 共用;
 * shotIds 应传本线镜集合(goto 只能跳本线可达的分镜)。
 */
export function validateShotChoices(
  shot: Shot,
  ctx: { variables: VariableDecl[]; shotIds: Set<string>; chapterIds?: ReadonlySet<string> },
): ValidationIssue[] {
  const vars = new Map(ctx.variables.map((v) => [varKeyOf(v.entity, v.key), v]));
  return checkShotChoices(shot, { vars, shotIds: ctx.shotIds, chapterIds: ctx.chapterIds });
}

function checkShotChoices(
  shot: Shot,
  ctx: CondRefs & { shotIds: Set<string> },
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const checkEffectList = (effects: Shot["effects"], at: string): void => {
    for (const e of effects) {
      const decl = ctx.vars.get(varKeyOf(e.entity, e.key));
      if (!decl) {
        issues.push({ at, message: `效果引用了未声明的变量 "${displayVar(e.entity, e.key)}"` });
        continue;
      }
      if (e.op === "add" && decl.type !== "number") {
        issues.push({ at, message: `add 仅适用于 number 变量("${displayVar(e.entity, e.key)}" 是 ${decl.type})` });
      } else if (typeOf(e.value) !== decl.type) {
        issues.push({ at, message: `效果值类型(${typeOf(e.value)})与变量 "${displayVar(e.entity, e.key)}" 声明(${decl.type})不符` });
      }
    }
  };
  checkEffectList(shot.effects ?? [], "effects");
  const beatIds = new Set(shot.beats.map((b) => b.id).filter(Boolean) as string[]);
  const anchorOwner = new Map<string, string>(); // beatId → choiceId
  for (const [ci, card] of (shot.choices ?? []).entries()) {
    const at = `choices[${ci}]`;
    if (!beatIds.has(card.anchorBeat)) {
      issues.push({ at, message: `选择卡锚定的拍 "${card.anchorBeat}" 不存在(拍被删时须先删选择卡)` });
    } else {
      const other = anchorOwner.get(card.anchorBeat);
      if (other) issues.push({ at, message: `该拍已被选择卡 ${other} 挂载(一拍至多一张选择卡)` });
      else anchorOwner.set(card.anchorBeat, card.id);
    }
    // 待机画面(ADR-063 C8):引用的拍须在本幕
    for (const [k, clip] of (card.idle?.clips ?? []).entries()) {
      if ("beat" in clip.src && !beatIds.has(clip.src.beat)) {
        issues.push({ at: `${at}.idle.clips[${k}]`, message: `待机片段引用的拍 "${clip.src.beat}" 不在本幕` });
      }
    }
    for (const [oi, opt] of card.options.entries()) {
      const oat = `${at}.options[${oi}]`;
      if (opt.goto && !ctx.shotIds.has(opt.goto)) {
        issues.push({ at: oat, message: `跳转目标分镜 "${opt.goto}" 不存在(或不在本剧情流中)` });
      }
      checkEffectList(opt.effects, oat);
      if (opt.condition) checkCondition(opt.condition, ctx, issues, `${oat}.condition`);
    }
    // 离开的路(ADR-057、ADR-063 C5):问询选项问完就不再显示,所以要留一个不是问询、也不设出现条件的选项,
    // 否则问完或条件都不满足时玩家卡死
    const exits = card.options.filter((o) => !o.revisit);
    if (card.options.length > 0 && exits.length === 0) {
      issues.push({ at, message: "每张选择卡至少要有一个不是问询的选项(问完以后玩家要能离开)" });
    } else if (exits.length > 0 && exits.every((o) => o.condition)) {
      issues.push({
        at,
        message: exits.length < card.options.length
          ? "每张选择卡至少要有一个不设出现条件、也不是问询的选项(否则问完且条件都不满足时玩家无路可走)"
          : "每张选择卡至少要有一个不设出现条件的选项(否则条件都不满足时玩家无路可走)",
      });
    }
  }
  return issues;
}

/** 选择卡软警告(画布黄色提示,不拦保存):同卡选项 goto 重复、goto 自环、问询选项跳到结局 */
export function choiceWarnings(shot: Shot, endingShots?: ReadonlySet<string>): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  for (const [ci, card] of (shot.choices ?? []).entries()) {
    const byGoto = new Map<string, number>();
    for (const [oi, opt] of card.options.entries()) {
      if (!opt.goto) continue;
      if (opt.revisit && endingShots?.has(opt.goto)) {
        warnings.push({ at: `choices[${ci}].options[${oi}]`, message: "问询选项跳到了结局分镜——选了就结束,不会回到这张卡" });
      }
      if (opt.goto === shot.id) {
        warnings.push({ at: `choices[${ci}].options[${oi}]`, message: "跳转目标是自己所在分镜(自环)——确认是否有意循环" });
      }
      const prev = byGoto.get(opt.goto);
      if (prev !== undefined) {
        warnings.push({
          at: `choices[${ci}].options[${oi}]`,
          message: `与选项 ${prev + 1} 跳转目标相同(若效果也不同则合法)`,
        });
      } else {
        byGoto.set(opt.goto, oi);
      }
    }
  }
  return warnings;
}

/** 同源边排序修正:守卫边在前、无守卫(兜底)边在后(稳定排序;求值按序语义)。
 *  编辑器增改守卫后调用,保证通过 validateGraph;server 保存路径同样兜底。 */
export function ensureEdgeOrder<T extends { from: string; guard?: unknown }>(edges: T[]): T[] {
  // 升序:有守卫 → !guard=false → 0(在前);无守卫 → 1(殿后)
  return [...edges].sort((a, b) => Number(!a.guard) - Number(!b.guard));
}

/** 仅校验变量声明集(重名/initial 类型/min-max/实体引用;项目级保存 variables 时用,不检查图/分镜)。
 *  entityIds 传入时校验实体变量归属存在(server 保存路径应传 codex id 集)。 */
export function validateVariables(
  variables: VariableDecl[],
  entityIds?: Set<string>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  for (const v of variables) {
    const vk = varKeyOf(v.entity, v.key);
    if (v.entity && entityIds && !entityIds.has(v.entity)) {
      issues.push({ at: `variables.${vk}`, message: `实体变量归属的实体 "${v.entity}" 不在设定集中` });
    }
    if (seen.has(vk)) issues.push({ at: `variables.${vk}`, message: "变量重复声明" });
    seen.add(vk);
    if (typeOf(v.initial) !== v.type) {
      issues.push({ at: `variables.${vk}`, message: `initial 类型(${typeOf(v.initial)})与声明(${v.type})不符` });
    }
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) {
      issues.push({ at: `variables.${vk}`, message: `min(${v.min}) > max(${v.max})` });
    }
    if (v.type !== "number" && (v.min !== undefined || v.max !== undefined)) {
      issues.push({ at: `variables.${vk}`, message: "min/max 仅适用于 number 变量" });
    }
  }
  return issues;
}

/** 收集守卫条件树里出现的变量(叶子级、按出现次数;实体变量带 实体. 前缀;变量引用计数用) */
export function collectConditionVars(cond: Condition): string[] {
  const names: string[] = [];
  walkCondition(cond, "guard", (leaf) => {
    if (leaf.var) names.push(displayVar(leaf.entity, leaf.var));
  });
  return names;
}

/** 项目级软警告(ADR-028;不拦保存,编辑器黄色提示):镜象镜含 choices/effects 的 POV 提醒。
 *  (不可达剧情流原在此处,ADR-039 起升级为 validateProject 硬 issue——孤儿线直接拦发布/试玩) */
export function projectWarnings(project: Project): ValidationIssue[] {
  const warnings: ValidationIssue[] = [];
  // 图鉴别称(ADR-063):与别的实体的名称或别称相同时,字幕高亮只认先出现的那个
  const owner = new Map<string, string>();
  for (const c of project.codex) owner.set(c.name, c.id);
  for (const c of project.codex) {
    for (const alias of c.player?.aliases ?? []) {
      const other = owner.get(alias);
      if (other && other !== c.id) warnings.push({ at: `codex.${c.id}.player.aliases`, message: `别称「${alias}」和实体「${project.codex.find((e) => e.id === other)?.name ?? other}」重名,字幕里只会算作先出现的那个` });
      else owner.set(alias, c.id);
    }
  }
  // 镜象检测:同一分镜被 ≥2 条剧情流引用
  const linesByShot = new Map<string, string[]>();
  for (const s of project.storylines) {
    for (const n of s.graph.nodes) {
      if (n.kind === "shot" || n.kind === "ending") {
        const arr = linesByShot.get(n.shot) ?? [];
        arr.push(s.id);
        linesByShot.set(n.shot, arr);
      }
    }
  }
  for (const [shotId, lines] of linesByShot) {
    if (lines.length < 2) continue;
    const shot = project.shots.find((sh) => sh.id === shotId);
    if (shot && ((shot.choices?.length ?? 0) > 0 || (shot.effects?.length ?? 0) > 0)) {
      warnings.push({
        at: `shots.${shotId}`,
        message: `该镜被 ${lines.length} 条剧情流共享(镜象)且含 choices/effects——镜象要求完全 POV 无关,否则拆成各线兄弟镜`,
      });
    }
  }
  return warnings;
}
