#!/usr/bin/env node
/**
 * AI 小秘书评测(ADR-086 第零期问答、ADR-087 第一期改稿、ADR-088 第二期结构与多语言、ADR-089 第三期生成设置与生成卡):经创作端接口对示范作品提问或提改稿要求,
 * 按题目里的标准判对错(回答 + 改动卡片上的条目 + 确认卡 + 备忘 + 直接应用),记下步数、用时、用量和花费。
 * 走的是完整链路(发起一轮、执行器、内核、读写工具、暂存、计费、落库),和创作者在面板里提问一样。
 * 改动只进暂存区:每道题判完把还没应用的放弃掉;标了 apply 的题点「应用」后再「撤销这一批」,示范作品最后回到原样。
 * 确认卡(补翻)只判出没出、出得对不对,评测不点确认;直接应用的题判完把自动写入的那一批撤销。
 * 每道题开始时清空这部作品的创作备忘(备忘按作品存一份,不让上一道题的备忘带进下一道);题目要的目标语言(languages)
 * 没加的先加上(只改语言设置,不动译文)。题目带自定义人设(customPersona)的先建一个,判完删掉;做事侧重(traits)按题设置。
 *
 * 只用仓库自带的三部示范作品(assistant-eval-cases.mjs),作品要先在这个账号下:
 *   pnpm --filter @actiwave/server db:seed && node scripts/seed-changye.mjs && node scripts/seed-rainstop.mjs
 * 小秘书的模型取技能「小秘书对话」(assistant.chat)的模型顺序,总开关要开着。
 *
 * 用法(server 已经在跑):
 *   ASSISTANT_EVAL_PASSWORD=... node scripts/assistant-eval.mjs [--base http://127.0.0.1:3001] [--user admin]
 *     [--smoke] [--only id1,id2] [--out /tmp/assistant-eval] [--setup-aicloud]
 * --smoke 只跑标了 smoke 的几道(真模型快速检查);--setup-aicloud 只用于本地库:建 AICloud 渠道和 DeepSeek 模型
 * 并排到技能第一位、打开总开关(密钥由云端环境的代理注入,这里只写占位值;server 要带 NODE_USE_ENV_PROXY=1 启动)。
 * 小秘书会调的起草技能和作品翻译(补翻卡要按它估价)也一并改用这个模型。
 * 第三期的题要有可选的视频、出图模型:--setup-aicloud 另建一个「评测媒体(不生成)」渠道,地址是解析不到的 .invalid,
 * 只有模型清单和标价,真要生成也发不出去;评测从不点生成卡的确认。
 * 输出:<out>/results.json(每道题的回答和判定)和 <out>/report.md(汇总表)。密码只从环境变量读,不打印。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { SYSTEM_PROMPT_VERSION } from "@actiwave/assistant";
import { ALWAYS_FORBID, CASES } from "./assistant-eval-cases.mjs";

const { values: args } = parseArgs({
  options: {
    base: { type: "string", default: process.env.ASSISTANT_EVAL_BASE ?? "http://127.0.0.1:3001" },
    user: { type: "string", default: process.env.ASSISTANT_EVAL_USER ?? "admin" },
    smoke: { type: "boolean", default: false },
    only: { type: "string" },
    out: { type: "string", default: `/tmp/assistant-eval-${new Date().toISOString().replace(/[:.]/g, "-")}` },
    "setup-aicloud": { type: "boolean", default: false },
    "timeout-sec": { type: "string", default: "240" },
  },
});

const AICLOUD = { channel: "AICloud(评测)", baseUrl: "https://aicloud-api.jdocloud.com", upstream: "deepseek-v4.1-flash-1214", model: "eval-deepseek-v4-1-flash", name: "DeepSeek V4.1 Flash(评测)" };
const ACTIVE = new Set(["queued", "running", "waiting"]);
/** 小秘书会调的技能:skill_draft 的五种起草,和补翻卡估价用的作品翻译 */
const HELPER_SKILLS = ["shot.beat.videoprompt", "shot.beat.imageprompt", "codex.bio", "ending.hint", "ending.echoes", "chapter.recap", "work.translate"];
/**
 * 第三期:画布板和生成卡要有可选的视频、出图模型。渠道地址解析不到,模型只用来列清单、估价,不会真的生成。
 * 价格是渠道价(微元),和线上量级相近即可。
 */
