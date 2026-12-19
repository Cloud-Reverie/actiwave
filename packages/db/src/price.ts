/**
 * 统一的价目表(ADR-082):成本价和售价共用一种形状,server 和 agent 共用这里的计算和版本算法。
 *
 * 一张价目表是若干条「计价单位 + 单价」,单价要么是一个数,要么按档分(分辨率、尺寸、时长)。
 * 成本价目的单价用渠道币种的百万分之一(微元),售价价目(第四期)用千分之一点。
 * 新加一种计费方式是加一种单位,不是加一列。
 * 这个文件不依赖 Node(网页端也用它显示和校验价目);版本算法 priceVersion 在 ai.ts。
 */
/**
 * 计价单位:
 * - input_mtok / output_mtok / cache_read_mtok / cache_write_mtok:每百万 token(文本)
 * - second:每秒(视频,可按分辨率分档)
 * - video_mtok:每百万视频 token(视频,按分辨率分档;预占按时长 × 宽 × 高 × 24 ÷ 1024 估算)
 * - clip:每条(视频,按时长分档,档名如 6s;MiniMax Hailuo 这类按条计价的模型)
 * - image:每张(图片,可按尺寸分档)
 * - kchar:每千字符(配音)
 * - call:每次(配音没有字符价时)
 */
export const PRICE_UNITS = [
  'input_mtok', 'output_mtok', 'cache_read_mtok', 'cache_write_mtok',
  'second', 'video_mtok', 'clip', 'image', 'kchar', 'call',
] as const;
export type PriceUnit = (typeof PRICE_UNITS)[number];

export interface PriceEntry {
  unit: PriceUnit;
  /** 不分档的单价 */
  price?: number;
  /** 分档单价:档名 → 单价(档名比对不分大小写) */
  tiers?: Record<string, number>;
}
export type PriceTable = PriceEntry[];

/** 模型的模态(和 c_ai_models.modality 一致) */
export type PriceModality = 'chat' | 'image' | 'video' | 'audio' | 'embedding';

/** 每种单位的数量要除以多少(每百万、每千) */
const PER: Record<PriceUnit, number> = {
  input_mtok: 1_000_000, output_mtok: 1_000_000, cache_read_mtok: 1_000_000, cache_write_mtok: 1_000_000,
  second: 1, video_mtok: 1_000_000, clip: 1, image: 1, kchar: 1000, call: 1,
};

/** 各模态能用的单位;每个模态的价目表必须带「必填」里的全部单位,且只用「可用」里的 */
export const MODALITY_UNITS: Readonly<Record<PriceModality, { required: PriceUnit[][]; allowed: PriceUnit[] }>> = {
  chat: { required: [['input_mtok'], ['output_mtok']], allowed: ['input_mtok', 'output_mtok', 'cache_read_mtok', 'cache_write_mtok'] },
  embedding: { required: [['input_mtok']], allowed: ['input_mtok'] },
  image: { required: [['image']], allowed: ['image'] },
  // 视频三种计价方式选一种
  video: { required: [['second', 'video_mtok', 'clip']], allowed: ['second', 'video_mtok', 'clip'] },
  // 配音按字符或按次,选一种
  audio: { required: [['kchar', 'call']], allowed: ['kchar', 'call'] },
};

/** 单价的上限:20 亿微元 = 2000 元一个单位,防止多打几个零 */
export const PRICE_MAX = 2_000_000_000;

const validAmount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= PRICE_MAX;

