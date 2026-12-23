import { FAQ } from "./faq";
import { RULES } from "./rules";
import { START } from "./start";
import { TERMS } from "./terms";

/** 每篇的正文,键是 slug(写法见 ../parse) */
export const BODIES: Readonly<Record<string, string>> = { ...START, ...TERMS, ...RULES, ...FAQ };