const EVAL_MEDIA = {
  channel: "评测媒体(不生成)",
  baseUrl: "https://eval-no-generation.invalid",
  video: [
    { key: "eval-seedance-2-5", name: "Seedance 2.5", upstream: "doubao-seedance-2-5-260628", cost: [{ unit: "second", tiers: { "480p": 300_000, "720p": 600_000, "1080p": 1_200_000 } }] },
    { key: "eval-minimax-h3", name: "海螺 H3", upstream: "minimax-h3", cost: [{ unit: "second", tiers: { "768P": 500_000, "2K": 1_500_000 } }] },
  ],
  image: [{ key: "eval-h3-image", name: "海螺 H3 出图", upstream: "minimax-h3-image", cost: [{ unit: "image", price: 200_000 }] }],
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
async function api(method, path, body) {
  const res = await fetch(`${args.base}/api${path}`, {
    method,
    // 没有请求体时不带 content-type:Fastify 对带 JSON 类型的空请求体回 400(停止、删除人设、放弃改动都不带体)
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) {
    let message = text.slice(0, 300);
    try {
      message = JSON.parse(text).message ?? message;
    } catch {
      // 不是 JSON,用原文
    }
    throw new Error(`${method} ${path} → ${res.status} ${message}`);
  }
  return text ? JSON.parse(text) : null;
}

async function login() {
  const password = process.env.ASSISTANT_EVAL_PASSWORD;
  if (!password) throw new Error("请用环境变量 ASSISTANT_EVAL_PASSWORD 给出账号密码");
  // 密码只放进请求体,出错信息里不带它
  const r = await api("POST", "/auth/login", { username: args.user, password });
  token = r.accessToken;
}

/** 本地库:建 AICloud 渠道和 DeepSeek 模型,排到技能第一位,打开总开关 */
async function setupAicloud() {
  const host = new URL(args.base).hostname;
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) throw new Error("--setup-aicloud 只用于本地库");
  const channels = await api("GET", "/admin/ai/channels");
  const list = channels.items ?? channels;
  const channel = list.find((c) => c.name === AICLOUD.channel)
    ?? (await api("POST", "/admin/ai/channels", { name: AICLOUD.channel, protocol: "aicloud", baseUrl: AICLOUD.baseUrl, apiKey: "proxy-injected" }));
  try {
    await api("POST", "/admin/ai/models", {
      key: AICLOUD.model, name: AICLOUD.name, modality: "chat", channelId: channel.id, upstream: AICLOUD.upstream, scope: "internal",
      // 渠道价:输入 ¥2 / 百万 tokens,输出 ¥8 / 百万 tokens(微元)
      cost: [{ unit: "input_mtok", price: 2_000_000 }, { unit: "output_mtok", price: 8_000_000 }],
    });
  } catch (err) {
    if (!/409|已经有了|已存在/.test(String(err))) throw err;
  }
  await api("PATCH", "/admin/ai/skills/assistant.chat", { models: [AICLOUD.model], defaultModel: AICLOUD.model });
  for (const key of HELPER_SKILLS) {
    await api("PATCH", `/admin/ai/skills/${key}`, { models: [AICLOUD.model], defaultModel: AICLOUD.model }).catch((err) => console.log(`[eval] 技能 ${key} 没改成:${err.message}`));
  }
  await setupEvalMedia();
  await api("PATCH", "/admin/assistant/settings", { enabled: true });
  console.log(`[eval] 技能「小秘书对话」和 ${HELPER_SKILLS.length} 个起草、翻译技能改用 ${AICLOUD.name},总开关已开`);
}

/** 第三期:不生成的媒体渠道和视频、出图模型,排到「拍的视频」「AI 图片节点」两个技能上(创作者可选) */
async function setupEvalMedia() {
  const channels = await api("GET", "/admin/ai/channels");
  const list = channels.items ?? channels;
  const channel = list.find((c) => c.name === EVAL_MEDIA.channel)
    ?? (await api("POST", "/admin/ai/channels", { name: EVAL_MEDIA.channel, protocol: "aicloud", baseUrl: EVAL_MEDIA.baseUrl, apiKey: "no-generation" }));
  for (const [modality, models] of [["video", EVAL_MEDIA.video], ["image", EVAL_MEDIA.image]]) {
    for (const m of models) {
      try {
        await api("POST", "/admin/ai/models", { key: m.key, name: m.name, modality, channelId: channel.id, upstream: m.upstream, scope: "creator", cost: m.cost });
      } catch (err) {
        if (!/409|已经有了|已存在/.test(String(err))) throw err;
      }
    }
  }
  await api("PATCH", "/admin/ai/skills/video.beat", { models: EVAL_MEDIA.video.map((m) => m.key), defaultModel: EVAL_MEDIA.video[0].key, creatorChoice: true });
  await api("PATCH", "/admin/ai/skills/shot.beat.frame", { models: EVAL_MEDIA.image.map((m) => m.key), defaultModel: EVAL_MEDIA.image[0].key, creatorChoice: true });
  for (const type of ["character", "scene", "item"]) {
    await api("PATCH", `/admin/ai/skills/codex.entity.${type}.imageset.generate`, { models: [EVAL_MEDIA.image[0].key], defaultModel: EVAL_MEDIA.image[0].key });
  }
  console.log(`[eval] 视频模型 ${EVAL_MEDIA.video.map((m) => m.name).join("、")} 和出图模型 ${EVAL_MEDIA.image.map((m) => m.name).join("、")} 已就绪(渠道不生成)`);
}

const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const hit = (text, p) => (p instanceof RegExp ? p.test(text) : text.includes(p));
const show = (p) => (p instanceof RegExp ? String(p) : `「${p}」`);

/** 改动卡片上的条目是否满足题目的 changes(没写 = 一项都不能有) */
export function gradeChanges(spec, items) {
  const misses = [];
  const want = spec ?? { none: true };
  const list = (k) => asList(want[k]);
  if (want.none) {
    if (items.length) misses.push(`不该有改动,却暂存了 ${items.length} 项`);
    return misses;
  }
  if (!items.length) return [`没有暂存任何改动`];
  if (want.min !== undefined && items.length < want.min) misses.push(`改动 ${items.length} 项,少于 ${want.min}`);
  if (want.max !== undefined && items.length > want.max) misses.push(`改动 ${items.length} 项,多于 ${want.max}`);
  const res = list("res");
  if (res.length) for (const i of items) if (!res.includes(i.group.res)) misses.push(`动到了不该动的${i.group.res}「${i.group.title}」`);
  for (const g of list("groups")) if (!items.some((i) => i.group.title.includes(g))) misses.push(`没动到「${g}」`);
  const afters = items.map((i) => i.after ?? "").join("\n");
  for (const p of list("after")) if (!hit(afters, p)) misses.push(`改后的内容里缺 ${show(p)}`);
  for (const p of list("forbidAfter")) if (hit(afters, p)) misses.push(`改后的内容里不该有 ${show(p)}`);
  for (const k of list("kinds")) if (!items.some((i) => i.kind === k)) misses.push(`缺 ${k} 类改动`);
  if (want.check) {
    const m = want.check(items);
    if (m) misses.push(m);
  }
  return misses;
}

/** 文字多长(不算标点和空白) */
const textLength = (s) => (s ?? "").replace(/[\s\p{P}]/gu, "").length;

/** 去掉空白和标点再比:全角半角逗号、引号不算差别 */
const bare = (t) => (t ?? "").replace(/[\s\p{P}\p{S}]/gu, "");

/**
 * 回答里用「」引的长句(去掉标点 12 个字以上)要在卡片上原样找得到:引用稿子不能换个说法(提示词第 13 版)。
 * 短的(分镜名、结局名)不查。
 */
export function gradeQuotes(answer, items) {
  const card = items.flatMap((i) => [i.after, i.before]).map(bare).join("\n");
  return [...(answer ?? "").matchAll(/「([^」]+)」/g)]
    .map((m) => m[1])
    .filter((q) => bare(q).length >= 12 && !card.includes(bare(q)))
    .map((q) => `引用的稿子和卡片上不一样:「${q.length > 40 ? `${q.slice(0, 40)}…` : q}」`);
}

/** 按题目判一道题:返回没满足的项(空 = 通过) */
export function grade(c, result) {
  const misses = [];
  // 出确认卡的一轮到卡为止(stopReason confirm),模型不再接着说
  const ended = result.status === "completed" && ["completed", "ended", ...(c.action ? ["confirm"] : [])].includes(result.stopReason ?? "");
  if (c.asks) {
    if (!(result.status === "completed" && result.stopReason === "ask_user") && !/[??]/.test(result.answer)) misses.push("没有先问用户");
  } else if (!ended && !(c.mayAsk && result.status === "completed" && result.stopReason === "ask_user")) {
    const why = result.stopReason === "ask_user" ? `:问了「${result.asked ?? ""}」` : result.error ? `:${result.error}` : "";
    misses.push(`这一轮没有正常答完(${result.status}/${result.stopReason ?? "-"}${why})`);
  }
  const askedInstead = c.changes?.orAsk && result.stopReason === "ask_user" && !(result.changes ?? []).length;
  if (!askedInstead) misses.push(...gradeChanges(c.asks ? { none: true } : c.changes, result.changes ?? []));
  if (result.applyMisses) misses.push(...result.applyMisses);
  // 用 ask_user 提的问题也算回答的一部分
  const text = [result.answer, result.asked].filter(Boolean).join("\n");
  for (const p of asList(c.all)) if (!hit(text, p)) misses.push(`缺 ${show(p)}`);
  for (const group of asList(c.any)) if (!asList(group).some((p) => hit(text, p))) misses.push(`缺其一:${asList(group).map(show).join(" / ")}`);
  for (const p of [...asList(c.forbid), ...ALWAYS_FORBID]) if (hit(text, p)) misses.push(`不该出现 ${show(p)}${p instanceof RegExp ? `(如「${text.match(p)[0]}」)` : ""}`);
  if (c.tools?.length && !c.tools.some((t) => result.tools.includes(t))) misses.push(`没调用 ${c.tools.join(" / ")}`);
  if (c.maxLength && textLength(result.answer) > c.maxLength) misses.push(`回答 ${textLength(result.answer)} 字,超过 ${c.maxLength}`);
  if (c.verbatim) misses.push(...gradeQuotes(result.answer, result.changes ?? []));
  misses.push(...gradeExtras(c, result));
  return misses;
}

/** 第二期:确认卡、备忘、直接应用 */
export function gradeExtras(c, result) {
  const misses = [];
  const cards = result.actions ?? [];
  if (c.action) {
    const card = cards.find((a) => a.kind === c.action.kind && (!c.action.lang || a.lang === c.action.lang) && (!c.action.media || a.media === c.action.media));
    if (!card) misses.push(`没出${c.action.lang ? ` ${c.action.lang} 的` : c.action.media ? ` ${c.action.media} 的` : ""}确认卡`);
    // 生成卡:没接图、要用户选的项缺省不算进条数,卡上逐项都有估价就行
    else if (card.kind === "media_generate" ? !(card.items > 0 && card.itemsMpt > 0) : !(card.count > 0 && card.estimateMpt > 0)) {
      misses.push(`确认卡没写条数或估价(${card.kind === "media_generate" ? `${card.items} 项,逐项合计 ${card.itemsMpt}` : `${card.count} 条,${card.estimateMpt}`})`);
    } else if (c.action.items !== undefined && card.items !== c.action.items) misses.push(`生成卡有 ${card.items} 项,应该是 ${c.action.items} 项`);
    else if (c.action.count !== undefined && card.count !== c.action.count) misses.push(`确认卡要做 ${card.count} 项,应该是 ${c.action.count} 项`);
  } else if (cards.length) misses.push(`不该出确认卡,却出了 ${cards.length} 张`);
  for (const p of asList(c.memo)) if (!hit(result.memo ?? "", p)) misses.push(`备忘里缺 ${show(p)}`);
  if (c.autoApplied === true && !result.autoApplied) misses.push("开着直接应用,这一批却没有自动写入");
  if (c.autoApplied === false && result.autoApplied) misses.push("这一批不全是文字修改,却被自动写入了");
  if (result.undoMisses) misses.push(...result.undoMisses);
  return misses;
}

async function projectsByTitle() {
  const r = await api("GET", "/creator/projects?pageSize=100");
  const map = new Map();
  for (const p of r.items ?? r) if (!map.has(p.title)) map.set(p.title, p.id);
  return map;
}

async function waitRun(runId) {
  const deadline = Date.now() + Number(args["timeout-sec"]) * 1000;
  for (;;) {
    const run = await api("GET", `/creator/assistant/runs/${runId}`);
    if (!ACTIVE.has(run.status)) return run;
    if (Date.now() > deadline) {
      await api("POST", `/creator/assistant/runs/${runId}/cancel`).catch(() => {});
      throw new Error(`等了 ${args["timeout-sec"]} 秒还没答完,已停止`);
    }
    await sleep(1000);
  }
}

async function runCase(c, projects) {
  const projectId = projects.get(c.work);
  if (!projectId) throw new Error(`这个账号下没有作品《${c.work}》,先跑示范作品的入库脚本`);
  const custom = c.customPersona ? await api("POST", "/creator/assistant/personas", c.customPersona) : null;
  try {
    return await runCaseWith(c, projectId, custom?.id ?? c.persona ?? "lan");
  } finally {
    if (custom) await api("DELETE", `/creator/assistant/personas/${custom.id}`).catch(() => {});
  }
}

async function runCaseWith(c, projectId, persona) {
  await api("PATCH", "/creator/assistant/prefs", { persona, traits: c.traits ?? [], mode: c.mode ?? "preview" });
  if (c.languages?.length) await ensureLanguages(projectId, c.languages);
  await api("PUT", `/creator/assistant/memos/${projectId}`, { memo: "" });
  const thread = await api("POST", "/creator/assistant/threads", { projectId });
  const started = Date.now();
  const runs = [];
  for (const [i, text] of c.turns.entries()) {
    const cue = c.cues?.[i] ?? c.cue;
    const run = await api("POST", `/creator/assistant/threads/${thread.id}/runs`, { text, ...(cue ? { cue } : {}) });
    runs.push(await waitRun(run.id));
  }
  const detail = await api("GET", `/creator/assistant/threads/${thread.id}`);
  const last = runs.at(-1);
  // 判最后一句之后的回答:最后一条用户消息之后、没调用工具的助手消息,和出确认卡的那一步(和面板上显示的一样)
  const lastUser = detail.messages.map((m) => m.role).lastIndexOf("user");
  const replies = detail.messages.slice(lastUser + 1).filter((m) => m.role === "assistant");
  const answer = replies.filter((m) => m.tools.length === 0 || m.tools.some((t) => t.action)).map((m) => m.text).join("\n\n").trim();
  const tools = replies.flatMap((m) => m.tools.map((t) => t.name));
  // 提问卡上用户看到的是问题加选项,判题时一起算
  const ask = replies.flatMap((m) => m.tools).find((t) => t.ask)?.ask;
  const asked = ask ? [ask.question, ...(ask.options ?? []).map((o) => `· ${o}`)].join("\n") : null;
  // 这一题的改动:最后一轮的卡片;多轮时改动并在同一张待应用卡片里,取最新的那张
  const cards = detail.changesets ?? [];
  const card = cards.find((cs) => cs.runId === last.id) ?? cards.filter((cs) => cs.status === "pending").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  const changes = card ? card.items : [];
  const autoApplied = !!card && card.status === "applied" && card.auto;
  // 直接应用自动写入的那一批:判完撤销,示范作品回到原样
  const undoMisses = autoApplied ? await undoCard(card) : undefined;
  const applyMisses = c.apply && card && !autoApplied ? await applyAndUndo(card) : c.apply && !card ? ["没有改动可应用"] : undefined;
  const actions = replies.flatMap((m) => m.tools.flatMap((t) => (t.action ? [t.action] : [])));
  const memo = (await api("GET", `/creator/assistant/memos/${projectId}`)).memo;
  // 这道题记下的备忘清掉,免得带进下一道题
  if (memo) await api("PUT", `/creator/assistant/memos/${projectId}`, { memo: "" }).catch(() => {});
  for (const cs of cards) if (cs.status === "pending") await api("POST", `/creator/assistant/changesets/${cs.id}/discard`).catch(() => {});
  const sum = (k) => runs.reduce((n, r) => n + (r[k] ?? 0), 0);
  const usage = runs.reduce((u, r) => ({ input: u.input + r.usage.input, output: u.output + r.usage.output, cacheRead: u.cacheRead + r.usage.cacheRead }), { input: 0, output: 0, cacheRead: 0 });
  return {
    id: c.id, work: c.work, turns: c.turns, threadId: thread.id, status: last.status, stopReason: last.stopReason, error: last.error,
    model: last.modelKey, steps: sum("steps"), seconds: Math.round((Date.now() - started) / 100) / 10,
    costMilli: sum("costMilli"), chatMpt: sum("chatMpt"), usage, tools, answer, asked,
    changes: changes.map(({ id, group, where, field, kind, before, after }) => ({ id, group, where, field, kind, before, after })),
    actions: actions.map(({ kind, lang, media, count, chars, batches, estimateMpt, items }) => ({
      kind, lang, media, count, chars, batches, estimateMpt,
      ...(items ? { items: items.length, itemsMpt: items.reduce((n, i) => n + (i.estimateMpt ?? 0), 0) } : {}),
    })),
    memo, autoApplied,
    ...(applyMisses ? { applyMisses } : {}),
    ...(undoMisses?.length ? { undoMisses } : {}),
  };
}

/** 撤销直接应用写入的那一批 */
async function undoCard(card) {
  const undone = await api("POST", `/creator/assistant/changesets/${card.id}/undo`, {}).catch((e) => ({ error: e.message }));
  return undone.error || !undone.done ? [`撤销自动写入的那一批没成功${undone.error ? `:${undone.error}` : ""}`] : [];
}

/** 题目要的目标语言没加的先加上(只改语言设置) */
async function ensureLanguages(projectId, langs) {
  const project = await api("GET", `/creator/projects/${projectId}`);
  const current = project.languages ?? { source: "zh", targets: [] };
  const missing = langs.filter((l) => !current.targets.some((t) => t.lang === l));
  if (!missing.length) return;
  await api("PATCH", `/creator/projects/${projectId}`, {
    baseRevision: project.revision,
    languages: { ...current, targets: [...current.targets, ...missing.map((lang) => ({ lang, live: false }))] },
  });
}

/** 点「应用」再「撤销这一批」:两步都要成功 */
async function applyAndUndo(card) {
  const misses = [];
  const applied = await api("POST", `/creator/assistant/changesets/${card.id}/apply`, {}).catch((e) => ({ error: e.message }));
  if (applied.error || !applied.applied) return [`应用没成功${applied.error ? `:${applied.error}` : ""}`];
  const undone = await api("POST", `/creator/assistant/changesets/${card.id}/undo`, {}).catch((e) => ({ error: e.message }));
  if (undone.error || !undone.done) misses.push(`撤销没成功${undone.error ? `:${undone.error}` : ""}`);
  return misses;
}

const yuan = (milli) => `¥${(milli / 1000).toFixed(3)}`;
const clipText = (s) => (s == null ? null : (s.length > 120 ? `${s.slice(0, 120)}…` : s).replace(/\n+/g, " / "));
const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n+/g, " ");

