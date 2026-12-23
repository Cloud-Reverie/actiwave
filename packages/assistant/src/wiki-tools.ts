/**
 * 凌波 Wiki 的两个工具(ADR-093):wiki_search 找平台怎么用的文章(整篇带回,数字是现在的),
 * wiki_miss 把 Wiki 里没有答案的问题记下来,留着补内容。这里只有给模型看的说明和参数;
 * 文章在 @actiwave/wiki,由 server 查好交过来,这个包不带上它(执行机、构建机也用这个包)。
 */
import { z } from "zod";
import type { ToolOutput, ToolSpec } from "./tools";

export const WikiSearchInput = z.object({
  query: z.string().trim().min(1).max(100).describe("用户在问什么,写成几个关键词或一句短问句,如「试玩没有画面」「一拍视频多少点」"),
}).strict();

export const wikiSearchSpec: ToolSpec<z.output<typeof WikiSearchInput>> = {
  name: "wiki_search",
  label: "翻 Wiki",
  description:
    "搜凌波 Wiki:平台怎么用、按钮在哪里、名词是什么意思、每天多少点、各个模型多少点、上传和发布的规则、常见问题。返回最相关的几篇全文(里面的数字是平台现在的)和其余相关文章的标题。回答这类问题之前先用它,不要凭印象说按钮和规则。没找到时换个说法再搜一次。",
  tier: "read",
  input: WikiSearchInput,
};

export const WIKI_QUESTION_MAX = 200;
export const WikiMissInput = z.object({
  question: z.string().trim().min(2).max(WIKI_QUESTION_MAX).describe("没有答案的那个问题,一句话写清楚;只写和平台有关的部分,不带作品内容和个人信息"),
}).strict();

export const wikiMissSpec: ToolSpec<z.output<typeof WikiMissInput>> = {
  name: "wiki_miss",
  label: "记下 Wiki 没有的问题",
  description: "搜过 Wiki 还是没有答案时,把这个问题记下来,平台的人会看到并补进 Wiki。同一个问题只记一次。和平台怎么用无关的问题不要记。",
  tier: "interactive",
  input: WikiMissInput,
};

/** 一次搜索查到的:整篇给出的几篇,和只给标题的其余几篇 */
export interface WikiFound {
  articles: Array<{ title: string; text: string }>;
  others: string[];
}

export function wikiSearchOutput(query: string, found: WikiFound): ToolOutput {
  if (!found.articles.length) return { text: `Wiki 里没有找到和「${query}」有关的文章。`, summary: `没有找到和「${query}」有关的内容` };
  const others = found.others.length ? `\n\n还有这几篇也可能有关(要看就按标题再搜):${found.others.map((t) => `《${t}》`).join("")}` : "";
  return {
    text: `${found.articles.map((a) => a.text).join("\n\n---\n\n")}${others}`,
    summary: found.articles.map((a) => `《${a.title}》`).join(""),
  };
}

export const wikiMissOutput = (question: string): ToolOutput => ({ text: `记下了:「${question}」。`, summary: question });