/** 价目表不合规时返回原因(给后台看),合规返回 null */
export function checkPriceTable(modality: PriceModality, table: unknown): string | null {
  if (!Array.isArray(table) || table.length === 0) return '价目表不能为空';
  const rule = MODALITY_UNITS[modality];
  const seen = new Set<PriceUnit>();
  for (const raw of table) {
    if (!raw || typeof raw !== 'object') return '价目表的每一条都要有计价单位和单价';
    const e = raw as PriceEntry;
    if (!PRICE_UNITS.includes(e.unit)) return `不认识的计价单位「${String(e.unit)}」`;
    if (!rule.allowed.includes(e.unit)) return `这个模态不能用「${UNIT_LABEL[e.unit]}」计价`;
    if (seen.has(e.unit)) return `「${UNIT_LABEL[e.unit]}」写了两次`;
    seen.add(e.unit);
    const keys = Object.keys(e).filter((k) => k !== 'unit');
    if (keys.some((k) => k !== 'price' && k !== 'tiers')) return '价目表的每一条只能有计价单位、单价或分档';
    if ((e.price === undefined) === (e.tiers === undefined)) return `「${UNIT_LABEL[e.unit]}」要么填一个单价,要么按档填,只能二选一`;
    if (e.price !== undefined && !validAmount(e.price)) return `「${UNIT_LABEL[e.unit]}」的单价无效`;
    if (e.tiers !== undefined) {
      if (!e.tiers || typeof e.tiers !== 'object' || Array.isArray(e.tiers)) return `「${UNIT_LABEL[e.unit]}」的分档无效`;
      const names = Object.keys(e.tiers);
      if (!names.length) return `「${UNIT_LABEL[e.unit]}」至少要有一档`;
      if (names.length > 20) return `「${UNIT_LABEL[e.unit]}」最多 20 档`;
      const lower = new Set<string>();
      for (const n of names) {
        if (!n.trim() || n.length > 40) return `「${UNIT_LABEL[e.unit]}」有档名为空或太长`;
        if (lower.has(n.toLowerCase())) return `「${UNIT_LABEL[e.unit]}」的档名「${n}」重复了(不分大小写)`;
        lower.add(n.toLowerCase());
        if (!validAmount(e.tiers[n])) return `「${UNIT_LABEL[e.unit]}」${n} 档的单价无效`;
      }
      if (e.unit === 'clip' && names.some((n) => !/^\d+s$/i.test(n))) return '按条计价的档名写时长,如 6s、10s';
    }
    if (e.unit === 'clip' && e.tiers === undefined) return '按条计价要按时长分档,如 6s、10s';
  }
  for (const group of rule.required) {
    const hit = group.filter((u) => seen.has(u));
    if (hit.length === 0) return `缺少「${group.map((u) => UNIT_LABEL[u]).join('」或「')}」的价格`;
    if (hit.length > 1) return `「${hit.map((u) => UNIT_LABEL[u]).join('」和「')}」只能选一种`;
  }
  return null;
}

/** 单位的中文名(后台文案、报错) */
export const UNIT_LABEL: Record<PriceUnit, string> = {
  input_mtok: '每百万输入 token', output_mtok: '每百万输出 token', cache_read_mtok: '每百万缓存读 token', cache_write_mtok: '每百万缓存写 token',
  second: '每秒', video_mtok: '每百万视频 token', clip: '每条', image: '每张', kchar: '每千字符', call: '每次',
};

/** 规整成固定的顺序(单位按 PRICE_UNITS,档名按字母),版本和比较都用它 */
export function normalizePriceTable(table: PriceTable): PriceTable {
  return [...table]
    .sort((a, b) => PRICE_UNITS.indexOf(a.unit) - PRICE_UNITS.indexOf(b.unit))
    .map((e) => (e.tiers
      ? { unit: e.unit, tiers: Object.fromEntries(Object.entries(e.tiers).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))) }
      : { unit: e.unit, price: e.price! }));
}

/** 一次调用的用量(按实际或按预估),没用到的单位不填 */
export interface PriceUsage {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  seconds?: number;
  videoTokens?: number;
  /** 按条计价的条数(时长写在 tier 里) */
  clips?: number;
  images?: number;
  chars?: number;
  calls?: number;
  /** 分档名:视频是分辨率,按条计价是时长(6s),图片是尺寸 */
  tier?: string;
}

const QUANTITY: Record<PriceUnit, keyof PriceUsage> = {
  input_mtok: 'inputTokens', output_mtok: 'outputTokens', cache_read_mtok: 'cacheReadTokens', cache_write_mtok: 'cacheWriteTokens',
  second: 'seconds', video_mtok: 'videoTokens', clip: 'clips', image: 'images', kchar: 'chars', call: 'calls',
};

export class PriceError extends Error {
  constructor(message: string, readonly status = 503) {
    super(message);
    this.name = 'PriceError';
  }
}

/** 某一条的单价:分档的按档名取(不分大小写);没给档名时取最贵一档,宁多勿少 */
export function unitRate(entry: PriceEntry, tier: string | undefined): number {
  if (entry.price !== undefined) return entry.price;
  const tiers = Object.entries(entry.tiers ?? {});
  if (!tiers.length) throw new PriceError('模型缺少有效价格,请管理员配置后再生成');
  if (!tier) return Math.max(...tiers.map(([, v]) => v));
  const hit = tiers.find(([k]) => k.toLowerCase() === tier.toLowerCase());
  if (!hit) throw new PriceError(`模型没有配置 ${tier} 的价格,请管理员补上后再生成`);
  return hit[1];
}

/** 找某个单位的那一条 */
export const entryOf = (table: PriceTable, unit: PriceUnit): PriceEntry | undefined => table.find((e) => e.unit === unit);

/**
 * 按价目表算钱(价目表的最小单位,成本是微元),向上取整。
 * 用量里有、价目表里没有的单位:缓存 token 没单独定价时按输入价算(不会少收),其余报错。
 */
