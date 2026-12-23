/**
 * Wiki 里随后台设置变化的数字(ADR-093):正文里写 ::live 的地方,页面和小秘书都用同一份 WikiFacts 填。
 * 没登录、没有套餐、没有可用的模型时,对应的部分是 null 或空,照样有一句说得通的话。
 */
import { formatPoints } from "@actiwave/db/price";

export type WikiPeriod = "daily" | "weekly" | "monthly";

export interface WikiFacts {
  /** 看的人登录了没有 */
  signedIn: boolean;
  /** 看的人现在的套餐每期发多少;没登录或没有套餐时为 null */
  plan: { name: string; pools: Array<{ name: string; pointsMpt: number; period: WikiPeriod; generate: boolean; assistant: boolean }> } | null;
  /** 现在还剩多少能用;nextAt 是下一次发放的时间 */
  left: { generateMpt: number; assistantMpt: number; nextAt: string | null } | null;
  /** 一拍的首帧(默认模型) */
  frame: { model: string; images: number; mpt: number } | null;
  /** 一拍 seconds 秒的视频,每个能选的模型一行,默认的排最前 */
  videos: Array<{ model: string; resolution: string | null; seconds: number; mpt: number }>;
  /** 开通创作要不要邀请码 */
  join: "open" | "code" | "closed";
}

export const LIVE_KEYS = ["daily", "left", "prices", "budget", "join"] as const;
export type LiveKey = (typeof LIVE_KEYS)[number];

/** 「做完一部小作品要多少」按这么多拍算 */
export const BUDGET_BEATS = 18;

const PERIOD: Record<WikiPeriod, string> = { daily: "每天", weekly: "每周", monthly: "每月" };

export interface LiveTable {
  head: [string, string, string];
  rows: Array<[string, string, string]>;
}

/** 一块实时内容:几句话、一张表,或者几个「多少点」的卡片 */
export interface LiveView {
  /** 写在数字上面,说明数字从哪里来 */
  note?: string;
  text: string[];
  table?: LiveTable;
  cards?: Array<{ label: string; value: string; note: string }>;
}

/** 套餐里每天发、能用来出图做视频的点数 */
export function dailyGenerateMpt(facts: WikiFacts): number {
  return facts.plan?.pools.filter((p) => p.period === "daily" && p.generate).reduce((n, p) => n + p.pointsMpt, 0) ?? 0;
}

const SIGN_IN = "登录以后，这里会写着你的套餐每天发多少点。";
const NO_PLAN = "你还没有套餐，暂时不能用需要点数的功能。";

function poolUse(p: { generate: boolean; assistant: boolean }): string {
  if (p.generate && p.assistant) return "手动做和小秘书都能用";
  return p.assistant ? "小秘书用" : "自己动手做的时候用";
}

/** 首帧全出好、再都做成视频要多少点;用得上「一天做不做得完」时说一句 */
function budget(facts: WikiFacts): LiveView {
  if (!facts.frame) return { text: [facts.signedIn ? "现在读不到出图的价格，过一会儿再看。" : "登录以后，这里会按现在的价格算给你看。"] };
  const daily = dailyGenerateMpt(facts);
  const frames = facts.frame.mpt * BUDGET_BEATS;
  const day = (mpt: number) => {
    if (daily <= 0) return "";
    if (mpt <= daily) return "一天发的点数就够。";
    return `按你每天 ${formatPoints(daily)} 算，要分 ${Math.ceil(mpt / daily)} 天做。`;
  };
  const cards = [{ label: `${BUDGET_BEATS} 拍全部出首帧`, value: formatPoints(frames), note: `能带着画面试玩。${day(frames)}` }];
  const cheapest = [...facts.videos].sort((a, b) => a.mpt - b.mpt)[0];
  if (cheapest) {
    const videos = cheapest.mpt * BUDGET_BEATS;
    cards.push({ label: `再给 ${BUDGET_BEATS} 拍都做视频`, value: formatPoints(videos), note: `用现在最省点的 ${cheapest.model}。${day(videos)}` });
  }
  return { text: [], cards };
}

export function liveView(key: LiveKey, facts: WikiFacts): LiveView {
  switch (key) {
    case "daily": {
      if (!facts.signedIn) return { text: [SIGN_IN] };
      if (!facts.plan) return { text: [NO_PLAN] };
      const lines = facts.plan.pools.map((p) => `${p.name}：${PERIOD[p.period]} ${formatPoints(p.pointsMpt)}，${poolUse(p)}。`);
      return { text: [`你现在的套餐是「${facts.plan.name}」。`, ...lines] };
    }
    case "left": {
      if (!facts.left) return { text: [] };
      const { generateMpt, assistantMpt } = facts.left;
      return { text: [`你现在能用来出图和做视频的有 ${formatPoints(generateMpt)}${assistantMpt > 0 ? `，小秘书能用 ${formatPoints(assistantMpt)}` : ""}。`] };
    }
    case "prices": {
      const rows: LiveTable["rows"] = [
        ...(facts.frame ? [[`一拍的首帧（${facts.frame.images} 张）`, facts.frame.model, formatPoints(facts.frame.mpt)] as [string, string, string]] : []),
        ...facts.videos.map((v): [string, string, string] => [`一拍 ${v.seconds} 秒的视频`, `${v.model}${v.resolution ? ` ${v.resolution}` : ""}`, formatPoints(v.mpt)]),
      ];
      if (!rows.length) return { text: [facts.signedIn ? "现在读不到价格，过一会儿再看。" : "登录以后，这里会写着每个模型现在的价格。"] };
      return { note: "下面的数字就是平台现在用的价格", text: [], table: { head: ["做什么", "模型", "大概花多少"], rows } };
    }
    case "budget":
      return budget(facts);
    case "join":
      return {
        text: [
          facts.join === "open"
            ? "现在开通创作不需要邀请码，点一下就能开通。"
            : facts.join === "code"
              ? "现在开通创作需要邀请码。"
              : "现在创作还没有对外开放，要由管理员来开通，邀请码暂时用不上。",
        ],
      };
  }
}

/** 没登录、读不到数字时用的一份 */
export const NO_FACTS: WikiFacts = { signedIn: false, plan: null, left: null, frame: null, videos: [], join: "code" };
