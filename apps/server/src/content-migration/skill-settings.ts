/**
 * 计费改造第二期的内容迁移步骤(ADR-083):技能的后台配置从 c_llm_routes(默认模型 + 参数)和 c_llm_skills(提示词覆盖)
 * 搬进 c_ai_skill_settings / c_ai_skill_models,然后删掉两张旧表。在「2026-12-billing-layers」里,紧跟第一期的模型步骤运行。
 *
 *  - 技能清单以代码为准(@actiwave/db/skills):清单外的路由和覆盖不搬(比如早就不用的 image.entity),写进说明。
 *  - 模型顺序:原来的默认模型排第一;有创作端选择器的技能(生成视频、AI 图片节点、写提示词)再按模型排序接上
 *    所有开放给创作者的同模态模型,创作者原来能选的模型一个不少。默认模型 = 原来的默认模型(下线了就取顺序里第一个没下线的)。
 *  - 参数:技能覆盖优先于路由(和以前的优先级一样),等于代码默认的存空。
 *  - 提示词:拆分前的整段 system 覆盖(ADR-032 之前的老格式)转成「背景设定」,产物描述和正反例清空(和老格式生效时一样);
 *    等于当前或历史代码默认的当作没改过。
 *  - 启动时复制路由的 SQL 删掉了:新技能没配时就是「没配模型」,后台在技能页配。
 */
import { SKILL_CATALOG, skillOf, type SkillCatalogEntry } from "@actiwave/db/skills";
import { imageCapabilitiesOf, videoCapabilitiesOf } from "@actiwave/generation";
import { supportsChat } from "@actiwave/llm";
import { SKILLS } from "../modules/llm/skills";
import { tableExists, type MovedModel } from "./ai-models";
import type { MigrationTx, StepReport } from "./storyboard-rework";

/** 拆分前(ADR-032 之前)物化/默认过的整段 system_prompt 集合,仅迁移比对用,勿改:
 *  等于这些值的行当作没改过(回落三段代码默认),真改过的转成「背景设定」。
 *  除拆分前的 videoprompt 整段与空串外,还含 profile.expand 拆三键时物化的三个旧默认整段(语义=新三段拼装)。 */
const LEGACY_FLAT_SYSTEM_PROMPTS: readonly string[] = [
  "",
  "你是互动影游的编剧助手。帮作者扩写人物卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,聚焦人物本身的性格与外观要点,不写剧情,不使用 markdown。",
  "你是互动影游的编剧助手。帮作者扩写场景卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,只写环境与氛围(空间、光线、天气、时代与生活痕迹),不要出现人物或人物动作——人物属于角色卡,且本场景的定场图生成要求画面无人物,不写剧情,不使用 markdown。",
  "你是互动影游的编剧助手。帮作者扩写物品卡的简介:贴合作品的世界观与画风,保持中文,80~150 字,聚焦物品本体(形态、材质、用途与来历暗示),不要展开人物,不写剧情,不使用 markdown。",
  [
    "你是互动影游的视频生成 prompt 工程师。把结构化分镜信息改写为两个 prompt,只输出 JSON 对象:{\"shotPrompt\": string, \"motionPrompt\": string},不要 markdown 围栏。",
    "",
    "【shotPrompt=分镜提示词】一段连贯的中文画面定格描述:出场主体的外形/服装/状态、场景与关键道具、构图与视角、氛围光影;结尾附「[视觉风格:…]」一段带出画风;不用列表,不分段标签。",
    "",
    "【motionPrompt=视频运动提示词】结构化时间轴文档,依次包含以下小节:",
    "出场角色:每个角色的外形要点(来自实体摘要;禁止编造摘要之外的外形数值或设定)。",
    "背景场景:场景与关键道具的空间关系。",
    "参考图使用规则(固定样板,逐字保留):",
    "角色参考图:只参考此图中的角色形象;不参考角度、构图、姿势、表情;若此参考图是角色多视图,则必须确保角色不能重复出现(除非明确要求角色分身)。",
    "场景参考图:只参考此图中的场景位置、大小、形状、结构关系;不参考角度、构图、多角色站位;氛围、色调、光影、元素风格等根据剧情内容来酌情参考。",
    "道具参考图:只参考此图中的道具大小、形状、结构;不参考角度、构图、位置;具有正反面或多角度差异的道具需符合正反面逻辑。",
    "前一拍:上一拍画面摘要(保持动作、站位、光线的连续性;首拍则概述本镜开场状态)。",
    "分段描述:按总时长拆 1~3 个时间段(如「0-2 秒:」),每段含:画面 / 禁止(面部畸变、无关人物、色调漂移、物理不合理等) / 约束(必须保持的连贯性,肯定式) / 站位与朝向 / 运镜 / 音效。",
    "输出约束:编号列出跨段一致性要求(角色面部发型服装连贯、道具物理尺寸一致、光线方向随时间合理推进、运镜速度符合情绪等)。",
    "结尾附「[视觉风格:…]」。",
    "",
    "措辞纪律:以肯定式描述为主(「禁止」小节除外);不添加分镜信息之外的新事实;实体摘要里没有的外形细节不要臆造;对白原样保留不改写。",
  ].join("\n"),
];

