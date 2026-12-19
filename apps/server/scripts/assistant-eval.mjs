#!/usr/bin/env node
/**
 * AI 小秘书评测(ADR-086 第零期):经创作端接口对示范作品提问,按题目里的标准判对错,记下步数、用时、用量和花费。
 * 走的是完整链路(发起一轮、执行器、内核、读类工具、计费、落库),和创作者在面板里提问一样。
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null;
async function api(method, path, body) {
  const res = await fetch(`${args.base}/api${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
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
  await api("PATCH", "/admin/assistant/settings", { enabled: true });
  console.log(`[eval] 技能「小秘书对话」改用 ${AICLOUD.name},总开关已开`);
}

const asList = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const hit = (text, p) => (p instanceof RegExp ? p.test(text) : text.includes(p));
const show = (p) => (p instanceof RegExp ? String(p) : `「${p}」`);

/** 按题目判一道题:返回没满足的项(空 = 通过) */
export function grade(c, result) {
  const misses = [];
  if (result.status !== "completed" || !["completed", "ended"].includes(result.stopReason ?? "")) misses.push(`这一轮没有正常答完(${result.status}/${result.stopReason ?? "-"}${result.error ? `:${result.error}` : ""})`);
  const text = result.answer;
  for (const p of asList(c.all)) if (!hit(text, p)) misses.push(`缺 ${show(p)}`);
  for (const group of asList(c.any)) if (!asList(group).some((p) => hit(text, p))) misses.push(`缺其一:${asList(group).map(show).join(" / ")}`);
  for (const p of [...asList(c.forbid), ...ALWAYS_FORBID]) if (hit(text, p)) misses.push(`不该出现 ${show(p)}${p instanceof RegExp ? `(如「${text.match(p)[0]}」)` : ""}`);
  if (c.tools?.length && !c.tools.some((t) => result.tools.includes(t))) misses.push(`没调用 ${c.tools.join(" / ")}`);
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
  await api("PATCH", "/creator/assistant/prefs", { persona: c.persona ?? "lan" });
  const thread = await api("POST", "/creator/assistant/threads", { projectId });
  const started = Date.now();
  const runs = [];
  for (const text of c.turns) {
    const run = await api("POST", `/creator/assistant/threads/${thread.id}/runs`, { text, ...(c.cue ? { cue: c.cue } : {}) });
    runs.push(await waitRun(run.id));
  }
  const detail = await api("GET", `/creator/assistant/threads/${thread.id}`);
  const last = runs.at(-1);
  // 判最后一句之后的回答:最后一条用户消息之后、没调用工具的助手消息
  const lastUser = detail.messages.map((m) => m.role).lastIndexOf("user");
  const replies = detail.messages.slice(lastUser + 1).filter((m) => m.role === "assistant");
  const answer = replies.filter((m) => m.tools.length === 0).map((m) => m.text).join("\n\n").trim();
  const tools = replies.flatMap((m) => m.tools.map((t) => t.name));
  const sum = (k) => runs.reduce((n, r) => n + (r[k] ?? 0), 0);
  const usage = runs.reduce((u, r) => ({ input: u.input + r.usage.input, output: u.output + r.usage.output, cacheRead: u.cacheRead + r.usage.cacheRead }), { input: 0, output: 0, cacheRead: 0 });
  return {
    id: c.id, work: c.work, turns: c.turns, threadId: thread.id, status: last.status, stopReason: last.stopReason, error: last.error,
    model: last.modelKey, steps: sum("steps"), seconds: Math.round((Date.now() - started) / 100) / 10,
    costMilli: sum("costMilli"), chatMpt: sum("chatMpt"), usage, tools, answer,
  };
}

const yuan = (milli) => `¥${(milli / 1000).toFixed(3)}`;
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
    "| 题 | 作品 | 结果 | 步数 | 秒 | 花费 | 工具 | 没满足的 |",
    "|---|---|---|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.id} | ${r.work} | ${r.misses.length ? "未过" : "通过"} | ${r.steps ?? "-"} | ${r.seconds ?? "-"} | ${r.costMilli !== undefined ? yuan(r.costMilli) : "-"} | ${cell((r.tools ?? []).join(", ") || "-")} | ${cell(r.misses.join(";") || "-")} |`),
    "",
    "## 回答",
    "",
    ...rows.flatMap((r) => [`### ${r.id}(${r.misses.length ? "未过" : "通过"})`, "", ...r.turns.map((t) => `> ${t}`), "", r.answer || r.error || "(没有回答)", ""]),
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
  const persona = status.persona;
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
    // 人设放回评测前的样子
    await api("PATCH", "/creator/assistant/prefs", { persona }).catch(() => {});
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