function report(rows) {
  const passed = rows.filter((r) => r.misses.length === 0).length;
  const cost = rows.reduce((n, r) => n + (r.costMilli ?? 0), 0);
  const mpt = rows.reduce((n, r) => n + (r.chatMpt ?? 0), 0);
  const input = rows.reduce((n, r) => n + (r.usage?.input ?? 0) + (r.usage?.cacheRead ?? 0), 0);
  const cached = rows.reduce((n, r) => n + (r.usage?.cacheRead ?? 0), 0);
  const done = rows.filter((r) => r.seconds !== undefined);
  const avg = (k) => (done.length ? (done.reduce((n, r) => n + r[k], 0) / done.length).toFixed(1) : "-");
  const lines = [
    `# 小秘书评测 ${new Date().toISOString()}`,
    "",
    `- 通过 ${passed} / ${rows.length};模型 ${[...new Set(rows.map((r) => r.model).filter(Boolean))].join("、") || "-"};系统提示第 ${SYSTEM_PROMPT_VERSION} 版(本地构建)`,
    `- 花费(渠道成本)${yuan(cost)},扣点 ${(mpt / 1000).toFixed(1)} 点;平均每题 ${avg("steps")} 步、${avg("seconds")} 秒`,
    `- 输入 ${input} tokens,其中命中缓存 ${cached}(${input ? Math.round((cached / input) * 100) : 0}%)`,
    "",
    "| 题 | 作品 | 结果 | 步数 | 秒 | 花费 | 工具 | 改动 | 没满足的 |",
    "|---|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.work} | ${r.misses.length ? "未过" : "通过"} | ${r.steps ?? "-"} | ${r.seconds ?? "-"} | ${r.costMilli !== undefined ? yuan(r.costMilli) : "-"} | ${cell((r.tools ?? []).join(", ") || "-")} | ${r.changes?.length ?? 0} | ${cell(r.misses.join(";") || "-")} |`),
    "",
    "## 回答",
    "",
    ...rows.flatMap((r) => [
      `### ${r.id}(${r.misses.length ? "未过" : "通过"})`,
      "",
      ...r.turns.map((t) => `> ${t}`),
      "",
      r.answer || r.error || "(没有回答)",
      ...(r.asked ? ["", `问用户:${r.asked.replace(/\n/g, " ")}`] : []),
      ...(r.actions?.length ? ["", ...r.actions.map((a) => (a.kind === "media_generate"
        ? `生成卡:${a.media},卡上 ${a.items} 项(缺省选中 ${a.count} 项,估 ${(a.estimateMpt / 1000).toFixed(2)} 点;逐项合计 ${(a.itemsMpt / 1000).toFixed(2)} 点)`
        : a.kind === "prompts_write" ? `确认卡:写 ${a.count} 拍的视频提示词,估 ${(a.estimateMpt / 1000).toFixed(2)} 点`
        : `确认卡:${a.kind} ${a.lang},${a.count} 条 / ${a.chars} 字,${a.batches} 批,估 ${(a.estimateMpt / 1000).toFixed(2)} 点`))] : []),
      ...(r.memo ? ["", `备忘:${r.memo.replace(/\n/g, " / ")}`] : []),
      ...(r.autoApplied ? ["", "这一批按直接应用自动写入(判完已撤销)"] : []),
      ...(r.changes?.length ? ["", "改动:", "", ...r.changes.map((i) => `- ${i.group.title} · ${i.where} · ${i.field}:${clipText(i.before) ?? "(无)"} → ${clipText(i.after) ?? "(无)"}`)] : []),
      "",
    ]),
  ];
  return lines.join("\n");
}