/** userTemplate 的历史代码默认(imageset 第一轮措辞修正所替换),仅迁移比对用,勿改:
 *  物化时代落库的行会盖住代码新默认,等于当前或历史默认的当作没改过。 */
const LEGACY_FLAT_USER_TEMPLATES: readonly string[] = [
  // 2026-11-25 前的人物图组默认(「立绘」措辞诱发设定稿,P-90)
  "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。背景必须是纯白色,不得出现任何街景、室内、自然环境、天气或环境光影;画面中只有这一个人物(随身配饰与持物可保留)。{{stylePrompt}} 仅约束人物造型与画风的色调质感,不得据此渲染任何背景环境。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏角色立绘素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,只画人物本身。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏场景概念图:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯画面,无人物。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
  "游戏美术素材:{{name}}。{{visualPrompt}} {{profile}}。{{compositionHint}}。{{stylePrompt}},纯白色背景,轻微投影。画面中绝对不能出现任何文字、字母、数字、水印、签名、边框。",
];

/** 一个模型能不能用于这个模态的技能(能力表认识) */
function known(m: MovedModel, modality: string): boolean {
  if (m.modality !== modality) return false;
  switch (modality) {
    case "chat": return supportsChat(m.protocol);
    case "video": return videoCapabilitiesOf(m.protocol, m.upstream) != null;
    case "image": return imageCapabilitiesOf(m.protocol, m.upstream) != null;
    case "audio": return m.protocol === "minimax" || m.protocol === "mock";
    default: return false;
  }
}
const offline = (m: MovedModel) => m.scope === "offline" || !m.channelEnabled;

/** 一个技能搬过去的样子 */
export interface SkillSettingsPlan {
  skill: string;
  models: string[];
  defaultModel: string | null;
  maxTokens: number | null;
  temperature: number | null;
  prompt: { system_background: string | null; system_output: string | null; system_forbidden: string | null; json_field_descs: Record<string, string> | null;
    example_pos: string | null; example_neg: string | null; user_template: string | null; format: string | null };
}

type Row = Record<string, unknown>;
const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const int = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);

/**
 * 一个技能的新配置(纯函数,试转和测试共用)。route 是旧路由一行(model_key 已换成标识),override 是 c_llm_skills 一行。
 * models 是全部模型(按后台排序)。
 */