export function priceAmount(table: PriceTable, usage: PriceUsage): number {
  let total = 0;
  const used = new Set<PriceUnit>();
  for (const entry of table) {
    const qty = usage[QUANTITY[entry.unit]];
    if (qty === undefined || qty === 0) continue;
    if (typeof qty !== 'number' || !Number.isFinite(qty) || qty < 0) throw new PriceError('用量无效,无法计费');
    total += (qty * unitRate(entry, usage.tier)) / PER[entry.unit];
    used.add(entry.unit);
  }
  const input = entryOf(table, 'input_mtok');
  for (const [unit, key] of [['cache_read_mtok', 'cacheReadTokens'], ['cache_write_mtok', 'cacheWriteTokens']] as const) {
    const qty = usage[key];
    if (!qty || used.has(unit)) continue;
    if (!input) throw new PriceError('模型缺少有效价格,请管理员配置后再生成');
    total += (qty * unitRate(input, undefined)) / PER.input_mtok;
  }
  for (const [unit, key] of Object.entries(QUANTITY) as Array<[PriceUnit, keyof PriceUsage]>) {
    if (unit === 'cache_read_mtok' || unit === 'cache_write_mtok') continue;
    const qty = usage[key];
    if (typeof qty === 'number' && qty > 0 && !entryOf(table, unit)) throw new PriceError(`模型没有配置「${UNIT_LABEL[unit]}」的价格,无法计费`);
  }
  const amount = Math.ceil(total);
  if (!Number.isSafeInteger(amount)) throw new PriceError('费用超出范围,请管理员检查价格');
  return amount;
}

// ---------- 视频用量 ----------

/** 视频计价输入:受理时按请求估,结算时按实际提交(appliedRequest)与渠道回报用量 */
/**
 * 配音的计费字符数(受理时预估和预占用):MiniMax 语音合成按 usage_characters 计费,一个汉字算 2 个字符,
 * 字母、数字、标点和空格各算 1 个(2026-12-19 本地真生成核对:22 个汉字 + 4 个标点回报 48)。
 * 结算以渠道回报的字符数为准,这里只让预估和预占不比实际少一半。
 */
export function speechBillingChars(text: string): number {
  let n = 0;
  for (const ch of text) n += /\p{Script=Han}/u.test(ch) ? 2 : 1;
  return n;
}

export interface VideoBillingInput { durationSec?: number; resolution?: string; completionTokens?: number }

/** 各分辨率档的画面面积(像素),按 Seedance 官方算例反推:同一档不同比例的面积基本相同 */
const RESOLUTION_AREA: Record<string, number> = { '480p': 854 * 480, '720p': 1280 * 720, '768p': 1366 * 768, '1080p': 1920 * 1080, '2k': 2560 * 1440, '4k': 3840 * 2160 };

/** Seedance 类 token 估算:时长 × 宽 × 高 × 24 帧 ÷ 1024(火山方舟公布的算法) */
export function estimateVideoTokens(durationSec: number, resolution: string): number {
  const area = RESOLUTION_AREA[resolution.toLowerCase()];
  if (!area) throw new PriceError(`无法估算分辨率 ${resolution} 的 token 用量,请管理员改成按秒计价`);
  return Math.ceil((durationSec * area * 24) / 1024);
}

/**
 * 视频的计价用量,看价目表用哪种单位(服务端预占、结算和创作端估价共用):
 * - 每秒:时长 × 分辨率那一档;
 * - 每条:按不短于时长的最短一档(6s、10s;5 秒按 6s);
 * - 每百万视频 token:渠道回报的 token 优先,没有时按时长和分辨率估(没给分辨率按价目里面积最大的一档)。
 */
export function videoUsage(table: PriceTable, input: VideoBillingInput): PriceUsage {
  const duration = input.durationSec;
  if (duration == null || !Number.isFinite(duration) || duration <= 0) throw new PriceError('视频缺少时长,无法计费');
  if (entryOf(table, 'second')) return { seconds: duration, tier: input.resolution };
  const clip = entryOf(table, 'clip');
  if (clip) {
    // 按条计价:落在不短于这次时长的最短一档(5 秒按 6s 档);比最长一档还长的算不了
    const fit = Object.keys(clip.tiers ?? {}).map((name) => ({ name, sec: Number(name.slice(0, -1)) }))
      .filter((t) => t.sec >= duration).sort((a, b) => a.sec - b.sec)[0];
    if (!fit) throw new PriceError(`模型没有配置 ${duration}s 及以上的价格,请管理员补上后再生成`);
    return { clips: 1, tier: fit.name };
  }
  const entry = entryOf(table, 'video_mtok');
  if (!entry) throw new PriceError('模型计价方式无效,请管理员检查');
  let tokens = input.completionTokens;
  if (tokens == null || !Number.isFinite(tokens) || tokens <= 0) {
    const res = input.resolution ?? Object.keys(entry.tiers ?? {})
      .sort((a, b) => (RESOLUTION_AREA[b.toLowerCase()] ?? 0) - (RESOLUTION_AREA[a.toLowerCase()] ?? 0))[0];
    if (!res) throw new PriceError('视频缺少分辨率,无法估算 token 用量');
    tokens = estimateVideoTokens(duration, res);
  }
  return { videoTokens: tokens, tier: input.resolution };
}