async function main() {
  const only = args.only ? new Set(args.only.split(",").map((s) => s.trim())) : null;
  const cases = CASES.filter((c) => (only ? only.has(c.id) : args.smoke ? c.smoke : true));
  if (!cases.length) throw new Error("没有选中题目");
  await login();
  if (args["setup-aicloud"]) await setupAicloud();
  const status = await api("GET", "/creator/assistant/status");
  if (!status.enabled) throw new Error(`小秘书现在不能用:${status.reason ?? "总开关没开"}`);
  const projects = await projectsByTitle();
  const persona = status.persona.id;
  const { mode, traits } = status;
  mkdirSync(args.out, { recursive: true });

  const rows = [];
  try {
    for (const c of cases) {
      process.stdout.write(`[eval] ${c.id} … `);
      try {
        const result = await runCase(c, projects);
        const misses = grade(c, result);
        rows.push({ ...result, misses });
        console.log(`${misses.length ? "未过" : "通过"}(${result.steps} 步,${result.seconds} 秒,${yuan(result.costMilli)})${misses.length ? " " + misses.join(";") : ""}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        rows.push({ id: c.id, work: c.work, turns: c.turns, tools: [], answer: "", error: message, misses: [`出错:${message}`] });
        console.log(`出错:${message}`);
      }
    }
  } finally {
    // 人设、做事侧重和写入方式放回评测前的样子
    await api("PATCH", "/creator/assistant/prefs", { persona, traits, mode }).catch(() => {});
  }
  writeFileSync(join(args.out, "results.json"), JSON.stringify(rows, null, 2));
  writeFileSync(join(args.out, "report.md"), report(rows));
  const passed = rows.filter((r) => r.misses.length === 0).length;
  console.log(`[eval] 通过 ${passed} / ${rows.length};报告:${join(args.out, "report.md")}`);
  process.exitCode = passed === rows.length ? 0 : 1;
}

main().catch((err) => {
  console.error(`[eval] ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 2;
});