export function planSkillSettings(entry: SkillCatalogEntry, route: { modelKey: string | null; maxTokens: number | null; temperature: number | null } | null,
  override: Row | null, models: MovedModel[], notes: string[]): SkillSettingsPlan | null {
  const def = SKILLS[entry.key];
  const byKey = new Map(models.map((m) => [m.key, m]));
  const list: string[] = [];
  const routed = route?.modelKey ? byKey.get(route.modelKey) : undefined;
  if (route?.modelKey && !routed) notes.push(`技能 ${entry.key}:原来的默认模型 ${route.modelKey} 没搬,模型顺序从空开始`);
  else if (routed && !known(routed, entry.modality)) notes.push(`技能 ${entry.key}:原来的默认模型 ${routed.key} 不是这个技能能用的模型,不搬`);
  else if (routed) list.push(routed.key);
  if (entry.creatorPick) {
    for (const m of models) if (m.scope === "creator" && !list.includes(m.key) && known(m, entry.modality)) list.push(m.key);
  }
  const firstOnline = list.find((k) => !offline(byKey.get(k)!)) ?? null;
  const defaultModel = routed && list[0] === routed.key && !offline(routed) ? routed.key : firstOnline;
  if (routed && list[0] === routed.key && defaultModel !== routed.key) notes.push(`技能 ${entry.key}:原来的默认模型 ${routed.key} 已下线,默认改成 ${defaultModel ?? "(没有)"}`);

  // 参数:技能覆盖 > 路由;等于代码默认的存空
  const chatDef = entry.modality === "chat" ? def : undefined;
  const maxRaw = int(override?.max_tokens) ?? route?.maxTokens ?? null;
  const tempRaw = int(override?.temperature) ?? route?.temperature ?? null;
  const maxTokens = chatDef && maxRaw !== null && maxRaw !== chatDef.maxTokens ? maxRaw : null;
  const temperature = chatDef && tempRaw !== null && tempRaw !== Math.round(chatDef.temperature * 100) ? tempRaw : null;

  // 提示词
  const prompt: SkillSettingsPlan["prompt"] = { system_background: null, system_output: null, system_forbidden: null, json_field_descs: null,
    example_pos: null, example_neg: null, user_template: null, format: null };
  if (override && def && entry.prompt) {
    const norm = (v: unknown, dflt: string) => { const t = str(v); return t === null || t === dflt ? null : t; };
    prompt.system_background = norm(override.system_background, def.systemBackground);
    prompt.system_output = norm(override.system_output, def.systemOutput);
    prompt.system_forbidden = norm(override.system_forbidden, def.systemForbidden);
    prompt.example_pos = norm(override.example_pos, def.examplePos ?? "");
    prompt.example_neg = norm(override.example_neg, def.exampleNeg ?? "");
    prompt.format = norm(override.format, def.format);
    const tpl = str(override.user_template);
    prompt.user_template = tpl === null || tpl === def.userTemplate || LEGACY_FLAT_USER_TEMPLATES.includes(tpl) ? null : tpl;
    const descs = override.json_field_descs && typeof override.json_field_descs === "object" ? override.json_field_descs as Record<string, unknown> : {};
    const defaults = new Map((def.jsonFields ?? []).map((f) => [f.name, f.desc]));
    const kept = Object.entries(descs).filter(([k, v]) => typeof v === "string" && defaults.has(k) && v !== defaults.get(k)) as Array<[string, string]>;
    prompt.json_field_descs = kept.length ? Object.fromEntries(kept) : null;
    // 拆分前的整段覆盖:三段和字段描述都没改过、老列是改过的内容时才生效(ADR-032 的兜底规则)
    const flat = str(override.system_prompt);
    const structured = str(override.system_background) ?? str(override.system_output) ?? str(override.system_forbidden) ?? (kept.length ? kept : null);
    if (flat && !LEGACY_FLAT_SYSTEM_PROMPTS.includes(flat) && structured === null) {
      Object.assign(prompt, { system_background: flat, system_output: "", example_pos: "", example_neg: "" });
      notes.push(`技能 ${entry.key}:拆分前的整段提示词转成了「背景设定」,产物描述和正反例清空,请在技能页过一遍`);
    }
  }
  const touched = list.length > 0 || maxTokens !== null || temperature !== null || Object.values(prompt).some((v) => v !== null);
  return touched ? { skill: entry.key, models: list, defaultModel: list.length ? defaultModel : null, maxTokens, temperature, prompt } : null;
}

/**
 * 旧服务每次启动时补的路由(LlmService.onModuleInit,第二期删掉):从一个技能的路由复制给还没有路由的技能,
 * 按旧代码的顺序重放一遍,库里还没补上的照样补上,和旧服务启动一次之后的样子一致。params = 是否连参数一起复制。
 */
