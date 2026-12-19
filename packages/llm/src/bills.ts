/**
 * 渠道账单接口(ADR-084):后台「渠道对账」每天自动读一次。目前只有 AICloud 有(同一把 API 密钥、只读、不收费):
 * GET {网关根}/v1/billing/apikey/bills?start_date&end_date&granularity=day&page&page_size
 * 依据 2026-12-18 的真实返回:日期按北京时间;一行 = 一天一个上游模型;金额是人民币字符串(original_amount 原价、
 * settlement_amount 结算价);视频模型给 usage + usage_unit(按档计价的另给 media_unit_price 和规格),文本模型给输入、输出与缓存 token
 * 和分项单价 unit_prices(元 / 百万 token);分页带 has_more。
 * MiniMax 的账单接口要另一把能建删密钥的管理密钥,不放进服务端;其他渠道手填。
 */

export interface ChannelBillLine {
  /** 账单日(渠道的日界,AICloud 是北京时间) */
  day: string;
  model: string;
  requests: number;
  usage: Record<string, unknown>;
  /** 渠道币种的微元 */
  originalMicro: number;
  settledMicro: number;
}

const AICLOUD_HOST = "aicloud-api.jdocloud.com";

/** 这个渠道有没有账单接口:AICloud 协议、官方网关(自建的转发网关没有) */
export function channelBillApi(protocol: string, baseUrl: string): boolean {
  if (protocol !== "aicloud") return false;
  try {
    return new URL(baseUrl).host === AICLOUD_HOST;
  } catch {
    return false;
  }
}

/** 金额字符串(元)→ 微元整数,按字符串算,不经过浮点 */
export function yuanToMicro(value: unknown): number {
  const text = typeof value === "number" ? value.toFixed(6) : typeof value === "string" ? value.trim() : "";
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!m) throw new Error(`账单金额格式不对:${String(value).slice(0, 40)}`);
  const frac = (m[3] ?? "").padEnd(7, "0");
  const micro = Number(m[2]) * 1_000_000 + Number(frac.slice(0, 6)) + (Number(frac[6]) >= 5 ? 1 : 0);
  return m[1] ? -micro : micro;
}

interface AicloudBillRow {
  billing_period?: string;
  model?: string;
  request_count?: number;
  input_tokens?: number;
  output_tokens?: number;
  input_tokens_details?: Record<string, unknown>;
  usage?: number;
  usage_unit?: string;
  operation_type?: string;
  /** 文本模型的分项单价(元 / 百万 token,原价和折后价) */
  unit_prices?: Record<string, { original?: string; discounted?: string }> | null;
  /** 视频按档计价时的单价(元)和规格文字,如「/秒 2k」 */
  media_unit_price?: { original?: string; discounted?: string } | null;
  media_price_spec?: string;
  original_amount?: string;
  settlement_amount?: string;
}
interface AicloudBillPage { data?: AicloudBillRow[]; has_more?: boolean; currency?: string; error?: { message?: string } }

/** 读一段日期(含首尾,北京时间)的 AICloud 按日账单 */
export async function fetchAicloudBills(opts: {
  baseUrl: string;
  apiKey: string;
  from: string;
  to: string;
  fetch?: typeof fetch;
  signal?: AbortSignal;
}): Promise<ChannelBillLine[]> {
  const doFetch = opts.fetch ?? fetch;
  const root = opts.baseUrl.replace(/\/+$/, "").replace(/\/v[13]$/, "");
  const out: ChannelBillLine[] = [];
  for (let page = 1; page <= 50; page++) {
    const qs = new URLSearchParams({ start_date: opts.from, end_date: opts.to, granularity: "day", page: String(page), page_size: "100" });
    const res = await doFetch(`${root}/v1/billing/apikey/bills?${qs}`, {
      headers: { authorization: `Bearer ${opts.apiKey}` },
      signal: opts.signal ?? AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as AicloudBillPage;
    if (!res.ok || body.error) throw new Error(`账单接口返回 ${res.status}${body.error?.message ? `:${body.error.message.slice(0, 120)}` : ""}`);
    if (body.currency && body.currency !== "CNY") throw new Error(`账单币种 ${body.currency} 和渠道不一致`);
    for (const r of body.data ?? []) {
      if (!r.billing_period || !r.model) continue;
      out.push({
        day: r.billing_period,
        model: r.model,
        requests: r.request_count ?? 0,
        usage: {
          inputTokens: r.input_tokens ?? 0, outputTokens: r.output_tokens ?? 0, inputDetails: r.input_tokens_details ?? null,
          usage: r.usage ?? 0, unit: r.usage_unit ?? "", operation: r.operation_type ?? "",
          unitPrices: r.unit_prices ?? null, mediaUnitPrice: r.media_unit_price ?? null, mediaPriceSpec: r.media_price_spec ?? "",
        },
        originalMicro: yuanToMicro(r.original_amount ?? "0"),
        settledMicro: yuanToMicro(r.settlement_amount ?? "0"),
      });
    }
    if (!body.has_more) break;
  }
  // 同一天同一模型可能分在几行(不同计费项):合并
  const merged = new Map<string, ChannelBillLine>();
  for (const line of out) {
    const key = `${line.day}\u0000${line.model}`;
    const prev = merged.get(key);
    if (!prev) merged.set(key, { ...line, usage: { ...line.usage } });
    else {
      prev.requests += line.requests;
      prev.originalMicro += line.originalMicro;
      prev.settledMicro += line.settledMicro;
      for (const k of ["inputTokens", "outputTokens", "usage"] as const) prev.usage[k] = Number(prev.usage[k] ?? 0) + Number(line.usage[k] ?? 0);
    }
  }
  return [...merged.values()];
}