// ---------- 币种 ----------

export const CURRENCIES = ['CNY', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

/**
 * 美元折人民币汇率的默认值(千分比:7000 = 1 美元折 7 元)。第四期起平台的汇率在 c_ai_control(后台「售价设置」),
 * 受理时冻结在调用上(GenerationContext.usdRatePermille);这里只是没冻结时(旧调用)的兜底。
 */
export const DEFAULT_USD_RATE_PERMILLE = 7000;

/** 成本(渠道币种的微元)折成预算用的人民币毫元,向上取整 */
export function costToCnyMilli(micro: number, currency: Currency, usdRatePermille = DEFAULT_USD_RATE_PERMILLE): number {
  const cny = currency === 'USD' ? (micro * usdRatePermille) / 1000 : micro;
  return Math.ceil(cny / 1000);
}

/** 人民币毫元折回渠道币种的微元(人工核对填的是人民币,对渠道账单时要按渠道币种比) */
export function cnyMilliToMicro(milli: number, currency: Currency, usdRatePermille = DEFAULT_USD_RATE_PERMILLE): number {
  return currency === 'USD' ? Math.round((milli * 1000 * 1000) / usdRatePermille) : milli * 1000;
}

// ---------- 点数(ADR-085) ----------

/**
 * 1 点 = 0.01 美元。账里的点数存千分之一点(mpt),界面显示到一位小数。
 * 售价价目和成本价目同形,单价是千分之一点;折扣、售价系数和汇率都用千分比(1000 = ×1.00)。
 */
export const MPT_PER_POINT = 1000;

/**
 * 按系数定的售价:成本单价(渠道币种的微元)× 系数,按汇率折成点数,每个单价向上取整到千分之一点。
 * 人民币:mpt = 微元 × 系数‰ × 0.1 ÷ 汇率‰;美元:mpt = 微元 × 系数‰ ÷ 10000。
 */
export function saleFromCost(cost: PriceTable, currency: Currency, coefficientPermille: number, usdRatePermille: number): PriceTable {
  const conv = (micro: number) => Math.ceil(currency === 'USD'
    ? (micro * coefficientPermille) / 10_000
    : (micro * coefficientPermille) / (10 * usdRatePermille));
  return normalizePriceTable(cost.map((e) => (e.tiers
    ? { unit: e.unit, tiers: Object.fromEntries(Object.entries(e.tiers).map(([k, v]) => [k, conv(v)])) }
    : { unit: e.unit, price: conv(e.price ?? 0) })));
}

/** 人民币毫元按汇率折成千分之一点(系数 1,旧账和人工核对的兜底),向上取整 */
export function cnyMilliToMpt(milli: number, usdRatePermille = DEFAULT_USD_RATE_PERMILLE): number {
  return Math.ceil((milli * 100_000) / usdRatePermille);
}

/** 千分之一点折回人民币毫元(按汇率,系数 1):估「额度用满时的成本」用 */
export function mptToCnyMilli(mpt: number, usdRatePermille = DEFAULT_USD_RATE_PERMILLE): number {
  return Math.round((mpt * usdRatePermille) / 100_000);
}

/** 标价点数乘三个折扣(模型、额度池、套餐,千分比),乘完最后一次向上取整 */
export function discounted(listMpt: number, ...permilles: number[]): number {
  let v = listMpt;
  for (const p of permilles) v = (v * p) / 1000;
  return Math.ceil(v - 1e-9);
}

/** 千分之一点 → 「75.6 点」;不到 0.1 点写「不到 0.1 点」,0 写「0 点」 */
export function formatPoints(mpt: number, unit = true): string {
  const suffix = unit ? ' 点' : '';
  if (mpt > 0 && mpt < 100) return `不到 0.1${suffix}`;
  if (mpt < 0 && mpt > -100) return `-0.1${suffix}`;
  const v = Math.round(mpt / 100) / 10;
  return `${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 === 0 && Math.abs(v) >= 100 ? 0 : 1, maximumFractionDigits: 1 })}${suffix}`;
}