const STARTUP_ROUTE_COPIES: Array<{ from: string; to: string[]; params: boolean }> = [
  { from: "image.entity", to: ["codex.entity.character.imageset.generate", "codex.entity.scene.imageset.generate", "codex.entity.item.imageset.generate"], params: false },
  { from: "shot.beat.frame", to: ["storyline.backdrop"], params: false },
  { from: "codex.profile.expand", to: ["codex.entity.character.profile.expand", "codex.entity.scene.profile.expand", "codex.entity.item.profile.expand"], params: true },
  { from: "codex.entity.character.profile.expand", to: ["shot.beat.videoprompt"], params: true },
  { from: "shot.beat.videoprompt", to: ["shot.beat.imageprompt"], params: true },
  { from: "codex.entity.character.profile.expand", to: ["wizard.polish", "wizard.design", "wizard.story.shots", "wizard.story.endings"], params: false },
  { from: "codex.entity.character.profile.expand", to: ["work.theme"], params: false },
  { from: "codex.entity.character.profile.expand", to: ["codex.bio", "work.codexLabels", "ending.hint", "ending.echoes"], params: false },
  { from: "ending.echoes", to: ["chapter.recap"], params: false },
  { from: "codex.entity.character.profile.expand", to: ["work.translate"], params: false },
];

/** 重放旧服务启动时补的路由;向导的参数旧服务每次启动都清空(以代码默认为准) */
export function replayStartupRoutes(rows: Row[], notes: string[]): Row[] {
  const out = [...rows];
  for (const copy of STARTUP_ROUTE_COPIES) {
    const from = out.find((r) => r.skill === copy.from);
    if (!from) continue;
    for (const skill of copy.to) {
      if (out.some((r) => r.skill === skill)) continue;
      out.push({ ...from, skill, ...(copy.params ? {} : { max_tokens: null, temperature: null }) });
      notes.push(`技能 ${skill}:没有自己的路由,照旧服务启动时的规则用 ${copy.from} 的模型${copy.params ? "和参数" : ""}`);
    }
  }
  return out.map((r) => (String(r.skill).startsWith("wizard.") ? { ...r, max_tokens: null, temperature: null } : r));
}

