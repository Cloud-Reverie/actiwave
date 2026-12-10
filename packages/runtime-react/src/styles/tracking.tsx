import type { Styles } from "./kit";

/**
 * 字距按文字的语言走（P-126）。
 *
 * 播放器的样式表按中文调字距（标题 0.3em、按钮 4 px 一类），拉丁字母照搬就成了「C o n t i n u e」。
 * 界面文案的语言和作品内容的语言又不一定相同（英文界面里人名、作品名仍是中文），所以不能按界面语言整页换一套字距：
 * - 样式表里每个 letterSpacing 都写成 `calc(原值 * var(--aw-track, 1))`；与字距等值、用来抵消末尾空隙的 textIndent 同样处理；
 * - 播放器根节点带界面语言的 lang，作品内容的元素按自身文字带 lang（scriptLang）；
 * - TRACKING_CSS 按最近的 lang 设 --aw-track：中日韩 1（原值），其余语言 LATIN_TRACK。
 * 没有根节点的嵌入场景（创作端直接用某个部件）变量取默认 1，与改动前一致。
 */
export const TRACK_VAR = "--aw-track";

/** 拉丁等字母文字的字距系数：中文 0.3em 的标题字距折成 0.06em，按钮 4 px 折成 0.8 px */
export const LATIN_TRACK = 0.2;

const CJK = ["zh", "ja", "ko", "yue"];
const scope = (sel: string) => `[data-aw-root]${sel},[data-aw-root] ${sel}`;

export const TRACKING_CSS =
  `${scope("[lang]")}{${TRACK_VAR}:${LATIN_TRACK}}` + `${CJK.map((l) => scope(`[lang|="${l}"]`)).join(",")}{${TRACK_VAR}:1}`;

/** 一个字距值换成随语言缩放的写法；0、关键字（inherit / normal）与已换过的值原样返回 */
export function track(value: React.CSSProperties["letterSpacing"]): React.CSSProperties["letterSpacing"] {
  if (value === undefined || value === 0 || value === "0") return value;
  if (typeof value === "number") return `calc(${value}px * var(${TRACK_VAR}, 1))`;
  if (value.includes(TRACK_VAR) || !/^-?[\d.]+[a-z%]+$/i.test(value.trim())) return value;
  return `calc(${value.trim()} * var(${TRACK_VAR}, 1))`;
}

/** 整张样式表的字距换成随语言缩放的写法（textIndent 只在与本条字距等值时跟着换，它是居中补偿） */
export function withLocaleTracking<T extends Styles>(sheet: T): T {
  const out: Styles = {};
  for (const [key, style] of Object.entries(sheet)) {
    if (style.letterSpacing === undefined) {
      out[key] = style;
      continue;
    }
    const next: React.CSSProperties = { ...style, letterSpacing: track(style.letterSpacing) };
    if (style.textIndent !== undefined && style.textIndent === style.letterSpacing) next.textIndent = track(style.textIndent as React.CSSProperties["letterSpacing"]) as React.CSSProperties["textIndent"];
    out[key] = next;
  }
  return out as T;
}

/**
 * 作品内容的语言（按文字本身判断）：有假名为 ja、有谚文为 ko、有汉字为 zh；没有这些字时 undefined（跟随外层）。
 * 作品包不带语言字段，内容又可能和界面不同语，只能看字。
 */
export function scriptLang(text: string | null | undefined): "zh" | "ja" | "ko" | undefined {
  if (!text) return undefined;
  if (/[぀-ヿ]/.test(text)) return "ja";
  if (/[가-힯ᄀ-ᇿ]/.test(text)) return "ko";
  if (/[㐀-鿿豈-﫿]/.test(text)) return "zh";
  return undefined;
}

/** 只为挂 lang 的包装层：不生成盒子，不影响版式 */
export const CONTENTS: React.CSSProperties = { display: "contents" };

/**
 * 夹在界面文案里的一段作品内容（「上次停在 · 分镜名」）：字距写在外层元素上、算好后才继承下来，
 * 所以这里带上内容的 lang 并重新声明外层的字距，让它按内容的语言重算；末字后的字距收回，两边标点对称。
 */
export function Content({ text, style }: { text: string; style: React.CSSProperties | undefined }) {
  const lang = scriptLang(text);
  if (!lang) return <>{text}</>;
  const ls = style?.letterSpacing;
  if (ls === undefined || ls === 0) return <span lang={lang}>{text}</span>;
  // 末字后面的字距收回去，引号、分隔点两边才对称
  const v = typeof ls === "number" ? `${ls}px` : ls;
  return (
    <span lang={lang} style={{ letterSpacing: ls, marginInlineEnd: `calc(${v} * -1)` }}>
      {text}
    </span>
  );
}

/** 根节点里放一份字距规则（内联样式写不了 [lang] 选择器）；多份重复无害 */
export function TrackingRules() {
  return <style>{TRACKING_CSS}</style>;
}