export async function migrateSkillSettings(tx: MigrationTx, opts: { write: boolean },
  from: { keyOf: ReadonlyMap<string, string>; moved?: MovedModel[] }): Promise<StepReport & { notes: string[] }> {
  const counts: Record<string, number> = {};
  const failures: string[] = [];
  const notes: string[] = [];
  const bump = (rule: string, n = 1) => { counts[rule] = (counts[rule] ?? 0) + n; };
  if (!(await tableExists(tx, "c_llm_routes")) && !(await tableExists(tx, "c_llm_skills"))) {
    if (opts.write) failures.push(...(await verifySkillSettings(tx)));
    return { counts, failures, notes };
  }

  const models: MovedModel[] = from.moved ?? (await tx<Array<MovedModel & { channel_enabled: boolean }>>`
    select m.key, m.modality::text as modality, m.scope, c.protocol, m.upstream, c.enabled as channel_enabled
    from c_ai_models m join c_ai_channels c on c.id = m.channel_id order by m.sort, m.created_at`).map((r) => ({ ...r, channelEnabled: r.channel_enabled }));
  const savedRoutes = (await tableExists(tx, "c_llm_routes"))
    ? (await tx<{ row: string }[]>`select to_jsonb(r)::text as row from c_llm_routes r order by r.skill`).map((r) => JSON.parse(r.row) as Row) : [];
  const skillRows = (await tableExists(tx, "c_llm_skills"))
    ? (await tx<{ row: string }[]>`select to_jsonb(s)::text as row from c_llm_skills s order by s.skill`).map((r) => JSON.parse(r.row) as Row) : [];
  bump("旧路由总数", savedRoutes.length);
  const routeRows = replayStartupRoutes(savedRoutes, notes);
  bump("旧技能覆盖总数", skillRows.length);
  for (const r of savedRoutes) if (!skillOf(String(r.skill))) notes.push(`路由 ${String(r.skill)} 不在技能清单里,不再保留`);
  for (const r of skillRows) if (!skillOf(String(r.skill))) notes.push(`技能覆盖 ${String(r.skill)} 不在技能清单里,不再保留`);

  const plans: SkillSettingsPlan[] = [];
  for (const entry of SKILL_CATALOG) {
    const r = routeRows.find((x) => x.skill === entry.key);
    const route = r ? {
      // 第一期步骤写过的库有 model_key;只读试转时还是旧的 model_id,按第一期算好的对照换
      modelKey: str(r.model_key) ?? (str(r.model_id) ? from.keyOf.get(str(r.model_id)!) ?? null : null),
      maxTokens: int(r.max_tokens), temperature: int(r.temperature),
    } : null;
    const plan = planSkillSettings(entry, route, skillRows.find((x) => x.skill === entry.key) ?? null, models, notes);
    if (!plan) continue;
    plans.push(plan);
    bump("技能设置:写入");
    if (plan.models.length) bump("技能设置:模型顺序里的模型", plan.models.length);
    notes.push(`技能 ${plan.skill}:默认 ${plan.defaultModel ?? "(没有)"},顺序 ${plan.models.join(" → ") || "(空)"}`);
  }

  if (!opts.write) return { counts, failures, notes };
  for (const p of plans) {
    await tx`insert into c_ai_skill_settings (skill, default_model, creator_choice, max_tokens, temperature, system_background, system_output,
        system_forbidden, json_field_descs, example_pos, example_neg, user_template, format, updated_at)
      values (${p.skill}, ${p.defaultModel}, true, ${p.maxTokens}, ${p.temperature}, ${p.prompt.system_background}, ${p.prompt.system_output},
        ${p.prompt.system_forbidden}, ${p.prompt.json_field_descs === null ? null : JSON.stringify(p.prompt.json_field_descs)}::text::jsonb,
        ${p.prompt.example_pos}, ${p.prompt.example_neg}, ${p.prompt.user_template}, ${p.prompt.format}, now())`;
    for (const [position, modelKey] of p.models.entries()) {
      await tx`insert into c_ai_skill_models (skill, model_key, position) values (${p.skill}, ${modelKey}, ${position})`;
    }
  }
  await tx`drop table if exists c_llm_routes`;
  await tx`drop table if exists c_llm_skills`;
  bump("删掉 c_llm_routes、c_llm_skills");
  failures.push(...(await verifySkillSettings(tx)));
  return { counts, failures, notes };
}

/** 校验:旧表没了;默认模型在自己的模型顺序里;顺序里的模型是技能要的模态;没有清单外的技能 */
export async function verifySkillSettings(tx: MigrationTx): Promise<string[]> {
  const failures: string[] = [];
  if (await tableExists(tx, "c_llm_routes")) failures.push("校验:c_llm_routes 还在");
  if (await tableExists(tx, "c_llm_skills")) failures.push("校验:c_llm_skills 还在");
  const settings = await tx<{ skill: string; default_model: string | null }[]>`select skill, default_model from c_ai_skill_settings`;
  const listed = await tx<{ skill: string; model_key: string; modality: string }[]>`
    select sm.skill, sm.model_key, m.modality::text as modality from c_ai_skill_models sm join c_ai_models m on m.key = sm.model_key`;
  for (const s of settings) {
    const entry = skillOf(s.skill);
    if (!entry) failures.push(`校验:技能 ${s.skill} 不在清单里`);
    if (s.default_model && !listed.some((l) => l.skill === s.skill && l.model_key === s.default_model)) failures.push(`校验:技能 ${s.skill} 的默认模型不在它的模型顺序里`);
  }
  for (const l of listed) {
    const entry = skillOf(l.skill);
    if (entry && entry.modality !== l.modality) failures.push(`校验:技能 ${l.skill} 的模型 ${l.model_key} 模态不对`);
  }
  return failures;
}
